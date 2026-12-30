// 「吉安麻将」控制器：人类（Promise+UI 桥）与 AI（纯决策封装）。
// 决策（做什么）在 jiananAi，回合编排（谁继续、何时继续）在 jiananGame/jiananTurnOrchestrator，
// 这里把「某个玩家的回合/响应」转换成可执行的命令。
import type { Meld, TileType } from '../../core/contracts/types'
import type { ActionPrompt } from '../../core/contracts/gamePort'
import { type ChiMeld, JIANAN_RULESET } from './jiananRules'
import type { RuleSet } from '../../core/rules/ruleset'
import { decideRobKong } from './jiananAi'
import type { JiananTurnDecision } from './jiananAi'
import { runJiananAiClaim, runJiananAiTurn } from './jiananAiWorkerClient'
import { canTuiJingSelfDrawWin, canTuiJingWinOnDiscard } from './tuijingRules'
import { projectKongBloom } from './kongProjection'
import { createPendingAction } from '../../shared/runtime/pendingAction'
import type { OpponentView } from './aiRead'
import type { TableSituation } from './aiPlan'
import { createHandAiState, type HandAiState } from './aiHandSession'
import {
  admitAiBubble,
  createAiBubbleGateState,
  resetAiBubbleGateState,
  type AiBubbleGateState,
} from './aiBubbleGate'
import {
  settingsOfExperiment,
  type AiStrategyParams,
  type JiananAiExperiment,
  type ResolvedAiStrategy,
} from './aiStrategyConfig'
import type { PlayStyleTuning } from '../../shared/ai/playStyle'
import {
  composeThought,
  simpleFacts,
  type AiThought,
  type ThoughtFacts,
} from './aiThought'

// ── 动作与上下文类型 ──────────────────────────────────────────────

export type JiananTurnAction =
  | { kind: 'win' }
  | { kind: 'added-kong'; meldIndex: number }
  | { kind: 'concealed-kong'; tile: TileType }
  | { kind: 'discard'; handIndex: number }

export interface JiananTurnContext {
  hand: TileType[]
  melds: Meld[]
  exposedMelds: number
  kongBloom: boolean
  skipDraw: boolean
  isDealer: boolean
  jokers: TileType[]
  visibleTiles?: TileType[]
  publicTiles?: TileType[]
  upperLastDiscard?: TileType
  earlyRound?: boolean
  /** 剩余牌墙张数（残局节奏用） */
  wallCount?: number
  /** 白板等替身牌（推精为空；由回合层按本局规则传入）。 */
  jokerSubstitutes?: TileType[]
  /** 自己本局的牌河（推精「博精」判定：牌河里留着打出去的精才算博精）。 */
  selfDiscards?: TileType[]
  /** 推精带精自摸放行：手牌有精且非德国时，按自摸结算至少一家输家被封顶 300 元（由回合层预计算）。 */
  jokerSelfDrawCap?: boolean
  /** 其余三家公开信息（牌河 + 副露），AI 防守读牌用。 */
  opponents?: OpponentView[]
  /** 当前第几局（用于手牌会话状态换局重置）。 */
  roundId?: number
  ruleset?: RuleSet
}

export interface JiananHuContext {
  hand: TileType[]
  exposedMelds: number
  /** 副露中刻子/杠的数量（推精大七对判断用）。 */
  exposedTripletMeldCount?: number
  tile: TileType
  from: number
  dihu: boolean
  jokers: TileType[]
  canPeng: boolean
  canGang: boolean
  chiOptions: ChiMeld[]
  visibleTiles?: TileType[]
  jokerSubstitutes?: TileType[]
  /** 自己的副露（推精点炮无精判定要连同副露一起看）。 */
  melds?: Meld[]
  /** 自己本局的牌河（推精点炮须已博精）。 */
  selfDiscards?: TileType[]
  ruleset?: RuleSet
}

