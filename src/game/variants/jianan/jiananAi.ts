// 「吉安推精」AI 决策层（纯函数）：看手牌/局面 → 给出动作命令，不改任何状态。
// 决策与执行分离，可独立单元测试。
//
// 模式说明：
// - 经典本地玩法（推精）走「拟人积极」评估：向听/进张 + 形状价值 +
//   牌值（德国/博精/番型倍数）+ 主动弃精转德国 + 对手威胁与放炮危险（见 aiRead.ts）。
import type { Meld, TileType } from '../../core/contracts/types'
import { removeMatches } from '../../core/rules/actions'
import { canPeng, computeBoJing, evaluateBasePattern, matchingCount, naturalWaitingTiles, tuijingPatternOptions, waitingTiles, type ChiMeld, JIANAN_RULESET } from './jiananRules'
import { winCapAmount } from '../../core/local/tableMoney'
import type { RuleSet } from '../../core/rules/ruleset'
import { hasReadyDiscard, projectKongBloom } from './kongProjection'
import { compareHandProgress, evaluateHandProgress, handShanten, handShapeShanten, type HandProgress } from '../../shared/ai/handProgress'
import { canTuiJingSelfDrawWin } from './tuijingRules'
import type { PlayStyleTuning } from '../../shared/ai/playStyle'
import {
  boJingMultiplierFromRiver,
  dangerWeight,
  discardDanger,
  handValueBonus,
  wildcardCapLegal,

  maxOpponentThreat,
  patternPotentialInfo,
  progressValue,
  shapeValue,
  sevenPairsPotential,
  shiSanLanPotential,
  type OpponentView,
  type ReadContext,
} from './aiRead'
import { applyPlanToStyle, choosePlan, traitsFromTuning, type AiPlan, type TableSituation } from './aiPlan'
import {
  advanceHandAiState,
  opponentMemoryDanger,
  opponentMemoryLiveDiscount,
  type HandAiState,
  type OpponentMemoryState,
} from './aiHandSession'
import type { HandRouteId } from './aiRoutePlan'
import type { AiStrategyParams } from './aiStrategyConfig'
import { resolveStrategyParams } from './aiStrategyConfig'
import { effectiveExploration, softmaxPickCandidate } from './aiSoftChoice'
import type { SuitKey } from './aiOpponentProfile'
import { extractValueFeatures, valueNetScore, type ValueFeatureState } from './aiValueNet'
import {
  composeThought,
  emptyDiscardTrace,
  type AiThought,
  type AiThoughtAction,
  type DiscardTrace,
  type ThoughtFacts,
} from './aiThought'

function wildcardSet(jokers: readonly TileType[], jokerSubstitutes: readonly TileType[] = ['white']) {
  return new Set<TileType>([...jokers, ...jokerSubstitutes])
}

/** Shared automation candidate policy, also used by deadline fallbacks. */
export function jiananDiscardCandidates(hand: readonly TileType[], jokers: readonly TileType[], allowedIndices: readonly number[] = hand.map((_, i) => i)) {
  // Only actual jokers are protected; a substitute white participates in evaluation.
  const protectedTiles = new Set(jokers)
  const candidates = [...new Set(allowedIndices)].filter(i => Number.isInteger(i) && i >= 0 && i < hand.length)
    .map(index => ({ index, tile: hand[index] }))
  const ordinary = candidates.filter(({ tile }) => !protectedTiles.has(tile))
  return ordinary.length ? ordinary : candidates
}

/** The original low-cost shape score; full decisions add ready-hand/progress quality below. */
function discardShapeScore(hand: readonly TileType[], tile: TileType) {
  const same = hand.filter(t => t === tile).length - 1
  const suited = /^([mps])([1-9])$/.exec(tile)
  let neighbors = 0
  if (suited) {
    const rank = Number(suited[2])
    neighbors += hand.includes(`${suited[1]}${rank - 1}` as TileType) ? 1 : 0
    neighbors += hand.includes(`${suited[1]}${rank + 1}` as TileType) ? 1 : 0
  }
  return same * 4 + neighbors * 2 + (suited ? 0 : 6)
}

/** Bounded common fallback: preserve jokers using the same candidates and score as the normal AI. */
export function chooseFallbackDiscardIndex(hand: readonly TileType[], jokers: readonly TileType[], allowedIndices?: readonly number[]) {
  return jiananDiscardCandidates(hand, jokers, allowedIndices)
    .sort((a, b) => discardShapeScore(hand, a.tile) - discardShapeScore(hand, b.tile) || a.index - b.index)[0]?.index ?? -1
}

const waitingCache = new Map<string, TileType[]>()

// 推精：胡牌只认「德国」（手里没有精，或手里的精全部按原牌面使用成胡，即精还原）。
// 精当万能牌用（非还原）默认不能胡，只有按结算至少一家被封顶 300 元的带精自摸才放行。
// 因此 AI 算向听/听口/牌效时一律把精当普通牌（按牌面）算，不再把精当万能牌算假进度；
// 需要判断「带精封顶放行」时另由 effectiveReadyState 单独用万能口径检测。
function aiWaitingTiles(
  hand: TileType[],
  exposedMelds: number,
  jokers: readonly TileType[],
  rulesetId: string = JIANAN_RULESET.id,
  jokerSubstitutes: readonly TileType[] = ['white'],
  wildcard = false,
  exposedTripletMeldCount = 0,
) {
  const key = `${wildcard ? 'w' : 'n'}|${rulesetId}|${exposedMelds}|${exposedTripletMeldCount}|${[...jokers].sort().join(',')}|${[...jokerSubstitutes].sort().join(',')}|${[...hand].sort().join(',')}`
  const cached = waitingCache.get(key)
  if (cached) return cached
  // 自然口径：精按牌面用（德国/精还原）；万能口径只在「封顶放行」已稳成立时启用（再见 wildcardMode）。
  const waits = wildcard
    ? waitingTiles(hand, exposedMelds, [...jokers], [...jokerSubstitutes], tuijingPatternOptions(exposedTripletMeldCount))
    : naturalWaitingTiles(hand, exposedMelds, jokers, jokerSubstitutes)
  if (waitingCache.size >= 20_000) waitingCache.delete(waitingCache.keys().next().value!)
  waitingCache.set(key, waits)
  return waits
}

/**
 * 当前牌河博精倍率下，带精万能自摸是否已能稳定触发 300 封顶放行（最低 1 番平胡也算）。
 * 满足后精牌就是合法的万能牌：AI 应把它当万能牌算向听/听口并留住，而不是继续为刷倍率打掉。
 */
function wildcardMode(
  rulesetId: string,
  jokers: readonly TileType[],
  selfDiscards: readonly TileType[] = [],
  kongBloom = false,
): boolean {
  if (rulesetId !== 'jianan-legacy' || jokers.length === 0 || !selfDiscards.length) return false
  const multiplier = boJingMultiplierFromRiver(selfDiscards, jokers)
  return wildcardCapLegal(multiplier * (kongBloom ? 2 : 1))
}

/** 估值用的万能牌集合：自然口径下精不算万能（替身牌仍保留）；万能口径下精恢复万能。 */
function valuationWildcards(
  jokers: readonly TileType[],
  wildcard: boolean,
  jokerSubstitutes: readonly TileType[] = ['white'],
) {
  return wildcard ? wildcardSet(jokers, jokerSubstitutes) : wildcardSet([], jokerSubstitutes)
}

// thought 只在调用方显式传 emitThought 时附带（停顿节奏/气泡用）；旧调用返回对象保持原样。
export type JiananTurnDecision = (
  | { kind: 'win' }
  | { kind: 'added-kong'; meldIndex: number }
  | { kind: 'concealed-kong'; tile: TileType }
  | { kind: 'discard'; handIndex: number }
) & { thought?: AiThought; aiState?: HandAiState }

export type JiananClaimAction = (
  | { kind: 'gang' }
  | { kind: 'peng'; discardIndex?: number }
  | { kind: 'chi'; meld: ChiMeld }
  | { kind: 'pass' }
) & { thought?: AiThought; aiState?: HandAiState }

export type JiananRobKongAction = 'win' | 'pass'

export interface JiananTurnView {
  hand: TileType[]
  melds: Meld[]
  exposedMelds: number
  kongBloom: boolean
  jokers: TileType[]
  visibleTiles?: TileType[]
  publicTiles?: TileType[]
  upperLastDiscard?: TileType
  earlyRound?: boolean
  /** 剩余牌墙张数（残局节奏用） */
  wallCount?: number
  jokerSubstitutes?: TileType[]
  /** 自己本局的牌河（博精倍数与 AI 读牌用）。 */
  selfDiscards?: TileType[]
  /** 推精带精自摸放行：按自摸结算至少一家输家被封顶 300 元（回合层预计算）。 */
  jokerSelfDrawCap?: boolean
  ruleset?: RuleSet
  /** 刚吃/碰完（未摸牌）的回合：手牌只是 3n+2 的“待弃”形，不能直接宣告自摸胡。 */
  skipDraw?: boolean
  /** 其余三家的公开信息（牌河 + 副露），用于防守读牌；不传则不启用危险评估。 */
  opponents?: readonly OpponentView[]
  /** 可选：打法风格调参（本机回放统计出的习惯卡换算）；不传则与原来完全一致。 */
  style?: PlayStyleTuning | null
  /** 可选：桌面金钱形势（本家与其余三家的余额/积分），用于领先守、落后搏。 */
  situation?: TableSituation | null
  /** 是否附带「为什么这么打」（真实评估事实，供停顿节奏与气泡）；默认不附带。 */
  emitThought?: boolean
  /** 基础停顿（毫秒），用于把思考难度换算成停顿时长；不传按 0（不额外停顿）。 */
  baseDelay?: number
  /** 小型价值网络权重（>0 启用）：候选分差接近时按价值网络估计的长期收益修正排序。 */
  valueNet?: number | null
  /** 可选：每手牌 AI 会话状态（控制器持有并逐回合传入/收回）；不传走旧的逐回合计划逻辑。 */
  aiState?: HandAiState | null
  /** 可选：策略参数（探索温度/记忆权重/气泡节奏/原型开关）；不传按默认参数。 */
  strategy?: Partial<AiStrategyParams> | null
}

export interface JiananClaimView {
  hand: TileType[]
  exposedMelds: number
  /** 自己的副露（推精大七对/德国判定需要区分刻子杠与吃）。 */
  melds?: Meld[]
  tile: TileType
  from: number
  /** 手牌中是否已有 3 张可直杠（由回合层预计算） */
  canGang: boolean
  canPeng: boolean
  chiOptions: ChiMeld[]
  jokers: TileType[]
  visibleTiles?: TileType[]
  publicTiles?: TileType[]
  upperLastDiscard?: TileType
  earlyRound?: boolean
  /** 剩余牌墙张数（残局节奏用） */
  wallCount?: number
  /** 当前规则集（推精）；缺省推精。 */
  ruleset?: RuleSet
  /** 白板等替身牌（推精为 []）。 */
  jokerSubstitutes?: TileType[]
  /** 自己本局的牌河（博精倍数与 AI 读牌用）。 */
  selfDiscards?: TileType[]
  /** 其余三家的公开信息（牌河 + 副露）。 */
  opponents?: readonly OpponentView[]
  /** 可选：打法风格调参（本机回放统计出的习惯卡换算）；不传则与原来完全一致。 */
  style?: PlayStyleTuning | null
  /** 可选：桌面金钱形势（本家与其余三家的余额/积分），用于领先守、落后搏。 */
  situation?: TableSituation | null
  /** 是否附带「为什么这么动」（真实评估事实，供停顿节奏与气泡）；默认不附带。 */
  emitThought?: boolean
  /** 基础停顿（毫秒），用于把思考难度换算成停顿时长；不传按 0。 */
  baseDelay?: number
  /** 可选：每手牌 AI 会话状态（控制器持有并逐回合传入/收回）；不传走旧的逐回合计划逻辑。 */
  aiState?: HandAiState | null
  /** 可选：策略参数（探索温度/记忆权重/气泡节奏/原型开关）；不传按默认参数。 */
  strategy?: Partial<AiStrategyParams> | null
}

/** 是否启用「拟人积极」评估：吉安推精。 */
function personaMode(view: { ruleset?: RuleSet }): boolean {
  const id = (view.ruleset ?? JIANAN_RULESET).id
  return id === 'jianan-legacy'
}

/** 是否带对局上下文（对手公开牌/牌风/桌面形势）：有才启用局内计划与混合策略，旧调用行为不变。 */
function hasTableContext(view: {
  opponents?: readonly OpponentView[]
  style?: PlayStyleTuning | null
  situation?: TableSituation | null
}): boolean {
  return Boolean(view.opponents?.length || view.style || view.situation)
}

/** 这一局当下的打法（早巡/正常手牌 → quick；贪大牌/落后/特殊牌型 → big；危险弱手/领先 → guard）。 */
function tablePlanFor(input: {
  hand: readonly TileType[]
  jokers: readonly TileType[]
  rulesetId?: string
  exposedMelds: number
  opponents?: readonly OpponentView[]
  selfDiscards?: readonly TileType[]
  wallCount?: number
  style?: PlayStyleTuning | null
  situation?: TableSituation | null
  ready: boolean
  shanten: number
}): AiPlan | null {
  if (!hasTableContext(input)) return null
  const jokersInHand = input.hand.filter((tile) => input.jokers.includes(tile)).length
  // 推精牌型潜力：自然口径下精只能按牌面用；博精倍率已能稳触发封顶放行时，精恢复万能牌口径。
  const wild = wildcardMode(input.rulesetId ?? JIANAN_RULESET.id, input.jokers, input.selfDiscards ?? [])
  const specialScore = patternPotentialInfo([...input.hand], input.exposedMelds, wild ? [...input.jokers] : []).specialScore
  return choosePlan({
    ready: input.ready,
    shanten: input.shanten,
    specialScore,
    exposedMelds: input.exposedMelds,
    jokersInHand,
    boJingMultiplier: boJingMultiplierFromRiver(input.selfDiscards ?? [], input.jokers),
    threat: maxOpponentThreat(input.opponents, input.wallCount),
    wallCount: input.wallCount,
    style: input.style,
    situation: input.situation,
  })
}

/** 14 张手牌（摸牌后/待弃形）的最佳向听：已听返回 0，否则返回弃一张后的向听数。 */
function bestDiscardShanten(
  hand: readonly TileType[],
  exposedMelds: number,
  jokers: TileType[],
  rulesetId: string,
  jokerSubstitutes: readonly TileType[],
  selfDiscards: readonly TileType[] = [],
  kongBloom = false,
): number {
  const wild = wildcardMode(rulesetId, jokers, selfDiscards, kongBloom)
  return Math.max(1, handShanten([...hand], {
    exposedMelds,
    // 自然口径：精按普通牌面算（不把精当万能算假进度）；封顶放行已稳（wild）时恢复万能口径。
    wildcardTiles: [...valuationWildcards(jokers, wild, jokerSubstitutes)],
    waitingTiles: (tiles, exposed) => aiWaitingTiles(tiles, exposed, jokers, rulesetId, jokerSubstitutes, wild),
    specialHands: true,
  }))
}

/** 副露里的刻子/杠数量（推精大七对：有副露时须全为刻子/杠，吃、风杠不算）。 */
function exposedTripletCount(melds: readonly Meld[] | undefined): number {
  return (melds ?? []).filter((meld) => (
    meld.type !== 'chi' && meld.type !== 'flower' && !meld.windKong
  )).length
}

/**
 * 带精自摸能否靠「封顶放行」成为合法胡牌：按带精（非德国）自摸结算，至少一家输家
 * 原本应付超过 300 元封顶。自摸时至少有一家付 4H（闲家自摸庄家付 4H，庄家自摸三闲各付 4H），
 * H（元）= 牌型番数 × 杠上开花 2 × 博精倍数（1 元场 1 底注 = 1 元，带精非德国不加 +5），
 * 因此判定条件为 4 × 牌型番数 × 杠上开花 2 × 博精倍数 > 300。
 */
export function jokerWaitBreaksCap(
  hand: readonly TileType[],
  tile: TileType,
  exposedMeldCount: number,
  jokers: readonly TileType[],
  selfDiscards: readonly TileType[],
  exposedTripletMeldCount: number,
  kongBloom = false,
): boolean {
  const multiplier = computeBoJing(selfDiscards, jokers).multiplier
  if (multiplier <= 1) return false
  const cap = winCapAmount()
  if (!Number.isFinite(cap) || cap <= 0) return false
  const base = evaluateBasePattern(
    [...hand, tile],
    exposedMeldCount,
    [...jokers],
    [],
    [],
    tuijingPatternOptions(exposedTripletMeldCount),
  )
  if (!base) return false
  return 4 * base.fan * (kongBloom ? 2 : 1) * multiplier > cap
}

/** 当前手牌的最佳听口张数（弃一张非精后听口最多者）；>0 即已听牌。 */
function personaReadyInfo(
  view: JiananTurnView,
  rulesetId: string,
  jokerSubstitutes: readonly TileType[],
): { ready: boolean; bestWaits: number } {
  const wild = wildcardMode(rulesetId, view.jokers, view.selfDiscards, view.kongBloom)
  let bestWaits = 0
  for (let index = 0; index < view.hand.length; index += 1) {
    const rest = view.hand.filter((_, candidateIndex) => candidateIndex !== index)
    const waits = aiWaitingTiles(rest, view.exposedMelds, view.jokers, rulesetId, jokerSubstitutes, wild).length
    if (waits > bestWaits) bestWaits = waits
  }
  return { ready: bestWaits > 0, bestWaits }
}

/** 杠后听口不得比当前最佳听口明显变窄。 */
function kongKeepsShape(bestWaits: number, afterWaits: number) {
  if (afterWaits <= 0) return false
  if (bestWaits <= 1) return true
  return afterWaits >= Math.ceil(bestWaits * 0.6)
}

/** 回合决策：杠后全听特例 → 自摸胡 → 补杠 → 暗杠 → 弃牌。
 * random 注入以便引擎建议确定性化；默认 Math.random 维持既有行为。 */