export interface JiananClaimContext {
  hand: TileType[]
  exposedMelds: number
  canPeng: boolean
  canGang: boolean
  tile: TileType
  from: number
  chiOptions: ChiMeld[]
  jokers: TileType[]
  visibleTiles?: TileType[]
  publicTiles?: TileType[]
  upperLastDiscard?: TileType
  earlyRound?: boolean
  /** 剩余牌墙张数（残局节奏用） */
  wallCount?: number
  melds?: Meld[]
  jokerSubstitutes?: TileType[]
  selfDiscards?: TileType[]
  opponents?: OpponentView[]
  /** 当前第几局（用于手牌会话状态换局重置）。 */
  roundId?: number
  ruleset?: RuleSet
}

export interface JiananChiContext {
  hand: TileType[]
  tile: TileType
  from: number
  chiOptions: ChiMeld[]
  jokers: TileType[]
  ruleset?: RuleSet
  exposedMelds?: number
  melds?: Meld[]
  visibleTiles?: TileType[]
  publicTiles?: TileType[]
  upperLastDiscard?: TileType
  earlyRound?: boolean
  wallCount?: number
  jokerSubstitutes?: TileType[]
  selfDiscards?: TileType[]
  opponents?: OpponentView[]
  /** 当前第几局（用于手牌会话状态换局重置）。 */
  roundId?: number
}

export interface JiananRobKongContext {
  hand: TileType[]
  exposedMelds: number
  exposedTripletMeldCount?: number
  tile: TileType
  from: number
  jokers: TileType[]
  jokerSubstitutes?: TileType[]
  /** 自己的副露（推精抢杠无精判定要连同副露一起看）。 */
  melds?: Meld[]
  /** 自己本局的牌河（推精抢杠须已博精）。 */
  selfDiscards?: TileType[]
  ruleset?: RuleSet
}

export type JiananClaimAction =
  | { kind: 'gang' }
  | { kind: 'peng'; discardIndex?: number }
  | { kind: 'chi'; meld: ChiMeld }
  | { kind: 'pass' }

export type JiananChiAction = { kind: 'chi'; meld: ChiMeld } | { kind: 'pass' }
export type JiananHuAction =
  | { kind: 'win' }
  | { kind: 'peng' }
  | { kind: 'gang' }
  | { kind: 'chi'; meld: ChiMeld }
  | { kind: 'pass' }
export type JiananRobKongAction = 'win' | 'pass'

export interface JiananController {
  requestTurn(ctx: JiananTurnContext): Promise<JiananTurnAction>
  /** 他家弃牌后询问是否点炮胡（优先级最高） */
  requestDiscardHu(ctx: JiananHuContext): Promise<JiananHuAction>
  /** 他家弃牌后询问碰/直杠 */
  requestClaim(ctx: JiananClaimContext): Promise<JiananClaimAction>
  /** 弃牌下家询问吃（吃面子在 ctx.chiOptions 中） */
  requestChi(ctx: JiananChiContext): Promise<JiananChiAction>
  requestRobKong(ctx: JiananRobKongContext): Promise<JiananRobKongAction>
  onDiscarded?(): void
  reset?(): void
}

interface Ref<T> { value: T }

/** 人类玩家的 UI 桥（与 useGame 内部响应式状态对接） */
export interface JiananHumanBridge {
  isTurn: Ref<boolean>
  canHu: Ref<boolean>
  canKong: Ref<TileType[]>
  actionPrompt: Ref<ActionPrompt | null>
  selectedIndex: Ref<number>
  drawnThisTurn: Ref<boolean>
  turnSeconds: Ref<number>
  activateTurn(): void
  activateHu(): void
  activateClaim(): void
  activateChi(): void
  activateRobKong(): void
  deactivate(): void
}

export interface ThinkDelays {
  turn: number
  afterKong: number
  claim: number
}

export const JIANAN_AI_DELAYS: ThinkDelays = { turn: 650, afterKong: 550, claim: 500 }