export function decideTurn(view: JiananTurnView, random: () => number = Math.random): JiananTurnDecision {
  const wantThought = view.emitThought === true
  const threat = wantThought ? maxOpponentThreat(view.opponents, view.wallCount) : 0
  let sessionState: HandAiState | null = view.aiState ?? null
  const strategy = view.strategy ? resolveStrategyParams(view.strategy) : (view.aiState ? resolveStrategyParams() : null)
  let routeChanged = false
  let currentRoute: HandRouteId | null = sessionState?.route ?? null
  const finish = (
    decision: JiananTurnDecision,
    facts: Partial<ThoughtFacts> & { action: AiThoughtAction },
  ): JiananTurnDecision => {
    const out: JiananTurnDecision = sessionState ? { ...decision, aiState: sessionState } : decision
    if (!wantThought) return out
    return {
      ...out,
      thought: composeThought({
        action: facts.action,
        plan: facts.plan ?? null,
        ready: facts.ready ?? false,
        shanten: facts.shanten ?? 2,
        waitKinds: facts.waitKinds ?? 0,
        threat,
        danger: facts.danger ?? 0,
        candidates: facts.candidates ?? 1,
        topGap: facts.topGap ?? 16,
        changedBy: facts.changedBy ?? null,
        wallCount: view.wallCount ?? 99,
        baseDelay: view.baseDelay ?? 0,
        bubbleMode: strategy?.bubbleMode,
        route: facts.route ?? currentRoute,
        routeChanged: facts.routeChanged ?? routeChanged,
        rand: random,
      }),
    }
  }
  const guaranteedConcealedKong = (view.ruleset ?? JIANAN_RULESET).win
    .concealedKongs(view.hand, { jokers: view.jokers })
    .find((tile) => projectKongBloom({
      kind: 'concealed-kong', hand: view.hand, exposedMelds: view.exposedMelds,
      jokers: view.jokers, tile, visibleTiles: view.visibleTiles,
    }).guaranteedKongBloom)
  if (guaranteedConcealedKong) {
    return finish({ kind: 'concealed-kong', tile: guaranteedConcealedKong }, { action: 'gang', topGap: 20 })
  }

  const ruleset = view.ruleset ?? JIANAN_RULESET
  const rulesetId = ruleset.id
  const persona = personaMode(view)
  // 缺省 ['white'] 保留给旧调用方（白板限定替身）；推精由回合层显式传 []。
  const jokerSubstitutes = view.jokerSubstitutes ?? ['white']
  // 推精大七对：带副露时副露须全为刻子/杠（吃、风杠不算）。
  const exposedTripletMeldCount = (view.melds ?? []).filter((meld) => (
    meld.type !== 'chi' && meld.type !== 'flower' && !meld.windKong
  )).length
  // 刚吃/碰完未摸牌：手牌只是待弃形，不能宣告自摸胡。
  if (!view.skipDraw && ruleset.win.isWinningHand(view.hand, view.exposedMelds, {
    jokers: view.jokers,
    jokerSubstitutes,
    exposedTripletMeldCount,
  })) {
    const eligibleWin = canTuiJingSelfDrawWin(view.hand, view.exposedMelds, view.jokers, view.selfDiscards ?? [], exposedTripletMeldCount)
      || Boolean(view.jokerSelfDrawCap)
    if (eligibleWin) return finish({ kind: 'win' }, { action: 'win', ready: true, shanten: 0, topGap: 20 })
    // 推精：手牌有精当万能牌用（非精还原）时不能胡；先把一张精打出去，几张精里优先打「打完后听口最多」的那张。
    const jokerIndexes = view.hand
      .map((tile, index) => (view.jokers.includes(tile) ? index : -1))
      .filter((index) => index >= 0)
    if (jokerIndexes.length) {
      let bestIndex = jokerIndexes[0]
      let bestWaits = -1
      for (const index of jokerIndexes) {
        const rest = view.hand.filter((_, candidate) => candidate !== index)
        const waits = naturalWaitingTiles(
          rest, view.exposedMelds, view.jokers, jokerSubstitutes, tuijingPatternOptions(exposedTripletMeldCount),
        ).length
        if (waits > bestWaits) { bestWaits = waits; bestIndex = index }
      }
      return finish({ kind: 'discard', handIndex: bestIndex }, {
        action: 'discard',
        ready: bestWaits > 0,
        shanten: bestWaits > 0 ? 0 : 1,
        waitKinds: Math.max(0, bestWaits),
        candidates: jokerIndexes.length,
        topGap: 12,
      })
    }
  }

  const personaReady = persona
    ? personaReadyInfo(view, rulesetId, jokerSubstitutes)
    : { ready: false, bestWaits: 0 }

  const meldIndex = view.melds.findIndex(
    (meld) => meld.type === 'peng'
      && view.hand.includes(meld.tile),
  )
  if (meldIndex >= 0 && (persona
    ? shouldTakeAddedKongPersona(view, meldIndex, personaReady, rulesetId, jokerSubstitutes)
    : shouldTakeAddedKong(view))) {
    return finish({ kind: 'added-kong', meldIndex }, {
      action: 'gang',
      ready: personaReady.ready,
      topGap: 20,
    })
  }

  const kong = ruleset.win.concealedKongs(view.hand, { jokers: view.jokers })[0]
  if (kong && (persona
    ? shouldTakeConcealedKongPersona(view, kong, personaReady, rulesetId, jokerSubstitutes)
    : shouldTakeConcealedKong(view, kong))) {
    return finish({ kind: 'concealed-kong', tile: kong }, {
      action: 'gang',
      ready: personaReady.ready,
      topGap: 20,
    })
  }

  // 局内计划（只在对局上下文存在时启用）：先按当前手牌/威胁/桌面分差定打法，再据此调权重。
  // 若控制器带来了每手牌会话状态，则走连续意图 + 路线惯性 + 对手记忆；否则保持旧的逐回合计划。
  let plan: AiPlan | null = null
  let route: HandRouteId | undefined
  let focusSuit: SuitKey | null | undefined
  let memory: OpponentMemoryState | null = null
  if (persona) {
    const shanten = personaReady.ready
      ? 0
      : bestDiscardShanten(view.hand, view.exposedMelds, view.jokers, rulesetId, jokerSubstitutes, view.selfDiscards, view.kongBloom)
    if (view.aiState) {
      const previousRoute = view.aiState.route
      const advanced = advanceHandAiState(view.aiState, {
        hand: view.hand,
        melds: view.melds,
        exposedMelds: view.exposedMelds,
        jokers: view.jokers,
        selfDiscards: view.selfDiscards,
        opponents: view.opponents,
        wallCount: view.wallCount,
        ready: personaReady.ready,
        shanten,
        specialScore: patternPotentialInfo([...view.hand], view.exposedMelds, wildcardMode(rulesetId, view.jokers, view.selfDiscards, view.kongBloom) ? [...view.jokers] : []).specialScore,
        style: view.style,
        situation: view.situation,
        strategy,
      }, random)
      sessionState = advanced.state
      plan = advanced.plan
      route = advanced.state.route
      focusSuit = advanced.state.focusSuit
      memory = advanced.state.memory
      currentRoute = route
      routeChanged = view.aiState.turns > 0 && previousRoute !== route
    } else {
      plan = tablePlanFor({
        hand: view.hand,
        jokers: view.jokers,
        rulesetId,
        exposedMelds: view.exposedMelds,
        opponents: view.opponents,
        selfDiscards: view.selfDiscards,
        wallCount: view.wallCount,
        style: view.style,
        situation: view.situation,
        ready: personaReady.ready,
        shanten,
      })
    }
  }

  const trace = emptyDiscardTrace()
  const handIndex = chooseDiscardIndex(view.hand, view.jokers, random, {
    exposedMelds: view.exposedMelds,
    visibleTiles: view.visibleTiles,
    publicTiles: view.publicTiles,
    upperLastDiscard: view.upperLastDiscard,
    earlyRound: view.earlyRound,
    wallCount: view.wallCount,
    persona,
    rulesetId,
    selfDiscards: view.selfDiscards,
    opponents: view.opponents,
    jokerSubstitutes,
    exposedTripletMeldCount,
    kongBloom: view.kongBloom,
    style: view.style,
    plan,
    route,
    focusSuit,
    situation: view.situation,
    exploration: view.aiState ? strategy?.exploration : undefined,
    memory,
    memoryWeight: strategy?.memoryWeight ?? 1,
    trace: wantThought ? trace : undefined,
    // 刚吃/碰完的回合：不把刚拿进来的那种牌原样打回去（例如手上有重复的一张），避免「吃一条打一条」。
    avoidTile: view.skipDraw ? view.melds[view.melds.length - 1]?.tile : undefined,
    valueNet: view.valueNet,
  })
  return finish({ kind: 'discard', handIndex }, {
    action: 'discard',
    plan: plan?.id ?? trace.plan,
    ready: trace.ready,
    shanten: trace.shanten,
    waitKinds: trace.waitKinds,
    danger: trace.danger,
    candidates: trace.candidates,
    topGap: trace.topGap,
    changedBy: trace.changedBy,
    route: route ?? null,
  })
}

/** 当前手牌是否已听牌（存在打出某张后听口非空）。 */
function isTenpai(hand: TileType[], exposedMelds: number, jokers: TileType[]): boolean {
  return hasReadyDiscard(hand, exposedMelds, jokers)
}

/**
 * 补杠：把第 4 张亮出后别家可抢杠胡。
 * - 经典旧口径（回退）：牌河该牌出现越少越危险；已听牌且没现过就放弃。
 * - 拟人积极：没听牌就杠；已听牌时只要补杠后仍保持听牌、且场上现过（或已到残局）就杠。
 */
function shouldTakeAddedKongPersona(
  view: JiananTurnView,
  meldIndex: number,
  readyInfo: { ready: boolean; bestWaits: number },
  rulesetId: string,
  jokerSubstitutes: readonly TileType[],
): boolean {
  const meld = view.melds[meldIndex]
  if (!meld) return false
  const publicCount = matchingCount(view.publicTiles ?? [], meld.tile)
  if (!readyInfo.ready) return true
  const handIndex = view.hand.indexOf(meld.tile)
  if (handIndex < 0) return false
  const afterKong = view.hand.filter((_, index) => index !== handIndex)
  const wild = wildcardMode(rulesetId, view.jokers, view.selfDiscards, view.kongBloom)
  const afterWaits = aiWaitingTiles(afterKong, view.exposedMelds, view.jokers, rulesetId, jokerSubstitutes, wild).length
  if (!kongKeepsShape(readyInfo.bestWaits, afterWaits)) return false
  // 现过 1 张以上（别人手里最多 0~1 张，被抢杠概率低）或已到残局再杠。
  return publicCount >= 1 || (view.wallCount ?? 99) <= 24
}

function shouldTakeAddedKong(view: JiananTurnView): boolean {
  const meld = view.melds.find((item) => item.type === 'peng')
  if (!meld) return true
  const publicCount = matchingCount(view.publicTiles ?? [], meld.tile)
  if (publicCount >= 1) return true
  return !isTenpai(view.hand, view.exposedMelds, view.jokers)
}

/**
 * 暗杠：拟人积极口径——没听牌、或暗杠后仍保持听牌就杠（+60 底分，还多一次杠上开花机会）；
 * 正在做七对/十三烂等门清特殊牌型（潜力高）时不拆。
 */
function shouldTakeConcealedKongPersona(
  view: JiananTurnView,
  tile: TileType,
  readyInfo: { ready: boolean; bestWaits: number },
  rulesetId: string,
  jokerSubstitutes: readonly TileType[],
): boolean {
  if (!readyInfo.ready) return true
  const wild = wildcardMode(rulesetId, view.jokers, view.selfDiscards, view.kongBloom)
  const special = patternPotentialInfo(view.hand, view.exposedMelds, wild ? [...view.jokers] : []).specialScore
  if (special >= 12) return false
  const afterKong = view.hand.filter((item) => item !== tile)
  const afterWaits = aiWaitingTiles(afterKong, view.exposedMelds + 1, view.jokers, rulesetId, jokerSubstitutes, wild).length
  return kongKeepsShape(readyInfo.bestWaits, afterWaits)
}

/** 暗杠：移除 4 张后结构大变；旧口径已听牌时放弃，未听牌则杠。 */
function shouldTakeConcealedKong(view: JiananTurnView, _tile: TileType): boolean {
  return !isTenpai(view.hand, view.exposedMelds, view.jokers)
}

/** 做七对/十三烂等门清牌型时，不把三张的刻子明杠出去。 */
function personaDeclineDiscardGang(view: JiananClaimView, rulesetId: string): boolean {
  if (view.exposedMelds > 0) return false
  return patternPotentialInfo(view.hand, view.exposedMelds, wildcardMode(rulesetId, view.jokers, view.selfDiscards) ? [...view.jokers] : []).specialScore >= 12
}