// ── HumanController ────────────────────────────────────────────────

export class JiananHumanController implements JiananController {
  readonly delays: ThinkDelays = { turn: 0, afterKong: 0, claim: 0 }

  private readonly turnAction = createPendingAction<JiananTurnAction>()
  private readonly huAction = createPendingAction<JiananHuAction>()
  private readonly claimAction = createPendingAction<JiananClaimAction>()
  private readonly chiAction = createPendingAction<JiananChiAction>()
  private readonly robKongAction = createPendingAction<JiananRobKongAction>()

  constructor(private bridge: JiananHumanBridge) {}

  async requestTurn(ctx: JiananTurnContext): Promise<JiananTurnAction> {
    this.bridge.isTurn.value = true
    this.bridge.drawnThisTurn.value = !ctx.skipDraw
    this.bridge.selectedIndex.value = -1
    this.bridge.actionPrompt.value = null
    const ruleset = ctx.ruleset ?? JIANAN_RULESET
    const jokerSubstitutes = ctx.jokerSubstitutes ?? ['white']
    const exposedTripletMeldCount = (ctx.melds ?? []).filter((meld) => (
      meld.type !== 'chi' && meld.type !== 'flower' && !meld.windKong
    )).length
    const structuralWin = ruleset.win.isWinningHand(ctx.hand, ctx.exposedMelds, {
      jokers: ctx.jokers,
      jokerSubstitutes,
      exposedTripletMeldCount,
    })
    this.bridge.canHu.value = !ctx.skipDraw && structuralWin
      && (canTuiJingSelfDrawWin(ctx.hand, ctx.exposedMelds, ctx.jokers, [], exposedTripletMeldCount) || Boolean(ctx.jokerSelfDrawCap))
    this.bridge.canKong.value = []
    this.bridge.activateTurn()
    return this.turnAction.request()
  }

  async requestDiscardHu(ctx: JiananHuContext): Promise<JiananHuAction> {
    this.bridge.actionPrompt.value = {
      type: 'response',
      tile: ctx.tile,
      from: ctx.from,
      canHu: true,
      canPeng: ctx.canPeng,
      canGang: ctx.canGang,
      chiOptions: ctx.chiOptions,
    }
    this.bridge.activateHu()
    return this.huAction.request()
  }

  async requestClaim(ctx: JiananClaimContext): Promise<JiananClaimAction> {
    this.bridge.actionPrompt.value = {
      type: 'claim',
      tile: ctx.tile,
      from: ctx.from,
      canPeng: ctx.canPeng,
      canGang: ctx.canGang,
      chiOptions: ctx.chiOptions,
    }
    this.bridge.activateClaim()
    return this.claimAction.request()
  }

  async requestChi(ctx: JiananChiContext): Promise<JiananChiAction> {
    this.bridge.actionPrompt.value = {
      type: 'chi',
      tile: ctx.tile,
      from: ctx.from,
      chiOptions: ctx.chiOptions,
    }
    this.bridge.activateChi()
    return this.chiAction.request()
  }

  async requestRobKong(ctx: JiananRobKongContext): Promise<JiananRobKongAction> {
    this.bridge.actionPrompt.value = { type: 'rob', tile: ctx.tile, from: ctx.from }
    this.bridge.activateRobKong()
    return this.robKongAction.request()
  }

  onDiscarded(): void {
    this.bridge.drawnThisTurn.value = false
  }

  reset(): void {
    this.bridge.deactivate()
    this.bridge.isTurn.value = false
    this.bridge.actionPrompt.value = null
    this.bridge.selectedIndex.value = -1
    this.bridge.drawnThisTurn.value = false
    this.turnAction.clear()
    this.huAction.clear()
    this.claimAction.clear()
    this.chiAction.clear()
    this.robKongAction.clear()
  }

  // ── resolve 助手（供 jiananHuman 用户操作控制器调用）──