/** 面对弃牌：能杠必杠（特殊牌型除外）→ 碰/吃的综合分优于过才做（听牌硬优先、一向听提升也积极开副露）→ 过。 */
export function decideClaim(view: JiananClaimView): JiananClaimAction {
  const wantThought = view.emitThought === true
  const threat = wantThought ? maxOpponentThreat(view.opponents, view.wallCount) : 0
  let sessionState: HandAiState | null = view.aiState ?? null
  const strategy = view.strategy ? resolveStrategyParams(view.strategy) : (view.aiState ? resolveStrategyParams() : null)
  let routeChanged = false
  let currentRoute: HandRouteId | null = sessionState?.route ?? null
  const finish = (
    decision: JiananClaimAction,
    facts: Partial<ThoughtFacts> & { action: AiThoughtAction },
  ): JiananClaimAction => {
    const out: JiananClaimAction = sessionState ? { ...decision, aiState: sessionState } : decision
    if (!wantThought) return out
    return {
      ...out,
      thought: composeThought({
        action: facts.action,
        plan: facts.plan ?? null,
        ready: facts.ready ?? false,
        shanten: facts.shanten ?? 2,
        waitKinds: facts.waitKinds ?? 0,
        threat,
        danger: facts.danger ?? 0,
        candidates: facts.candidates ?? 1,
        topGap: facts.topGap ?? 16,
        changedBy: facts.changedBy ?? null,
        wallCount: view.wallCount ?? 99,
        baseDelay: view.baseDelay ?? 0,
        bubbleMode: strategy?.bubbleMode,
        route: facts.route ?? currentRoute,
        routeChanged: facts.routeChanged ?? routeChanged,
      }),
    }
  }
  const ruleset = view.ruleset ?? JIANAN_RULESET
  const rulesetId = ruleset.id
  const persona = personaMode(view)
  const jokerSubstitutes = view.jokerSubstitutes ?? ['white']
  const exposedTripletMeldCount = exposedTripletCount(view.melds)

  if (view.canGang) {
    if (persona) {
      if (!personaDeclineDiscardGang(view, rulesetId)) return finish({ kind: 'gang' }, { action: 'gang', topGap: 20 })
    } else {
      return finish({ kind: 'gang' }, { action: 'gang', topGap: 20 })
    }
  }

  const extras: DiscardExtras = {
    persona,
    rulesetId,
    selfDiscards: view.selfDiscards,
    opponents: view.opponents,
    publicTiles: view.publicTiles,
    visibleTiles: view.visibleTiles,
    wallCount: view.wallCount,
    jokerSubstitutes,
    exposedTripletMeldCount,
    style: view.style,
  }
  const baseline = currentHandQuality(
    view.hand,
    view.exposedMelds,
    view.jokers,
    view.visibleTiles,
    view.publicTiles,
    view.upperLastDiscard,
    view.wallCount,
    extras,
  )
  // 吃碰前先按当前手牌与桌面形势定计划，再用叠了计划的牌风评估吃碰收益。
  let plan: AiPlan | null = null
  let route: HandRouteId | undefined
  let focusSuit: SuitKey | null | undefined
  if (persona) {
    const shanten = baseline.ready ? 0 : Math.max(1, baseline.progress.shanten)
    if (view.aiState) {
      const previousRoute = view.aiState.route
      const advanced = advanceHandAiState(view.aiState, {
        hand: view.hand,
        melds: view.melds,
        exposedMelds: view.exposedMelds,
        jokers: view.jokers,
        selfDiscards: view.selfDiscards,
        opponents: view.opponents,
        wallCount: view.wallCount,
        ready: baseline.ready,
        shanten,
        specialScore: baseline.specialScore,
        style: view.style,
        situation: view.situation,
        strategy,
      })
      sessionState = advanced.state
      plan = advanced.plan
      route = advanced.state.route
      focusSuit = advanced.state.focusSuit
      currentRoute = route
      routeChanged = view.aiState.turns > 0 && previousRoute !== route
      extras.memory = advanced.state.memory
      extras.memoryWeight = strategy?.memoryWeight ?? 1
    } else {
      plan = tablePlanFor({
        hand: view.hand,
        jokers: view.jokers,
        rulesetId,
        exposedMelds: view.exposedMelds,
        opponents: view.opponents,
        selfDiscards: view.selfDiscards,
        wallCount: view.wallCount,
        style: view.style,
        situation: view.situation,
        ready: baseline.ready,
        shanten,
      })
    }
  }
  if (plan) extras.style = applyPlanToStyle(view.style, plan)
  extras.route = route
  extras.focusSuit = focusSuit
  if (route) currentRoute = route
  const candidates: Array<{
    action: Exclude<JiananClaimAction, { kind: 'pass' }>
    quality: DiscardQuality
  }> = []

  if (view.canPeng && canPeng(view.hand, view.tile, view.jokers)) {
    const afterPeng = removeMatches(view.hand, view.tile, 2)
    const discard = bestDiscardAfterClaim(
      afterPeng,
      view.exposedMelds + 1,
      view.jokers,
      view.visibleTiles,
      view.earlyRound,
      view.publicTiles,
      view.upperLastDiscard,
      view.wallCount,
      extras,
      view.tile,
    )
    if (discard) candidates.push({
      action: { kind: 'peng', discardIndex: discard.index },
      quality: discard.quality,
    })
  }

  for (const meld of view.chiOptions) {
    const afterChi = removeClaimedMeldTiles(view.hand, meld, view.tile)
    if (!afterChi) continue
    const discard = bestDiscardAfterClaim(
      afterChi,
      view.exposedMelds + 1,
      view.jokers,
      view.visibleTiles,
      view.earlyRound,
      view.publicTiles,
      view.upperLastDiscard,
      view.wallCount,
      extras,
      view.tile,
    )
    if (discard) candidates.push({ action: { kind: 'chi', meld }, quality: discard.quality })
  }

  const best = candidates
    .filter((candidate) => {
      if (compareClaimQuality(candidate.quality, baseline) <= 0) return false
      if (!persona) {
        // 旧口径：未听散手不因一阶估值就贸然开副露。
        return candidate.quality.ready || baseline.ready
      }
      if (candidate.quality.ready) return true
      if (baseline.ready) return false
      // 防守计划下不乱开副露：除非这一手能直接听牌，否则宁可过。
      if (plan?.id === 'guard') return false
      // 拟人积极：一向听/二向听时能为明显提速/提质量开副露，但不拆高潜力门清特殊牌型。
      if (baseline.specialScore >= 12) return false
      const candidateProgress = candidate.quality.progress
      const baselineProgress = baseline.progress
      if (candidateProgress.shanten >= baselineProgress.shanten) return false
      if (candidateProgress.shanten > 2) return false
      if (candidateProgress.ukeire < 4) return false
      // 开副露后要打出的那张牌可能更危险，给一点容差但别为危险张强行上听。
      // 风格卡的 claimBias：正数（玩家不爱开副露）抬高门槛，负数（玩家爱开副露）放宽门槛。
      return candidate.quality.structureScore > baseline.structureScore - 24 + (extras.style?.claimBias ?? 0)
    })
    .sort((a, b) => compareClaimQuality(b.quality, a.quality) || claimActionPriority(a.action) - claimActionPriority(b.action))[0]
  if (best) {
    return finish(best.action, {
      action: best.action.kind,
      plan: plan?.id ?? null,
      ready: best.quality.ready,
      shanten: best.quality.progress.shanten,
      waitKinds: best.quality.waits.length,
      danger: best.quality.danger,
      candidates: candidates.length,
      topGap: Math.max(0, best.quality.structureScore - baseline.structureScore),
    })
  }
  // 过牌：没得选就飞快；有候选但都差一截时，差得越少停得越久（topGap 越小）。
  let closest = 32
  for (const candidate of candidates) {
    closest = Math.min(closest, Math.abs(candidate.quality.structureScore - baseline.structureScore))
  }
  return finish({ kind: 'pass' }, {
    action: 'pass',
    plan: plan?.id ?? null,
    ready: baseline.ready,
    shanten: baseline.ready ? 0 : Math.max(1, baseline.progress.shanten),
    waitKinds: baseline.waits.length,
    candidates: candidates.length,
    topGap: candidates.length ? closest : 99,
  })
}

function claimActionPriority(action: Exclude<JiananClaimAction, { kind: 'pass' }>) {
  return action.kind === 'peng' ? 0 : 1
}

function removeClaimedMeldTiles(hand: TileType[], meld: ChiMeld, tile: TileType): TileType[] | null {
  const remaining = [...hand]
  for (const meldTile of meld.tiles) {
    if (meldTile === tile) continue
    const index = remaining.indexOf(meldTile)
    if (index < 0) return null
    remaining.splice(index, 1)
  }
  return remaining
}

interface DiscardQuality {
  ready: boolean
  /** 推精：手牌带精且未博精，这张听牌只能自摸、不能接炮。 */
  selfDrawOnlyReady?: boolean
  waits: TileType[]
  effectiveRemaining: number
  specialScore: number
  heuristic: number
  safetyScore: number
  /** 实际弃牌排序用总分（拟人模式含弃牌安全度/危险度）。 */
  netScore: number
  /** 不含「弃牌安全度 / 危险度」的结构分：用于吃碰前后同口径比较，避免为了打出安全张而硬吃硬碰。 */
  structureScore: number
  /** 这张牌的放炮危险分（越高越危险；无对手信息为 0）。 */
  danger: number
  /** 这张牌的牌值/番型/博精相关分（越大越像做大牌；仅拟人模式计算）。 */
  valueScore: number
  progress: HandProgress
}

/** 内部弃牌质量评估参数。 */
interface DiscardExtras {
  /** 拟人积极评估开关（推精为 true）。 */
  persona?: boolean
  rulesetId?: string
  selfDiscards?: readonly TileType[]
  opponents?: readonly OpponentView[]
  publicTiles?: readonly TileType[]
  visibleTiles?: readonly TileType[]
  wallCount?: number
  jokerSubstitutes?: readonly TileType[]
  /** 副露里的刻子/杠数量（推精大七对/德国判定）。 */
  exposedTripletMeldCount?: number
  /** 是否杠上开花（自摸型额外 ×2，封顶放行估值要算进去）。 */
  kongBloom?: boolean
  /** 可选：打法风格调参（本机回放统计出的习惯卡换算）；不传则与原来完全一致。 */
  style?: PlayStyleTuning | null
  /** 可选：桌面金钱形势（本家与其余三家的余额/积分）。 */
  situation?: TableSituation | null
  /** 路线层当前选中路线与染手目标花色。 */
  route?: HandRouteId
  focusSuit?: SuitKey | null
  /** 对手记忆与权重（记忆参与放炮危险/听口存活判断）。 */
  memory?: OpponentMemoryState | null
  memoryWeight?: number
}

function jiananProgress(
  hand: TileType[],
  exposedMelds: number,
  jokers: TileType[],
  visibleTiles: TileType[] = hand,
  rulesetId: string = JIANAN_RULESET.id,
  jokerSubstitutes: readonly TileType[] = ['white'],
  wildcard = false,
  exposedTripletMeldCount = 0,
) {
  return evaluateHandProgress(hand, {
    exposedMelds,
    // 自然口径只让替身牌当万能；wild 为真（博精倍率已能靠封顶放行带精自摸）时精恢复万能口径。
    wildcardTiles: [...valuationWildcards(jokers, wildcard, jokerSubstitutes)],
    visibleTiles,
    waitingTiles: (tiles, exposed) => aiWaitingTiles(tiles, exposed, jokers, rulesetId, jokerSubstitutes, wildcard, exposedTripletMeldCount),
    specialHands: true,
  })
}

/**
 * 推精的听牌资格：
 * 1. 自然听口（无精，或所有精都按牌面还原成胡）→ 真正听牌，任何胡法都成立；
 * 2. 其余带精万能牌听牌默认不算听（不能胡），只有按自摸结算至少一家被封顶 300 元的
 *    「封顶放行」大牌才单独算听牌。
 * 普通向听/牌效一律用自然口径，避免把万能牌算成假进度、导致 AI 抱着精不打。
 */