  hasPendingTurn() { return this.turnAction.hasPending() }
  hasPendingHu() { return this.huAction.hasPending() }
  hasPendingClaim() { return this.claimAction.hasPending() }
  hasPendingChi() { return this.chiAction.hasPending() }
  hasPendingRobKong() { return this.robKongAction.hasPending() }

  resolveDiscard(index: number) {
    if (!this.turnAction.resolve({ kind: 'discard', handIndex: index })) return
    this._cleanupTurn()
  }
  resolveWin() {
    if (!this.turnAction.resolve({ kind: 'win' })) return
    this._cleanupTurn()
  }
  resolveAddedKong(meldIndex: number) {
    if (!this.turnAction.resolve({ kind: 'added-kong', meldIndex })) return
    this._cleanupTurn()
  }
  resolveConcealedKong(tile: TileType) {
    if (!this.turnAction.resolve({ kind: 'concealed-kong', tile })) return
    this._cleanupTurn()
  }
  resolveHu(action: JiananHuAction) {
    if (!this.huAction.resolve(action)) return
    this._cleanupHu()
  }
  resolveClaimPeng() {
    if (!this.claimAction.resolve({ kind: 'peng' })) return
    this._cleanupClaim()
  }
  resolveClaimGang() {
    if (!this.claimAction.resolve({ kind: 'gang' })) return
    this._cleanupClaim()
  }
  resolveClaimPass() {
    if (!this.claimAction.resolve({ kind: 'pass' })) return
    this._cleanupClaim()
  }
  resolveClaimChi(meld: ChiMeld) {
    if (!this.claimAction.resolve({ kind: 'chi', meld })) return
    this._cleanupClaim()
  }
  resolveChi(meld: ChiMeld) {
    if (!this.chiAction.resolve({ kind: 'chi', meld })) return
    this._cleanupChi()
  }
  resolveChiPass() {
    if (!this.chiAction.resolve({ kind: 'pass' })) return
    this._cleanupChi()
  }
  resolveRobKongAction(action: JiananRobKongAction) {
    if (!this.robKongAction.resolve(action)) return
    this._cleanupRobKong()
  }

  private _cleanupTurn() {
    this.bridge.isTurn.value = false
    this.bridge.deactivate()
  }
  private _cleanupHu() {
    this.bridge.actionPrompt.value = null
    this.bridge.deactivate()
  }
  private _cleanupClaim() {
    this.bridge.actionPrompt.value = null
    this.bridge.deactivate()
  }
  private _cleanupChi() {
    this.bridge.actionPrompt.value = null
    this.bridge.deactivate()
  }
  private _cleanupRobKong() {
    this.bridge.actionPrompt.value = null
    this.bridge.deactivate()
  }
}

// ── AiController ───────────────────────────────────────────────────

/** 小型价值网络默认权重：价值每差 1（约 300 元期望）折算为这么多候选分。 */
export const DEFAULT_VALUE_NET_WEIGHT = 150

export type { JiananAiExperiment } from './aiStrategyConfig'

function valueNetWeightOf(valueNet: JiananAiExperiment['valueNet']): number | null {
  if (typeof valueNet === 'number') return valueNet > 0 ? valueNet : null
  if (valueNet === true) return DEFAULT_VALUE_NET_WEIGHT
  return null
}

export class JiananAiController implements JiananController {
  /** 每手牌一个会话：连续意图 / 路线惯性 / 对手记忆，跨回合保留、换局清空。 */
  private handState: HandAiState | null = null
  private handRoundId: number | undefined
  /** key 模式气泡节流状态：每手牌重新计数，避免每打一张牌都冒泡。 */
  private bubbleGate: AiBubbleGateState = createAiBubbleGateState()