function effectiveReadyState(
  rulesetId: string,
  jokers: TileType[],
  hand: readonly TileType[],
  exposedMeldCount: number,
  naturalWaits: readonly TileType[],
  naturalShanten: number,
  jokerSubstitutes: readonly TileType[],
  options: { selfDiscards?: readonly TileType[]; exposedTripletMeldCount?: number; kongBloom?: boolean } = {},
): { ready: boolean; shanten: number; capReady: boolean; naturalReady: boolean; waits: TileType[] } {
  const naturalReady = naturalWaits.length > 0
  let capWaits: TileType[] = []
  if (rulesetId === 'jianan-legacy' && jokers.length > 0 && hand.some((tile) => jokers.includes(tile))) {
    const exposedTripletMeldCount = options.exposedTripletMeldCount ?? 0
    // 同一手牌里，自然听口按德国算；带精万能听口只有在能触发 300 封顶放行时才算合法胡。
    const wildcardWaits = waitingTiles(
      [...hand],
      exposedMeldCount,
      jokers,
      [...jokerSubstitutes],
      tuijingPatternOptions(exposedTripletMeldCount),
    )
    capWaits = wildcardWaits.filter((tile) => jokerWaitBreaksCap(
      hand, tile, exposedMeldCount, jokers, options.selfDiscards ?? [], exposedTripletMeldCount,
      options.kongBloom ?? false,
    ))
  }
  if (naturalReady || capWaits.length > 0) {
    const waits = [...new Set<TileType>([...naturalWaits, ...capWaits])]
    return { ready: true, shanten: 0, capReady: capWaits.length > 0, naturalReady, waits }
  }
  return { ready: false, shanten: Math.max(1, naturalShanten), capReady: false, naturalReady: false, waits: [] }
}

/** 牌值是否按「德国」口径估值：自然听牌（精全按牌面还原）或无精时算德国；
 * 仅靠带精万能牌封顶放行才听牌时按非德国（带精）算；没听牌时攥着精不等于放弃德国，
 * 仍按可做到的德国胡牌估值——否则手里一有精就被当成「非德国低价胡」，弃精刷倍率会被高估。 */
function deutschValuation(
  _hand: readonly TileType[],
  _jokers: readonly TileType[],
  state: { capReady: boolean; naturalReady: boolean },
): boolean {
  if (state.naturalReady) return true
  if (state.capReady) return false
  return true
}

function currentHandQuality(
  hand: TileType[],
  exposedMelds: number,
  jokers: TileType[],
  visibleTiles: TileType[] = hand,
  _publicTiles: TileType[] = [],
  _upperLastDiscard?: TileType,
  wallCount?: number,
  extras: DiscardExtras = {},
): DiscardQuality {
  const persona = extras.persona === true
  const rulesetId = extras.rulesetId ?? JIANAN_RULESET.id
  const jokerSubstitutes = extras.jokerSubstitutes ?? ['white']
  const wild = wildcardMode(rulesetId, jokers, extras.selfDiscards ?? [], extras.kongBloom ?? false)
  const progress = jiananProgress(hand, exposedMelds, jokers, visibleTiles, rulesetId, jokerSubstitutes, wild, extras.exposedTripletMeldCount ?? 0)
  const rawWaits = progress.waits
  const effectiveState = persona
    ? effectiveReadyState(rulesetId, jokers, hand, exposedMelds, rawWaits, progress.shanten, jokerSubstitutes, {
      selfDiscards: extras.selfDiscards,
      exposedTripletMeldCount: extras.exposedTripletMeldCount,
      kongBloom: extras.kongBloom,
    })
    : { ready: rawWaits.length > 0, shanten: progress.shanten, capReady: false, naturalReady: rawWaits.length > 0, waits: rawWaits }
  const ready = effectiveState.ready
  const waits = effectiveState.waits
  const effectiveRemaining = waits.reduce((total, tile) => total + remainingCount(tile, visibleTiles), 0)
  const effectiveProgress: HandProgress = { ...progress, shanten: effectiveState.shanten, waits }
  const patternInfo = persona ? patternPotentialInfo(hand, exposedMelds, wild ? [...jokers] : []) : null
  const specialScore = patternInfo ? patternInfo.specialScore : specialPatternScore(hand, exposedMelds, wild ? [...jokers] : [])
  const lateGame = (wallCount ?? 99) <= 8
  const attackScore = handQualityAttackScore(ready ? waits : [], ready ? effectiveRemaining : 0, specialScore, lateGame)
  let netScore = attackScore
  if (persona) {
    const valueBonus = handValueBonus({
      hand, jokers, selfDiscards: extras.selfDiscards, weightedPatternBonus: patternInfo!.weightedBonus,
      deutsch: deutschValuation(hand, jokers, effectiveState),
    })
    const efficiency = ready ? 0 : progressValue(effectiveProgress) + shapeValue(hand, wild ? [...jokers] : []) * 0.35
    netScore += valueBonus * (extras.style?.valueScale ?? 1) + efficiency * (extras.style?.efficiencyScale ?? 1)
  }
  return {
    ready,
    waits,
    effectiveRemaining,
    specialScore,
    heuristic: 0,
    safetyScore: 0,
    netScore,
    structureScore: netScore,
    danger: 0,
    valueScore: 0,
    progress: effectiveProgress,
  }
}

/** 吃碰决策专用：按结构分比较（双方都不含当前弃牌的安全度/危险度）。 */
function compareClaimQuality(a: DiscardQuality, b: DiscardQuality): number {
  if (a.ready !== b.ready) return a.ready ? 1 : -1
  if (a.structureScore !== b.structureScore) return a.structureScore - b.structureScore
  if (!a.ready && a.specialScore !== b.specialScore) return a.specialScore - b.specialScore
  const progress = compareHandProgress(a.progress, b.progress)
  if (progress !== 0) return progress
  if (a.effectiveRemaining !== b.effectiveRemaining) return a.effectiveRemaining - b.effectiveRemaining
  if (a.waits.length !== b.waits.length) return a.waits.length - b.waits.length
  if (a.specialScore !== b.specialScore) return a.specialScore - b.specialScore
  return 0
}

function compareQuality(a: DiscardQuality, b: DiscardQuality, deferSelfDrawOnly = false): number {
  if (a.ready !== b.ready) {
    // 只能靠自摸的带精听牌不具备抢铳资格：若净分明显落后，就不能无条件压过弃精/安全张。
    // 仅用于回合弃牌排序；吃碰后的听牌判定仍按原口径。
    if (deferSelfDrawOnly && a.ready && a.selfDrawOnlyReady) return a.netScore >= b.netScore - 20 ? 1 : -1
    if (deferSelfDrawOnly && b.ready && b.selfDrawOnlyReady) return b.netScore >= a.netScore - 20 ? -1 : 1
    return a.ready ? 1 : -1
  }
  if (a.netScore !== b.netScore) return a.netScore - b.netScore
  if (!a.ready && a.specialScore !== b.specialScore) return a.specialScore - b.specialScore
  const progress = compareHandProgress(a.progress, b.progress)
  if (progress !== 0) return progress
  if (a.effectiveRemaining !== b.effectiveRemaining) return a.effectiveRemaining - b.effectiveRemaining
  if (a.waits.length !== b.waits.length) return a.waits.length - b.waits.length
  if (a.specialScore !== b.specialScore) return a.specialScore - b.specialScore
  return b.heuristic - a.heuristic
}

function bestDiscardAfterClaim(
  hand: TileType[],
  exposedMelds: number,
  jokers: TileType[],
  visibleTiles: TileType[] = hand,
  earlyRound = false,
  publicTiles: TileType[] = [],
  upperLastDiscard?: TileType,
  wallCount?: number,
  extras: DiscardExtras = {},
  avoidTile?: TileType,
) {
  if (!hand.length) return null
  const rawCandidates = extras.persona === true
    ? hand.map((tile, index) => ({ index, tile }))
    : jiananDiscardCandidates(hand, jokers)
  // 刚吃/碰进来的牌型（claimTile）不再原样打回去：手里有同面重复牌时，优先打别的牌；
  // 只有整手全是该牌时才允许打出。
  const preferred = avoidTile ? rawCandidates.filter(({ tile }) => tile !== avoidTile) : rawCandidates
  const candidates = (preferred.length ? preferred : rawCandidates)
    .map(({ tile, index }) => {
      const afterDiscard = hand.filter((_, candidateIndex) => candidateIndex !== index)
      return {
        index,
        tile,
        quality: discardQuality(
          afterDiscard,
          tile,
          exposedMelds,
          jokers,
          visibleTiles,
          earlyRound,
          publicTiles,
          upperLastDiscard,
          wallCount,
          true,
          extras,
        ),
      }
    })
  return candidates
    .sort((a, b) => compareQuality(b.quality, a.quality) || a.index - b.index)[0] ?? null
}

function discardQuality(
  afterDiscard: TileType[],
  discarded: TileType,
  exposedMelds: number,
  jokers: TileType[],
  visibleTiles: TileType[],
  earlyRound: boolean,
  publicTiles: TileType[] = [],
  upperLastDiscard?: TileType,
  wallCount?: number,
  includeProgress = true,
  extras: DiscardExtras = {},
): DiscardQuality {
  const persona = extras.persona === true
  const rulesetId = extras.rulesetId ?? JIANAN_RULESET.id
  const jokerSubstitutes = extras.jokerSubstitutes ?? ['white']
  const isJokerDiscard = jokers.includes(discarded)
  const selfAfter = isJokerDiscard ? [...(extras.selfDiscards ?? []), discarded] : (extras.selfDiscards ?? [])
  // 牌河倍率一旦高到带精万能自摸平胡都能封顶放行，精就是合法万能牌：恢复万能口径估值。
  const wild = wildcardMode(rulesetId, jokers, selfAfter, extras.kongBloom ?? false)
  const exposedTripletMeldCount = extras.exposedTripletMeldCount ?? 0
  const waits = aiWaitingTiles(afterDiscard, exposedMelds, jokers, rulesetId, jokerSubstitutes, wild, exposedTripletMeldCount)
  let progress: HandProgress
  if (includeProgress) {
    progress = jiananProgress(afterDiscard, exposedMelds, jokers, visibleTiles, rulesetId, jokerSubstitutes, wild, exposedTripletMeldCount)
  } else if (persona) {
    // 初筛阶段只算向听（DFS 一次，不做 34 面枚举），避免每个候选都跑完整进张枚举。
    const shanten = waits.length ? 0 : Math.max(1, handShanten(afterDiscard, {
      exposedMelds,
      wildcardTiles: [...valuationWildcards(jokers, wild, jokerSubstitutes)],
      waitingTiles: (tiles, exposed) => aiWaitingTiles(tiles, exposed, jokers, rulesetId, jokerSubstitutes, wild, exposedTripletMeldCount),
      specialHands: true,
    }))
    progress = { shanten, waits, effectiveTiles: [], ukeire: waits.reduce((total, tile) => total + remainingCount(tile, visibleTiles), 0), effectiveRemaining: waits.reduce((total, tile) => total + remainingCount(tile, visibleTiles), 0) }
  } else {
    progress = { shanten: waits.length ? 0 : 8, waits, effectiveTiles: [], ukeire: 0, effectiveRemaining: 0 }
  }
  const patternInfo = persona ? patternPotentialInfo(afterDiscard, exposedMelds, wild ? [...jokers] : []) : null
  const specialScore = patternInfo ? patternInfo.specialScore : specialPatternScore(afterDiscard, exposedMelds, wild ? [...jokers] : [])
  const safetyScore = publicSafetyScore(discarded, publicTiles, upperLastDiscard)
  const lateGame = (wallCount ?? 99) <= 8
  const effectiveState = persona
    ? effectiveReadyState(rulesetId, jokers, afterDiscard, exposedMelds, waits, progress.shanten, jokerSubstitutes, {
      selfDiscards: selfAfter,
      exposedTripletMeldCount: extras.exposedTripletMeldCount,
      kongBloom: extras.kongBloom,
    })
    : { ready: waits.length > 0, shanten: progress.shanten, capReady: false, naturalReady: waits.length > 0, waits }
  const ready = effectiveState.ready
  const effectiveShanten = effectiveState.shanten
  const effectiveWaits = effectiveState.waits
  const effectiveRemaining = effectiveWaits.reduce((total, tile) => total + remainingCount(tile, visibleTiles), 0)
  const effectiveProgress: HandProgress = { ...progress, shanten: effectiveShanten, waits: effectiveWaits }
  // 推精：手牌有精且自己还没博精时，点炮胡资格为 0，所谓「自然听牌」只能靠自摸，
  // 不能按可抢铳的听牌给全额进攻分，也不能因此放松防守权重；同时首选应主动飘精解锁点炮与博精。
  const canRon = isRonEligible(rulesetId, afterDiscard, jokers, selfAfter)
  const selfDrawOnlyReady = persona && ready && !canRon && !wild
  const attackScore = handQualityAttackScore(
    ready ? effectiveWaits : [],
    ready ? effectiveRemaining : 0,
    specialScore,
    lateGame,
    selfDrawOnlyReady,
  )
  const safetyBonus = safetyScore * (lateGame && ready ? 4 : 2)
  let netScore = attackScore + safetyBonus
  let dangerPenalty = 0
  let dangerScore = 0
  let valueScore = 0
  if (persona) {
    const valueBonus = handValueBonus({
      hand: afterDiscard, jokers, selfDiscards: selfAfter, weightedPatternBonus: patternInfo!.weightedBonus,
      deutsch: deutschValuation(afterDiscard, jokers, effectiveState),
    })
    const readContext: ReadContext = {
      opponents: extras.opponents,
      visibleTiles,
      publicTiles,
      wallCount,
      selfDiscards: selfAfter,
      jokers,

    }
    const danger = discardDanger(discarded, readContext)
    // 对手记忆加深：对手明确在做某门花色时，那门花色更危险；对手已博精时整体更谨慎。
    const memoryWeight = extras.memoryWeight ?? 1
    const memoryDanger = extras.memory && memoryWeight > 0
      ? opponentMemoryDanger(discarded, extras.memory, jokers, memoryWeight)
      : 0
    dangerScore = danger + memoryDanger
    // 弃精不再靠额外奖励：倍率未封顶前由 valueBonus 实算收益；封顶饱和后（wild）精恢复万能牌估值并留住。
    valueScore = valueBonus
    const efficiency = ready ? 0 : progressValue(effectiveProgress) + shapeValue(afterDiscard, wild ? [...jokers] : []) * 0.35
    const style = extras.style
    // 对手囤着某门花色时，听那门花色的剩余张更少：按记忆折扣听口价值（用于进攻选路）。
    const liveDiscount = extras.memory && memoryWeight > 0
      ? opponentMemoryLiveDiscount(effectiveWaits, extras.memory, jokers, memoryWeight)
      : 0
    // 仅能自摸的「带精听牌」不能享受听牌的防守放松，避免为保自摸去搏高危险中张点炮。
    dangerPenalty = dangerScore * dangerWeight(ready && canRon, effectiveShanten, wallCount) * (style?.dangerScale ?? 1)
    // 首次飘精解锁点炮资格：让攥精听牌的 AI 愿意先打精，而不是抱着精打危险张。
    const unlockRonBonus = rulesetId === 'jianan-legacy' && isJokerDiscard
      && !isRonEligible(rulesetId, afterDiscard, jokers, extras.selfDiscards ?? [])
      ? (afterDiscard.some((tile) => jokers.includes(tile)) ? 8 : 22)
      : 0
    netScore += valueBonus * (style?.valueScale ?? 1)
      + efficiency * (style?.efficiencyScale ?? 1)
      + unlockRonBonus
      - dangerPenalty
      - liveDiscount * (style?.efficiencyScale ?? 1)
    // 染手路线：留目标花色本身给一点点额外牌值，不改变牌效/危险的量纲。
    if (extras.route === 'flush' && extras.focusSuit) {
      const focusAfter = afterDiscard.reduce((count, tile) => count + (tile[0] === extras.focusSuit ? 1 : 0), 0)
      netScore += focusAfter * 1.2
      valueScore += focusAfter * 0.3
    }
  }
  return {
    ready,
    selfDrawOnlyReady,
    waits: effectiveWaits,
    effectiveRemaining,
    specialScore,
    heuristic: discardHeuristic(afterDiscard, discarded, jokers, earlyRound),
    safetyScore,
    netScore,
    structureScore: netScore - safetyBonus + dangerPenalty,
    danger: dangerScore,
    valueScore,
    progress: effectiveProgress,
  }
}

/** 失误时允许挑次优候选的最大分差：只和「差不多」的牌换，不故意拆好型、送大炮。 */
const MISTAKE_CHOICE_WINDOW = 18

function handQualityAttackScore(
  waits: TileType[],
  effectiveRemaining: number,
  specialScore: number,
  lateGame = false,
  selfDrawOnly = false,
) {
  // 残局未听牌时更看重听口（冲牌）：攻击分整体上调。
  // 只靠自摸的带精听牌不能接炮，听牌收益按可抢铳听牌的约一半计。
  const readyBonus = waits.length > 0 ? (selfDrawOnly ? 36 : 80) : 0
  const lateBonus = lateGame && waits.length > 0 ? (selfDrawOnly ? 8 : 20) : 0
  return readyBonus + lateBonus + waits.length * 10 + effectiveRemaining * 2 + specialScore * 3
}

/** 推精点炮资格：与 canTuiJingWinOnDiscard 同口径（手牌无精且自己牌河已博精）。 */
function isRonEligible(
  rulesetId: string,
  hand: readonly TileType[],
  jokers: readonly TileType[],
  selfDiscards: readonly TileType[],
): boolean {
  if (rulesetId !== 'jianan-legacy' || !jokers.length) return true
  if (hand.some((tile) => jokers.includes(tile))) return false
  return selfDiscards.some((tile) => jokers.includes(tile))
}

/**
 * 只根据牌河和公开副露评估安全度：公开出现越多越安全；上家刚打过的牌优先跟打。
 * 147 只作为软提示，不把一四七关系当成绝对安全。
 */
function publicSafetyScore(tile: TileType, publicTiles: TileType[], upperLastDiscard?: TileType) {
  const publicCount = matchingCount(publicTiles, tile)
  let score = publicCount >= 3 ? 24 : publicCount >= 2 ? 12 : publicCount >= 1 ? 4 : 0
  if (upperLastDiscard === tile) score += 12

  const suited = /^([mps])([1-9])$/.exec(tile)
  if (suited && (suited[2] === '1' || suited[2] === '7')) {
    const middle = `${suited[1]}4` as TileType
    if (publicTiles.includes(middle)) score += 5
  }
  return score
}

function remainingCount(tile: TileType, visibleTiles: readonly TileType[]) {
  let seen = 0
  for (const visible of visibleTiles) if (visible === tile) seen += 1
  return Math.max(0, 4 - seen)
}

export interface ValueNetHandInput {
  /** 候选弃牌后的手牌（13 张或更少）。 */
  hand: readonly TileType[]
  /** 刚打出的牌（用于危险度与弃精特征）。 */
  discarded?: TileType
  exposedMelds: number
  jokers: TileType[]
  visibleTiles?: readonly TileType[]
  publicTiles?: readonly TileType[]
  selfDiscards?: readonly TileType[]
  wallCount?: number
  opponents?: readonly OpponentView[]
  situation?: TableSituation | null
  exposedTripletMeldCount?: number
  kongBloom?: boolean
  rulesetId?: string
  jokerSubstitutes?: readonly TileType[]
}

/**
 * 抽取「某候选弃牌之后」的局面特征（与训练采样共用同一函数，保证线上线下同分布）。
 * 会重算一次向听/进张，只在启用价值网络且候选分接近时调用。
 */
export function valueNetFeaturesForHand(input: ValueNetHandInput): number[] {
  const rulesetId = input.rulesetId ?? JIANAN_RULESET.id
  const jokerSubstitutes = input.jokerSubstitutes ?? ['white']
  const jokers = input.jokers
  const exposedMelds = input.exposedMelds
  const hand = [...input.hand]
  const visibleTiles = [...(input.visibleTiles ?? hand)]
  const publicTiles = [...(input.publicTiles ?? [])]
  const selfDiscards = [...(input.selfDiscards ?? [])]
  const wallCount = input.wallCount ?? 99
  const discarded = input.discarded
  const isJokerDiscard = discarded !== undefined && jokers.includes(discarded)
  const selfAfter = isJokerDiscard ? [...selfDiscards, discarded] : selfDiscards
  const wild = wildcardMode(rulesetId, jokers, selfAfter, input.kongBloom ?? false)
  const exposedTripletMeldCount = input.exposedTripletMeldCount ?? 0
  const waits = aiWaitingTiles(hand, exposedMelds, jokers, rulesetId, jokerSubstitutes, wild, exposedTripletMeldCount)
  const progress = jiananProgress(hand, exposedMelds, jokers, visibleTiles, rulesetId, jokerSubstitutes, wild, exposedTripletMeldCount)
  const patternInfo = patternPotentialInfo(hand, exposedMelds, wild ? [...jokers] : [])
  const effectiveState = effectiveReadyState(rulesetId, jokers, hand, exposedMelds, waits, progress.shanten, jokerSubstitutes, {
    selfDiscards: selfAfter,
    exposedTripletMeldCount: input.exposedTripletMeldCount,
    kongBloom: input.kongBloom,
  })
  const effectiveWaits = effectiveState.waits
  const effectiveRemaining = effectiveWaits.reduce((total, tile) => total + remainingCount(tile, visibleTiles), 0)
  const effectiveProgress: HandProgress = { ...progress, shanten: effectiveState.shanten, waits: effectiveWaits }
  const valueBonus = handValueBonus({
    hand, jokers, selfDiscards: selfAfter, weightedPatternBonus: patternInfo.weightedBonus,
    deutsch: deutschValuation(hand, jokers, effectiveState),
  })
  const floatBonus = 0
  const danger = discarded !== undefined
    ? discardDanger(discarded, {
      opponents: input.opponents,
      visibleTiles,
      publicTiles,
      wallCount: input.wallCount,
      selfDiscards: selfAfter,
      jokers,

    })
    : 0
  const others = input.situation?.opponentScores ?? []
  const scoreDiff = input.situation && others.length
    ? input.situation.myScore - others.reduce((sum, value) => sum + value, 0) / others.length
    : 0
  const state: ValueFeatureState = {
    hand,
    jokers,
    progress: effectiveProgress,
    ready: effectiveState.ready,
    effectiveRemaining,
    specialScore: patternInfo.specialScore,
    valueScore: valueBonus + floatBonus,
    exposedMelds,
    exposedTripletMeldCount: input.exposedTripletMeldCount ?? 0,
    wallCount,
    threat: maxOpponentThreat(input.opponents, input.wallCount),
    danger,
    scoreDiff,
    selfDiscardCount: selfAfter.length,
    boJingMultiplier: boJingMultiplierFromRiver(selfAfter, jokers),
    discardedIsJoker: isJokerDiscard,
  }
  return extractValueFeatures(state)
}