  constructor(
    private delays: ThinkDelays = JIANAN_AI_DELAYS,
    private scheduler: (fn: () => void, ms: number) => void = (fn, ms) => setTimeout(fn, ms),
    /** 本席位的 AI 调参来源：默认不调参（原版）；单机金额模式下按座位名取对手自带牌风。 */
    private getStyle: () => PlayStyleTuning | null = () => null,
    /** 本席位的桌面金钱形势来源：领先守、落后搏；默认无。 */
    private getSituation: () => TableSituation | null = () => null,
    /** 本席位 AI 冒出的「想法」（停顿节奏/气泡）；无头/测试不传则不产生。 */
    private onThought?: (thought: AiThought) => void,
    /** 对照实验开关/线上灰度来源；生产传函数在每次决策时按当前角色名解析，测试可传固定对象。 */
    private experiment?: JiananAiExperiment | (() => JiananAiExperiment),
  ) {}

  /** 取当前生效的实验配置（支持按角色动态灰度）。 */
  private experimentNow(): JiananAiExperiment | undefined {
    const source = this.experiment
    return typeof source === 'function' ? source() : source
  }

  private strategySettings(): ResolvedAiStrategy {
    return settingsOfExperiment(this.experimentNow())
  }

  async requestTurn(ctx: JiananTurnContext): Promise<JiananTurnAction> {
    const baseDelay = ctx.kongBloom ? this.delays.afterKong : this.delays.turn
    const settings = this.strategySettings()
    const aiState = settings.strategyV2 ? this.sessionFor(ctx.roundId, settings.params) : null
    // 决策放到 Web Worker：evaluateHandProgress 的 34 面枚举 × 多个候选在主线程会卡 50–125ms。
    // 传 rulesetId（可克隆），Worker 内还原规则集；Worker 不可用时自动回主线程同步计算。
    // 先算完再等：停顿长短由这一步的真实难度决定（废牌快、关键张慢；见 aiThought.ts）。
    const decision = await runJiananAiTurn({
      hand: ctx.hand,
      melds: ctx.melds,
      exposedMelds: ctx.exposedMelds,
      kongBloom: ctx.kongBloom,
      skipDraw: ctx.skipDraw,
      jokers: ctx.jokers,
      visibleTiles: ctx.visibleTiles,
      publicTiles: ctx.publicTiles,
      upperLastDiscard: ctx.upperLastDiscard,
      earlyRound: ctx.earlyRound,
      wallCount: ctx.wallCount,
      jokerSubstitutes: ctx.jokerSubstitutes,
      selfDiscards: ctx.selfDiscards,
      jokerSelfDrawCap: ctx.jokerSelfDrawCap,
      opponents: ctx.opponents,
      rulesetId: ctx.ruleset?.id,
      style: this.getStyle(),
      situation: this.getSituation(),
      emitThought: Boolean(this.onThought),
      baseDelay,
      valueNet: valueNetWeightOf(this.experimentNow()?.valueNet),
      aiState,
      strategy: settings.strategyV2 ? settings.params : null,
    }, ctx.ruleset)
    if (settings.strategyV2 && decision.aiState) this.handState = decision.aiState
    if (!settings.strategyV2) this.handState = null
    this.publishThought(decision.thought)
    await this.wait(decision.thought?.delayMs ?? baseDelay)
    return this.mapTurn(decision)
  }