/**
 * 一向听的「高质量进张」：普通 ukeire 只数摸到哪些牌能降向听，不管摸进后听口宽窄。
 * 这里对每个有效进张实际模拟「摸入 → 挑最优弃牌 → 得到最终听牌」，按后续活张数
 * 折算权重（听 6 张的进张比听 1 张嵌张更值钱），再乘该进张的剩余张数。
 * 只在向听=1 时启用，返回与 ukeire 同量纲的加权值；没有有效进张时原样返回。
 */
export function oneShantenQualityUkeire(
  hand: readonly TileType[],
  progress: HandProgress,
  visibleTiles: readonly TileType[],
  exposedMelds: number,
  jokers: TileType[],
  rulesetId: string,
  jokerSubstitutes: readonly TileType[],
  wildcard = false,
  exposedTripletMeldCount = 0,
): number {
  if (progress.shanten !== 1 || !progress.effectiveTiles.length) return progress.ukeire
  const progressOptions = {
    exposedMelds,
    wildcardTiles: [...valuationWildcards(jokers, wildcard, jokerSubstitutes)],
    waitingTiles: (tiles: TileType[], exposed: number) => aiWaitingTiles(tiles, exposed, jokers, rulesetId, jokerSubstitutes, wildcard, exposedTripletMeldCount),
    specialHands: true,
  }
  const liveCache = new Map<TileType, number>()
  const liveOf = (tile: TileType) => {
    const cached = liveCache.get(tile)
    if (cached !== undefined) return cached
    const count = remainingCount(tile, visibleTiles)
    liveCache.set(tile, count)
    return count
  }
  let weighted = 0
  for (const { tile, remaining } of progress.effectiveTiles) {
    if (remaining <= 0) continue
    const drawn = [...hand, tile]
    let bestLive = 0
    const tried = new Set<TileType>()
    for (let index = 0; index < drawn.length; index += 1) {
      const discard = drawn[index]
      if (tried.has(discard)) continue
      tried.add(discard)
      const rest = [...drawn.slice(0, index), ...drawn.slice(index + 1)]
      // 先用结构向听快速筛掉「弃后还没听」的分支，只有确实听牌才去算听口活张。
      if (handShapeShanten(rest, progressOptions) !== 0) continue
      const waits = aiWaitingTiles(rest, exposedMelds, jokers, rulesetId, jokerSubstitutes, wildcard, exposedTripletMeldCount)
      if (!waits.length) continue
      let live = 0
      for (const wait of waits) {
        // 这张进张已经摸进手里（随后弃掉别的牌），若恰好是听口要扣掉自己摸到的一张。
        live += Math.max(0, liveOf(wait) - (wait === tile ? 1 : 0))
      }
      if (live > bestLive) bestLive = live
    }
    // 后续听口越宽越值钱：空听不计、平均 5 张活口约 1.55 倍权重，封顶 1.9 倍。
    const factor = bestLive > 0 ? 0.7 + Math.min(1.2, bestLive / 8) : 0.15
    weighted += remaining * factor
  }
  return Math.round(weighted * 100) / 100
}

/** 特殊牌型潜力：十三烂/七星十三烂、七对子，取最高方向。精按自然牌算（参数保留为传入的 wildcards）。 */
function specialPatternScore(hand: TileType[], exposedMelds: number, wildcards: TileType[]) {
  if (exposedMelds > 0) return -20
  const effectiveJokers = [...wildcardSet(wildcards, [])]
  return Math.max(
    shiSanLanPotential(hand, effectiveJokers),
    sevenPairsPotential(hand, effectiveJokers),
  )
}

function discardHeuristic(hand: TileType[], discarded: TileType, jokers: TileType[], earlyRound: boolean) {
  const same = matchingCount(hand, discarded) - 1
  const suited = /^([mps])([1-9])$/.exec(discarded)
  let neighbors = 0
  let edgePenalty = 0
  if (suited) {
    const rank = Number(suited[2])
    neighbors += hand.includes(`${suited[1]}${rank - 1}` as TileType) ? 1 : 0
    neighbors += hand.includes(`${suited[1]}${rank + 1}` as TileType) ? 1 : 0
    edgePenalty = rank === 1 || rank === 9 ? 0 : 1
  }
  const honorPenalty = suited ? 0 : (earlyRound ? 12 : 3)
  const jokerPenalty = jokers.includes(discarded) ? 100 : discarded === 'white' ? 2 : 0
  return same * 4 + neighbors * 2 + edgePenalty + honorPenalty + jokerPenalty
}

/** 面对加杠：能抢必抢。 */
export function decideRobKong(_view: unknown): JiananRobKongAction {
  return 'win'
}

/**
 * 弃牌启发式：优先打出孤张/字牌；精牌默认保留，只有手牌全是精牌时才兜底打出。
 * 评分越低越先打：同牌多 +4、有相邻靠张 +2、字牌 +6。
 */
interface DiscardOptions {
  exposedMelds?: number
  visibleTiles?: TileType[]
  publicTiles?: TileType[]
  upperLastDiscard?: TileType
  earlyRound?: boolean
  wallCount?: number
  persona?: boolean
  rulesetId?: string
  selfDiscards?: readonly TileType[]
  opponents?: readonly OpponentView[]
  jokerSubstitutes?: readonly TileType[]
  exposedTripletMeldCount?: number
  /** 是否杠上开花（封顶放行估值算上 ×2）。 */
  kongBloom?: boolean
  style?: PlayStyleTuning | null
  /** 可选：桌面金钱形势（本家与其余三家的余额/积分）。 */
  situation?: TableSituation | null
  /** 可选：已定好的局内计划（decideTurn 预计算后传入，避免重复算向听）；不传则按上下文自动定。 */
  plan?: AiPlan | null
  /** 可选：手牌会话选中的路线与染手目标花色（给路线专属的轻微弃牌偏好用）。 */
  route?: HandRouteId
  focusSuit?: SuitKey | null
  /** 可选：新策略探索温度（0~1）；仅会话路径传入，不传则走旧的混合策略块。 */
  exploration?: number
  /** 可选：本局对手记忆（用于放炮危险与听口存活修正）；不传不启用。 */
  memory?: OpponentMemoryState | null
  /** 对手记忆权重 0~1。 */
  memoryWeight?: number
  /** 小型价值网络权重（>0 启用）：候选分差接近时按价值网络估计的长期收益修正排序。 */
  valueNet?: number | null
  /** 刚吃/碰进来的牌：尽量不原样打出（避免「吃一条打一条」的观感）。 */
  avoidTile?: TileType
  /** 可选：记录本次弃牌的真实评估事实（停顿节奏/气泡用），不传不记录。 */
  trace?: DiscardTrace
}