  async requestDiscardHu(ctx: JiananHuContext): Promise<JiananHuAction> {
    if (ctx.canGang && projectKongBloom({
      kind: 'discard-gang', hand: ctx.hand, exposedMelds: ctx.exposedMelds,
      jokers: ctx.jokers, tile: ctx.tile, visibleTiles: ctx.visibleTiles,
    }).guaranteedKongBloom) {
      this.speak('gang', this.delays.claim)
      return { kind: 'gang' }
    }
    const ruleset = ctx.ruleset ?? JIANAN_RULESET
    const jokerSubstitutes = ctx.jokerSubstitutes ?? ['white']
    const structuralWin = ruleset.win.isWinningHand(
      [...ctx.hand, ctx.tile],
      ctx.exposedMelds,
      {
        jokers: ctx.jokers,
        ordinaryJokers: (ctx.jokers.includes(ctx.tile) || jokerSubstitutes.includes(ctx.tile)) ? [ctx.tile] : [],
        jokerSubstitutes,
        exposedTripletMeldCount: ctx.exposedTripletMeldCount,
      },
    )
    if (!structuralWin) return { kind: 'pass' }
    // 控制器自身再验一次推精点炮资格（手牌与副露全无精 + 自己已博精），
    // 与回合层 / 结算层同口径；以后控制器被复用到其它入口也不会放行无博精点炮。
    if (ruleset.id === 'jianan-legacy' && !canTuiJingWinOnDiscard(
      true,
      ctx.hand,
      ctx.tile,
      ctx.exposedMelds,
      ctx.jokers,
      jokerSubstitutes,
      (ctx.melds ?? []).flatMap((meld) => meld.tiles),
      ctx.selfDiscards ?? [],
    )) return { kind: 'pass' }
    this.speak('win', 0)
    return { kind: 'win' }
  }

  async requestClaim(ctx: JiananClaimContext): Promise<JiananClaimAction> {
    const baseDelay = this.delays.claim
    const settings = this.strategySettings()
    const decision = await runJiananAiClaim({
      aiState: settings.strategyV2 ? this.sessionFor(ctx.roundId, settings.params) : null,
      hand: ctx.hand,
      exposedMelds: ctx.exposedMelds,
      melds: ctx.melds,
      canPeng: ctx.canPeng,
      canGang: ctx.canGang,
      tile: ctx.tile,
      from: ctx.from,
      chiOptions: ctx.chiOptions,
      jokers: ctx.jokers,
      visibleTiles: ctx.visibleTiles,
      publicTiles: ctx.publicTiles,
      upperLastDiscard: ctx.upperLastDiscard,
      earlyRound: ctx.earlyRound,
      wallCount: ctx.wallCount,
      jokerSubstitutes: ctx.jokerSubstitutes,
      selfDiscards: ctx.selfDiscards,
      opponents: ctx.opponents,
      rulesetId: ctx.ruleset?.id,
      style: this.getStyle(),
      situation: this.getSituation(),
      emitThought: Boolean(this.onThought),
      baseDelay,
      strategy: settings.strategyV2 ? settings.params : null,
    })
    if (settings.strategyV2 && decision.aiState) this.handState = decision.aiState
    if (!settings.strategyV2) this.handState = null
    this.publishThought(decision.thought)
    await this.wait(decision.thought?.delayMs ?? baseDelay)
    if (decision.kind === 'gang') return { kind: 'gang' }
    if (decision.kind === 'peng') return { kind: 'peng', discardIndex: decision.discardIndex }
    if (decision.kind === 'chi') return { kind: 'chi', meld: decision.meld }
    return { kind: 'pass' }
  }

  async requestChi(ctx: JiananChiContext): Promise<JiananChiAction> {
    if (!ctx.chiOptions.length) return { kind: 'pass' }
    const baseDelay = this.delays.claim
    const settings = this.strategySettings()
    // 吃也用同一套综合评估挑最合适的吃法；不划算就过。
    const decision = await runJiananAiClaim({
      aiState: settings.strategyV2 ? this.sessionFor(ctx.roundId, settings.params) : null,
      hand: ctx.hand,
      exposedMelds: ctx.exposedMelds ?? 0,
      melds: ctx.melds,
      canPeng: false,
      canGang: false,
      tile: ctx.tile,
      from: ctx.from,
      chiOptions: ctx.chiOptions,
      jokers: ctx.jokers,
      visibleTiles: ctx.visibleTiles,
      publicTiles: ctx.publicTiles,
      upperLastDiscard: ctx.upperLastDiscard,
      earlyRound: ctx.earlyRound,
      wallCount: ctx.wallCount,
      jokerSubstitutes: ctx.jokerSubstitutes,
      selfDiscards: ctx.selfDiscards,
      opponents: ctx.opponents,
      rulesetId: ctx.ruleset?.id,
      style: this.getStyle(),
      situation: this.getSituation(),
      emitThought: Boolean(this.onThought),
      baseDelay,
      strategy: settings.strategyV2 ? settings.params : null,
    })
    if (settings.strategyV2 && decision.aiState) this.handState = decision.aiState
    if (!settings.strategyV2) this.handState = null
    this.publishThought(decision.thought)
    await this.wait(decision.thought?.delayMs ?? baseDelay)
    if (decision.kind === 'chi') return { kind: 'chi', meld: decision.meld }
    return { kind: 'pass' }
  }

  async requestRobKong(ctx: JiananRobKongContext): Promise<JiananRobKongAction> {
    const ruleset = ctx.ruleset ?? JIANAN_RULESET
    const jokerSubstitutes = ctx.jokerSubstitutes ?? ['white']
    const canRob = ruleset.win.canRobKong(ctx.hand, ctx.tile, ctx.exposedMelds, {
      jokers: ctx.jokers,
      jokerSubstitutes,
      exposedTripletMeldCount: ctx.exposedTripletMeldCount,
    })
    if (!canRob) return 'pass'
    // 抢杠视同他家出张：推精同样要求手牌与副露无精且自己已博精，控制器内独立兜底。
    if (ruleset.id === 'jianan-legacy' && !canTuiJingWinOnDiscard(
      true,
      ctx.hand,
      ctx.tile,
      ctx.exposedMelds,
      ctx.jokers,
      jokerSubstitutes,
      (ctx.melds ?? []).flatMap((meld) => meld.tiles),
      ctx.selfDiscards ?? [],
    )) return 'pass'
    const action = decideRobKong({ hand: ctx.hand, exposedMelds: ctx.exposedMelds, tile: ctx.tile, from: ctx.from, jokers: ctx.jokers })
    if (action === 'win') this.speak('win', 0)
    return action
  }

  onDiscarded(): void {}
  reset(): void {
    this.handState = null
    this.handRoundId = undefined
    resetAiBubbleGateState(this.bubbleGate)
  }

  /** 取当前手牌会话；显式 roundId 变化时视为新的一局并重建。 */
  private sessionFor(roundId?: number, params?: AiStrategyParams): HandAiState {
    if (roundId !== undefined && this.handRoundId !== undefined && roundId !== this.handRoundId) {
      this.handState = null
      resetAiBubbleGateState(this.bubbleGate)
    }
    if (roundId !== undefined) this.handRoundId = roundId
    if (!this.handState) this.handState = createHandAiState(this.getStyle(), undefined, params)
    return this.handState
  }

  private mapTurn(decision: JiananTurnDecision): JiananTurnAction {
    switch (decision.kind) {
      case 'win': return { kind: 'win' }
      case 'added-kong': return { kind: 'added-kong', meldIndex: decision.meldIndex }
      case 'concealed-kong': return { kind: 'concealed-kong', tile: decision.tile }
      case 'discard': return { kind: 'discard', handIndex: decision.handIndex }
    }
  }

  private wait(ms: number): Promise<void> {
    return new Promise<void>((resolve) => this.scheduler(resolve, ms))
  }

  private publishThought(thought: AiThought | null | undefined) {
    if (!this.onThought) return
    const mode = this.strategySettings().params.bubbleMode
    if (!admitAiBubble(thought, mode, this.bubbleGate)) return
    if (!thought || !thought.text) return
    this.onThought(thought)
  }

  /** 不经过 Worker 的简单动作（点炮胡/抢杠胡/吃碰杠）：按事实直接冒一句。 */
  private speak(action: 'win' | 'gang', baseDelay: number) {
    if (!this.onThought) return
    const facts: ThoughtFacts = simpleFacts(action, baseDelay, {
      bubbleMode: this.strategySettings().params.bubbleMode,
    })
    this.publishThought(composeThought(facts))
  }
}