export function chooseDiscardIndex(
  hand: TileType[],
  jokers: TileType[],
  random: () => number = Math.random,
  options: DiscardOptions = {},
): number {
  const persona = options.persona === true
  const exposedMelds = options.exposedMelds ?? 0
  const rulesetId = options.rulesetId ?? JIANAN_RULESET.id
  const jokerSubstitutes = options.jokerSubstitutes ?? ['white']
  // 局内计划：调用方传入则直接用；直接调用本函数（测试/兜底）时按对局上下文补算。
  const plan = options.plan !== undefined
    ? options.plan
    : persona && hasTableContext({ opponents: options.opponents, style: options.style, situation: options.situation })
      ? (() => {
        const ready = options.exposedMelds != null ? hasReadyDiscard(hand, exposedMelds, jokers) : false
        return tablePlanFor({
          hand,
          jokers,
          rulesetId,
          exposedMelds,
          opponents: options.opponents,
          selfDiscards: options.selfDiscards,
          wallCount: options.wallCount,
          style: options.style,
          situation: options.situation,
          ready,
          shanten: ready ? 0 : bestDiscardShanten(hand, exposedMelds, jokers, rulesetId, jokerSubstitutes, options.selfDiscards, options.kongBloom),
        })
      })()
      : null
  const extras: DiscardExtras = {
    persona,
    rulesetId: options.rulesetId,
    selfDiscards: options.selfDiscards,
    opponents: options.opponents,
    publicTiles: options.publicTiles,
    visibleTiles: options.visibleTiles,
    wallCount: options.wallCount,
    jokerSubstitutes: options.jokerSubstitutes,
    exposedTripletMeldCount: options.exposedTripletMeldCount,
    kongBloom: options.kongBloom,
    style: applyPlanToStyle(options.style, plan),
    route: options.route,
    focusSuit: options.focusSuit,
    memory: options.memory,
    memoryWeight: options.memoryWeight,
  }
  // 拟人积极模式把精牌也放进候选：手牌有精当万能牌不能胡，打完精仍保持听牌/一向听就主动弃精转德国或吃博精倍率。
  const rawCandidates = persona
    ? hand.map((tile, index) => ({ index, tile }))
    : jiananDiscardCandidates(hand, jokers)
  // 刚吃/碰完：不把刚拿进来的那种牌原样打回（例如手上有重复的一张），除非手牌只剩该牌。
  const preferred = options.avoidTile
    ? rawCandidates.filter(({ tile }) => tile !== options.avoidTile)
    : rawCandidates
  const candidates = preferred.length ? preferred : rawCandidates
  const preliminary = candidates.map(({ tile, index }) => {
    const score = discardShapeScore(hand, tile) + random()
    const quality = options.exposedMelds == null
      ? null
      : discardQuality(
        hand.filter((_, candidateIndex) => candidateIndex !== index),
        tile,
        options.exposedMelds,
        jokers,
        options.visibleTiles ?? hand,
        options.earlyRound ?? false,
        options.publicTiles ?? [],
        options.upperLastDiscard,
        options.wallCount,
        false,
        extras,
      )
    return { index, score, quality }
  })
  preliminary.sort((a, b) => {
    if (a.quality && b.quality) return compareQuality(b.quality, a.quality, true) || a.score - b.score
    return a.score - b.score
  })
  if (!persona && options.wallCount != null && options.wallCount > 60) return preliminary[0]?.index ?? 0
  const shortlist = preliminary.slice(0, persona ? 5 : 3).map((item) => {
    const tile = hand[item.index]
    return {
      ...item,
      quality: options.exposedMelds == null ? null : discardQuality(
        hand.filter((_, candidateIndex) => candidateIndex !== item.index),
        tile,
        options.exposedMelds,
        jokers,
        options.visibleTiles ?? hand,
        options.earlyRound ?? false,
        options.publicTiles ?? [],
        options.upperLastDiscard,
        options.wallCount,
        true,
        extras,
      ),
    }
  })
  shortlist.sort((a, b) => {
    if (a.quality && b.quality) return compareQuality(b.quality, a.quality, true) || a.score - b.score
    return a.score - b.score
  })
  // 精确牌效只在「前两名都是一向听且分差很接近」时补算：按有效进张后续听口活张给进张加权，
  // 避免每个候选都跑一遍「摸入→再择优弃牌」的嵌套枚举（那会让普通回合慢 2–3 倍）。
  const tightTop = shortlist[0]?.quality && shortlist[1]?.quality
    ? shortlist[0].quality.progress.shanten === 1
      && shortlist[1].quality.progress.shanten === 1
      && !shortlist[0].quality.ready && !shortlist[1].quality.ready
      && Math.abs(shortlist[0].quality.netScore - shortlist[1].quality.netScore) <= 20
    : false
  if (persona && tightTop && options.exposedMelds != null) {
    let touched = false
    for (const item of shortlist.slice(0, 2)) {
      const quality = item.quality
      if (!quality || quality.ready || quality.progress.shanten !== 1 || !quality.progress.effectiveTiles.length) continue
      const afterDiscard = hand.filter((_, candidateIndex) => candidateIndex !== item.index)
      const isJokerCandidate = jokers.includes(hand[item.index])
      const selfAfterCandidate = isJokerCandidate
        ? [...(options.selfDiscards ?? []), hand[item.index]]
        : (options.selfDiscards ?? [])
      const refined = oneShantenQualityUkeire(
        afterDiscard, quality.progress, options.visibleTiles ?? hand, exposedMelds, jokers, rulesetId, jokerSubstitutes,
        wildcardMode(rulesetId, jokers, selfAfterCandidate, options.kongBloom ?? false),
        options.exposedTripletMeldCount ?? 0,
      )
      const before = Math.min(quality.progress.ukeire, 64)
      const after = Math.min(refined, 64)
      const delta = (after - before) * 1.2 * (extras.style?.efficiencyScale ?? 1)
      if (delta !== 0) {
        item.quality = { ...quality, netScore: quality.netScore + delta, structureScore: quality.structureScore + delta }
        touched = true
      }
    }
    if (touched) {
      shortlist.sort((a, b) => {
        if (a.quality && b.quality) return compareQuality(b.quality, a.quality, true) || a.score - b.score
        return a.score - b.score
      })
    }
  }
  // 小型价值网络：候选分接近时，用离线训练的小网络估计「弃这张后的长期净收益」，
  // 把相对首选候选的价值差加到候选分上（只评估前 4 名，代价是一次小矩阵乘 + 特征重算）。
  if (persona && options.valueNet != null && options.valueNet > 0 && shortlist.length > 1 && options.exposedMelds != null) {
    const weight = options.valueNet
    let reference: number | null = null
    let touched = false
    for (const item of shortlist.slice(0, 4)) {
      if (!item.quality) continue
      const afterDiscard = hand.filter((_, candidateIndex) => candidateIndex !== item.index)
      const discarded = hand[item.index]
      const quality = item.quality
      // 复用候选质量里已经算好的向听/进张/牌值/危险，避免再跑一遍重枚举（与训练采样口径一致）。
      const isJokerDiscard = jokers.includes(discarded)
      const selfAfter = isJokerDiscard ? [...(options.selfDiscards ?? []), discarded] : [...(options.selfDiscards ?? [])]
      const otherScores = options.situation?.opponentScores ?? []
      const scoreDiff = options.situation && otherScores.length
        ? options.situation.myScore - otherScores.reduce((sum, value) => sum + value, 0) / otherScores.length
        : 0
      const features = extractValueFeatures({
        hand: afterDiscard,
        jokers,
        progress: quality.progress,
        ready: quality.ready,
        effectiveRemaining: quality.effectiveRemaining,
        specialScore: quality.specialScore,
        valueScore: quality.valueScore,
        exposedMelds: options.exposedMelds,
        exposedTripletMeldCount: options.exposedTripletMeldCount ?? 0,
        wallCount: options.wallCount ?? 99,
        threat: maxOpponentThreat(options.opponents, options.wallCount),
        danger: quality.danger,
        scoreDiff,
        selfDiscardCount: selfAfter.length,
        boJingMultiplier: boJingMultiplierFromRiver(selfAfter, jokers),
        discardedIsJoker: isJokerDiscard,
      })
      const value = valueNetScore(features)
      if (reference === null) reference = value
      const delta = (value - reference) * weight
      if (delta !== 0) {
        item.quality = {
          ...item.quality,
          netScore: item.quality.netScore + delta,
          structureScore: item.quality.structureScore + delta,
        }
        touched = true
      }
    }
    if (touched) {
      shortlist.sort((a, b) => {
        if (a.quality && b.quality) return compareQuality(b.quality, a.quality, true) || a.score - b.score
        return a.score - b.score
      })
    }
  }
  const best = shortlist[0]
  const bestQuality = best?.quality
  const secondQuality = shortlist[1]?.quality
  const topGap = bestQuality && secondQuality
    ? Math.max(0, bestQuality.netScore - secondQuality.netScore)
    : 32
  const record = (item: (typeof shortlist)[number] | undefined, changedBy: DiscardTrace['changedBy']) => {
    const trace = options.trace
    if (!trace) return
    trace.plan = plan?.id ?? null
    trace.ready = item?.quality?.ready ?? false
    trace.shanten = item?.quality?.progress.shanten ?? 2
    trace.waitKinds = item?.quality?.waits.length ?? 0
    trace.danger = item?.quality?.danger ?? 0
    trace.candidates = candidates.length
    trace.topGap = topGap
    trace.changedBy = changedBy
  }
  if (persona && plan && bestQuality) {
    // 防守计划：在同向听/同听牌状态、且总分只差一小截的候选里，改挑放炮危险最低的那张。
    // 这是「先定这一局怎么打」落到动作上的关键：不是每张牌孤立算分，而是宁可少进一点张也先保安全。
    if (plan.id === 'guard') {
      const safePool = shortlist.filter((item) => {
        if (!item.quality) return false
        if (item.quality.ready !== bestQuality.ready) return false
        if (!item.quality.ready && item.quality.progress.shanten !== bestQuality.progress.shanten) return false
        return item.quality.netScore >= bestQuality.netScore - 18
      })
      if (safePool.length > 1) {
        const safest = [...safePool].sort((a, b) => (
          a.quality!.danger - b.quality!.danger
          || b.quality!.netScore - a.quality!.netScore
          || a.index - b.index
        ))[0]
        if (safest) {
          record(safest, safest.index === best?.index ? null : 'guard')
          return safest.index
        }
      }
    }
    // 做大牌计划：在分数接近（≤10 分）的同类候选里，改挑牌值/番型/博精更高的那张。
    if (plan.id === 'big') {
      const valuePool = shortlist.filter((item) => {
        if (!item.quality) return false
        if (item.quality.ready !== bestQuality.ready) return false
        if (!item.quality.ready && item.quality.progress.shanten !== bestQuality.progress.shanten) return false
        return item.quality.netScore >= bestQuality.netScore - 10
      })
      if (valuePool.length > 1) {
        const richest = [...valuePool].sort((a, b) => (
          b.quality!.valueScore - a.quality!.valueScore
          || b.quality!.netScore - a.quality!.netScore
          || a.index - b.index
        ))[0]
        if (richest) {
          record(richest, richest.index === best?.index ? null : 'big')
          return richest.index
        }
      }
    }
  }
  // 新策略：统一软选择（会话路径传入 exploration 时启用，替代旧固定概率 mix）。
  // 只在同向听/同听牌、分差窗口内的候选里按 softmax 抽取；random()=0 时选回最优，确定性调用不变。
  const explore = options.exploration ?? 0
  if (persona && plan && bestQuality && explore > 0 && shortlist.length > 1) {
    const traits = traitsFromTuning(options.style)
    const others = options.situation?.opponentScores ?? []
    const avg = others.length ? others.reduce((sum, value) => sum + value, 0) / others.length : 0
    const mood = others.length
      ? Math.max(-1, Math.min(1, ((options.situation?.myScore ?? 0) - avg) / 260))
      : 0
    const temp = effectiveExploration(explore, traits.variation, mood)
    const pool = shortlist
      .filter((item) => item.quality
        && item.quality.ready === bestQuality.ready
        && (item.quality.ready || item.quality.progress.shanten === bestQuality.progress.shanten))
      .map((item) => ({ index: item.index, netScore: item.quality!.netScore, item }))
    const picked = softmaxPickCandidate(pool, temp, random)
    const chosen = picked?.item
    if (chosen && chosen.index !== best.index) {
      record(chosen, 'mix')
      return chosen.index
    }
  }
  // 混合策略（性格）：分差落在计划窗口内、且向听/听牌状态相同的第二/第三候选，按性格概率换牌。
  // 用「随机数落在尾部才触发」的写法：注入 () => 0 的确定性调用/测试永远不触发，保持原结果。
  if (persona && plan && bestQuality && options.exploration == null && plan.mixChance > 0 && shortlist.length > 1) {
    const roll = random()
    if (roll > 1 - plan.mixChance) {
      const pool = shortlist.slice(1).filter((item) => {
        if (!item.quality) return false
        if (item.quality.ready !== bestQuality.ready) return false
        if (!item.quality.ready && item.quality.progress.shanten !== bestQuality.progress.shanten) return false
        return bestQuality.netScore - item.quality.netScore <= plan.mixWindow
      })
      if (pool.length) {
        const pick = Math.min(pool.length - 1, Math.floor(random() * Math.min(pool.length, 3)))
        const mixed = pool[Math.max(0, pick)] ?? best
        if (mixed) {
          record(mixed, mixed.index === best?.index ? null : 'mix')
          return mixed.index
        }
        return best!.index ?? 0
      }
    }
  }
  // 难度失误率：低档位/低赛区偶尔在「状态相同、分差不大」的候选中改选次优，像人看漏一手；
  // 高档位/高赛区几乎不失误。注入 () => 0 的确定性调用永远选最优（回退/测试口径不变）。
  const mistakeChance = extras.style?.mistakeChance ?? 0
  if (persona && bestQuality && mistakeChance > 0 && shortlist.length > 1) {
    const roll = random()
    if (roll > 1 - mistakeChance) {
      const pool = shortlist.slice(1).filter((item) => {
        if (!item.quality) return false
        if (item.quality.ready !== bestQuality.ready) return false
        if (!item.quality.ready && item.quality.progress.shanten !== bestQuality.progress.shanten) return false
        return bestQuality.netScore - item.quality.netScore <= MISTAKE_CHOICE_WINDOW
      })
      if (pool.length) {
        const pick = Math.min(pool.length - 1, Math.floor(random() * Math.min(pool.length, 2)))
        const slipped = pool[Math.max(0, pick)] ?? best
        if (slipped) {
          record(slipped, 'mistake')
          return slipped.index
        }
      }
    }
  }
  record(best, null)
  return best?.index ?? 0
}

