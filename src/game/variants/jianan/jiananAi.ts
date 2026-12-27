// 「吉安推精」AI 决策层（纯函数）：看手牌/局面 → 给出动作命令，不改任何状态。
// 决策与执行分离，可独立单元测试。
//
// 模式说明：
// - 经典本地玩法（推精）走「拟人积极」评估：向听/进张 + 形状价值 +
//   牌值（德国/博精/番型倍数）+ 主动弃精转德国 + 对手威胁与放炮危险（见 aiRead.ts）。
import type { Meld, TileType } from '../../core/contracts/types'
import { removeMatches } from '../../core/rules/actions'
import { canPeng, computeBoJing, evaluateBasePattern, matchingCount, tuijingPatternOptions, waitingTiles, type ChiMeld, JIANAN_RULESET } from './jiananRules'
import { winCapAmount } from '../../core/local/tableMoney'
import type { RuleSet } from '../../core/rules/ruleset'
import { hasReadyDiscard, projectKongBloom } from './kongProjection'
import { compareHandProgress, evaluateHandProgress, handShanten, type HandProgress } from '../../shared/ai/handProgress'
import { canTuiJingSelfDrawWin, isTuiJingDeutsch } from './tuijingRules'
import type { PlayStyleTuning } from '../../shared/ai/playStyle'
import {
  dangerWeight,
  discardDanger,
  handValueBonus,
  jokerFloatBonus,
  patternPotentialInfo,
  progressValue,
  shapeValue,
  sevenPairsPotential,
  shiSanLanPotential,
  type OpponentView,
  type ReadContext,
} from './aiRead'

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

function aiWaitingTiles(
  hand: TileType[],
  exposedMelds: number,
  jokers: TileType[],
  rulesetId: string = JIANAN_RULESET.id,
  jokerSubstitutes: readonly TileType[] = ['white'],
) {
  const key = `${rulesetId}|${exposedMelds}|${[...jokers].sort().join(',')}|${[...jokerSubstitutes].sort().join(',')}|${[...hand].sort().join(',')}`
  const cached = waitingCache.get(key)
  if (cached) return cached
  const waits = waitingTiles(hand, exposedMelds, jokers, [...jokerSubstitutes])
  if (waitingCache.size >= 20_000) waitingCache.delete(waitingCache.keys().next().value!)
  waitingCache.set(key, waits)
  return waits
}

export type JiananTurnDecision =
  | { kind: 'win' }
  | { kind: 'added-kong'; meldIndex: number }
  | { kind: 'concealed-kong'; tile: TileType }
  | { kind: 'discard'; handIndex: number }

export type JiananClaimAction =
  | { kind: 'gang' }
  | { kind: 'peng'; discardIndex?: number }
  | { kind: 'chi'; meld: ChiMeld }
  | { kind: 'pass' }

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
}

/** 是否启用「拟人积极」评估：吉安推精。 */
function personaMode(view: { ruleset?: RuleSet }): boolean {
  const id = (view.ruleset ?? JIANAN_RULESET).id
  return id === 'jianan-legacy'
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
  let bestWaits = 0
  for (let index = 0; index < view.hand.length; index += 1) {
    const tile = view.hand[index]
    if (view.jokers.includes(tile)) continue
    const rest = view.hand.filter((_, candidateIndex) => candidateIndex !== index)
    const waits = aiWaitingTiles(rest, view.exposedMelds, view.jokers, rulesetId, jokerSubstitutes).length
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
  const guaranteedConcealedKong = (view.ruleset ?? JIANAN_RULESET).win
    .concealedKongs(view.hand, { jokers: view.jokers })
    .find((tile) => projectKongBloom({
      kind: 'concealed-kong', hand: view.hand, exposedMelds: view.exposedMelds,
      jokers: view.jokers, tile, visibleTiles: view.visibleTiles,
    }).guaranteedKongBloom)
  if (guaranteedConcealedKong) return { kind: 'concealed-kong', tile: guaranteedConcealedKong }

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
    if (eligibleWin) return { kind: 'win' }
    // 推精：手牌有精当万能牌用（非精还原）时不能胡；先把一张精打出去，几张精里优先打「打完后听口最多」的那张。
    const jokerIndexes = view.hand
      .map((tile, index) => (view.jokers.includes(tile) ? index : -1))
      .filter((index) => index >= 0)
    if (jokerIndexes.length) {
      let bestIndex = jokerIndexes[0]
      let bestWaits = -1
      for (const index of jokerIndexes) {
        const rest = view.hand.filter((_, candidate) => candidate !== index)
        const waits = ruleset.win.waitingTiles(rest, view.exposedMelds, {
          jokers: view.jokers,
          jokerSubstitutes,
          exposedTripletMeldCount,
        }).length
        if (waits > bestWaits) { bestWaits = waits; bestIndex = index }
      }
      return { kind: 'discard', handIndex: bestIndex }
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
    : shouldTakeAddedKong(view))) return { kind: 'added-kong', meldIndex }

  const kong = ruleset.win.concealedKongs(view.hand, { jokers: view.jokers })[0]
  if (kong && (persona
    ? shouldTakeConcealedKongPersona(view, kong, personaReady, rulesetId, jokerSubstitutes)
    : shouldTakeConcealedKong(view, kong))) return { kind: 'concealed-kong', tile: kong }

  return {
    kind: 'discard',
    handIndex: chooseDiscardIndex(view.hand, view.jokers, random, {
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
      // 刚吃/碰完的回合：不把刚拿进来的那种牌原样打回去（例如手上有重复的一张），避免「吃一条打一条」。
      avoidTile: view.skipDraw ? view.melds[view.melds.length - 1]?.tile : undefined,
    }),
  }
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
  const afterWaits = aiWaitingTiles(afterKong, view.exposedMelds, view.jokers, rulesetId, jokerSubstitutes).length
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
  const special = patternPotentialInfo(view.hand, view.exposedMelds, view.jokers).specialScore
  if (special >= 12) return false
  const afterKong = view.hand.filter((item) => item !== tile)
  const afterWaits = aiWaitingTiles(afterKong, view.exposedMelds + 1, view.jokers, rulesetId, jokerSubstitutes).length
  return kongKeepsShape(readyInfo.bestWaits, afterWaits)
}

/** 暗杠：移除 4 张后结构大变；旧口径已听牌时放弃，未听牌则杠。 */
function shouldTakeConcealedKong(view: JiananTurnView, _tile: TileType): boolean {
  return !isTenpai(view.hand, view.exposedMelds, view.jokers)
}

/** 做七对/十三烂等门清牌型时，不把三张的刻子明杠出去。 */
function personaDeclineDiscardGang(view: JiananClaimView, rulesetId: string): boolean {
  if (view.exposedMelds > 0) return false
  return patternPotentialInfo(view.hand, view.exposedMelds, view.jokers).specialScore >= 12
}

/** 面对弃牌：能杠必杠（特殊牌型除外）→ 碰/吃的综合分优于过才做（听牌硬优先、一向听提升也积极开副露）→ 过。 */
export function decideClaim(view: JiananClaimView): JiananClaimAction {
  const ruleset = view.ruleset ?? JIANAN_RULESET
  const rulesetId = ruleset.id
  const persona = personaMode(view)
  const jokerSubstitutes = view.jokerSubstitutes ?? ['white']
  const exposedTripletMeldCount = exposedTripletCount(view.melds)

  if (view.canGang) {
    if (persona) {
      if (!personaDeclineDiscardGang(view, rulesetId)) return { kind: 'gang' }
    } else {
      return { kind: 'gang' }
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
  return best?.action ?? { kind: 'pass' }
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
  waits: TileType[]
  effectiveRemaining: number
  specialScore: number
  heuristic: number
  safetyScore: number
  /** 实际弃牌排序用总分（拟人模式含弃牌安全度/危险度）。 */
  netScore: number
  /** 不含「弃牌安全度 / 危险度」的结构分：用于吃碰前后同口径比较，避免为了打出安全张而硬吃硬碰。 */
  structureScore: number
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
}

function jiananProgress(
  hand: TileType[],
  exposedMelds: number,
  jokers: TileType[],
  visibleTiles: TileType[] = hand,
  rulesetId: string = JIANAN_RULESET.id,
  jokerSubstitutes: readonly TileType[] = ['white'],
) {
  return evaluateHandProgress(hand, {
    exposedMelds,
    wildcardTiles: [...wildcardSet(jokers, jokerSubstitutes)],
    visibleTiles,
    waitingTiles: (tiles, exposed) => aiWaitingTiles(tiles, exposed, jokers, rulesetId, jokerSubstitutes),
    specialHands: true,
  })
}

/**
 * 推精：手牌有精当万能牌用（非精还原/德国）时，即使牌形已停也不能胡（见 canTuiJingSelfDrawWin），
 * 不能把它当“已听牌”推胡——若所有听口都必须靠精当万能牌才能成胡，就按未听降为一向听，引导 AI 打掉精或转精还原。
 */
function effectiveReadyState(
  rulesetId: string,
  jokers: TileType[],
  hand: readonly TileType[],
  exposedMeldCount: number,
  rawWaits: readonly TileType[],
  rawShanten: number,
  options: { selfDiscards?: readonly TileType[]; exposedTripletMeldCount?: number; kongBloom?: boolean } = {},
): { ready: boolean; shanten: number; capReady: boolean } {
  if (!rawWaits.length) return { ready: false, shanten: rawShanten, capReady: false }
  if (rulesetId === 'jianan-legacy') {
    const exposedTripletMeldCount = options.exposedTripletMeldCount ?? 0
    const hasJoker = hand.some((tile) => jokers.includes(tile))
    if (hasJoker && !rawWaits.some((tile) => (
      isTuiJingDeutsch([...hand, tile], jokers, exposedMeldCount, exposedTripletMeldCount)
    ))) {
      // 新规则：带精自摸若按带精结算已能触发封顶放行，则等这张精/万能听口也算真正听牌，
      // 不应再把「带精听牌」一律降为向听或主动拆精。
      if (rawWaits.some((tile) => jokerWaitBreaksCap(
        hand, tile, exposedMeldCount, jokers, options.selfDiscards ?? [], exposedTripletMeldCount,
        options.kongBloom ?? false,
      ))) return { ready: true, shanten: 0, capReady: true }
      return { ready: false, shanten: Math.max(1, rawShanten), capReady: false }
    }
  }
  return { ready: true, shanten: 0, capReady: false }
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
  const progress = jiananProgress(hand, exposedMelds, jokers, visibleTiles, rulesetId, jokerSubstitutes)
  const rawWaits = progress.waits
  const effectiveRemaining = rawWaits.reduce((total, tile) => total + remainingCount(tile, visibleTiles), 0)
  const effectiveState = persona
    ? effectiveReadyState(rulesetId, jokers, hand, exposedMelds, rawWaits, progress.shanten, {
      selfDiscards: extras.selfDiscards,
      exposedTripletMeldCount: extras.exposedTripletMeldCount,
      kongBloom: extras.kongBloom,
    })
    : { ready: rawWaits.length > 0, shanten: progress.shanten, capReady: false }
  const ready = effectiveState.ready
  const effectiveProgress: HandProgress = { ...progress, shanten: effectiveState.shanten, waits: rawWaits }
  const patternInfo = persona ? patternPotentialInfo(hand, exposedMelds, jokers) : null
  const specialScore = patternInfo ? patternInfo.specialScore : specialPatternScore(hand, exposedMelds, jokers)
  const lateGame = (wallCount ?? 99) <= 8
  const attackScore = handQualityAttackScore(ready ? rawWaits : [], ready ? effectiveRemaining : 0, specialScore, lateGame)
  let netScore = attackScore
  if (persona) {
    const valueBonus = handValueBonus({
      hand, jokers, selfDiscards: extras.selfDiscards, weightedPatternBonus: patternInfo!.weightedBonus,
    })
    const efficiency = ready ? 0 : progressValue(effectiveProgress) + shapeValue(hand, jokers) * 0.35
    netScore += valueBonus * (extras.style?.valueScale ?? 1) + efficiency * (extras.style?.efficiencyScale ?? 1)
  }
  return {
    ready,
    waits: rawWaits,
    effectiveRemaining,
    specialScore,
    heuristic: 0,
    safetyScore: 0,
    netScore,
    structureScore: netScore,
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

function compareQuality(a: DiscardQuality, b: DiscardQuality): number {
  if (a.ready !== b.ready) return a.ready ? 1 : -1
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
  const waits = aiWaitingTiles(afterDiscard, exposedMelds, jokers, rulesetId, jokerSubstitutes)
  const effectiveRemaining = waits.reduce((total, tile) => total + remainingCount(tile, visibleTiles), 0)
  let progress: HandProgress
  if (includeProgress) {
    progress = jiananProgress(afterDiscard, exposedMelds, jokers, visibleTiles, rulesetId, jokerSubstitutes)
  } else if (persona) {
    // 初筛阶段只算向听（DFS 一次，不做 34 面枚举），避免每个候选都跑完整进张枚举。
    const shanten = waits.length ? 0 : Math.max(1, handShanten(afterDiscard, {
      exposedMelds,
      wildcardTiles: [...wildcardSet(jokers, jokerSubstitutes)],
      waitingTiles: (tiles, exposed) => aiWaitingTiles(tiles, exposed, jokers, rulesetId, jokerSubstitutes),
      specialHands: true,
    }))
    progress = { shanten, waits, effectiveTiles: [], ukeire: effectiveRemaining, effectiveRemaining }
  } else {
    progress = { shanten: waits.length ? 0 : 8, waits, effectiveTiles: [], ukeire: effectiveRemaining, effectiveRemaining }
  }
  const patternInfo = persona ? patternPotentialInfo(afterDiscard, exposedMelds, jokers) : null
  const specialScore = patternInfo ? patternInfo.specialScore : specialPatternScore(afterDiscard, exposedMelds, jokers)
  const safetyScore = publicSafetyScore(discarded, publicTiles, upperLastDiscard)
  const lateGame = (wallCount ?? 99) <= 8
  const isJokerDiscard = jokers.includes(discarded)
  const selfAfter = isJokerDiscard ? [...(extras.selfDiscards ?? []), discarded] : (extras.selfDiscards ?? [])
  const effectiveState = persona
    ? effectiveReadyState(rulesetId, jokers, afterDiscard, exposedMelds, waits, progress.shanten, {
      selfDiscards: selfAfter,
      exposedTripletMeldCount: extras.exposedTripletMeldCount,
      kongBloom: extras.kongBloom,
    })
    : { ready: waits.length > 0, shanten: progress.shanten, capReady: false }
  const ready = effectiveState.ready
  const effectiveShanten = effectiveState.shanten
  const effectiveProgress: HandProgress = { ...progress, shanten: effectiveShanten, waits }
  const attackScore = handQualityAttackScore(ready ? waits : [], ready ? effectiveRemaining : 0, specialScore, lateGame)
  const safetyBonus = safetyScore * (lateGame && ready ? 4 : 2)
  let netScore = attackScore + safetyBonus
  let dangerPenalty = 0
  if (persona) {
    const valueBonus = handValueBonus({
      hand: afterDiscard, jokers, selfDiscards: selfAfter, weightedPatternBonus: patternInfo!.weightedBonus,
    })
    const readContext: ReadContext = {
      opponents: extras.opponents,
      visibleTiles,
      publicTiles,
      wallCount,
      selfDiscards: selfAfter,
    }
    const danger = discardDanger(discarded, readContext)
    // 带精听牌已能靠封顶放行时，手里的精是合法万能牌而非累赘，不再奖励继续弃精刷倍数；
    // 只有为转成德国（或无精听牌）而弃精时才给「主动弃精」加成。
    const floatBonus = isJokerDiscard && !effectiveState.capReady
      ? jokerFloatBonus({
        handAfter: afterDiscard, jokers, selfDiscardsAfter: selfAfter,
        postShanten: effectiveShanten, postReady: ready,
      })
      : 0
    const efficiency = ready ? 0 : progressValue(effectiveProgress) + shapeValue(afterDiscard, jokers) * 0.35
    const style = extras.style
    dangerPenalty = danger * dangerWeight(ready, effectiveShanten, wallCount) * (style?.dangerScale ?? 1)
    netScore += valueBonus * (style?.valueScale ?? 1)
      + floatBonus * (style?.floatScale ?? 1)
      + efficiency * (style?.efficiencyScale ?? 1)
      - dangerPenalty
  }
  return {
    ready,
    waits,
    effectiveRemaining,
    specialScore,
    heuristic: discardHeuristic(afterDiscard, discarded, jokers, earlyRound),
    safetyScore,
    netScore,
    structureScore: netScore - safetyBonus + dangerPenalty,
    progress: effectiveProgress,
  }
}

function handQualityAttackScore(waits: TileType[], effectiveRemaining: number, specialScore: number, lateGame = false) {
  // 残局未听牌时更看重听口（冲牌）：攻击分整体上调。
  const readyBonus = waits.length > 0 ? 80 : 0
  const lateBonus = lateGame && waits.length > 0 ? 20 : 0
  return readyBonus + lateBonus + waits.length * 10 + effectiveRemaining * 2 + specialScore * 3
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

function remainingCount(tile: TileType, visibleTiles: TileType[]) {
  return Math.max(0, 4 - matchingCount(visibleTiles, tile))
}

/** 特殊牌型潜力：十三烂/七星十三烂、七对子，取最高方向。 */
function specialPatternScore(hand: TileType[], exposedMelds: number, jokers: TileType[]) {
  if (exposedMelds > 0) return -20
  const effectiveJokers = [...wildcardSet(jokers)]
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
  /** 刚吃/碰进来的牌：尽量不原样打出（避免「吃一条打一条」的观感）。 */
  avoidTile?: TileType
}

export function chooseDiscardIndex(
  hand: TileType[],
  jokers: TileType[],
  random: () => number = Math.random,
  options: DiscardOptions = {},
): number {
  const persona = options.persona === true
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
    style: options.style,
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
    if (a.quality && b.quality) return compareQuality(b.quality, a.quality) || a.score - b.score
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
    if (a.quality && b.quality) return compareQuality(b.quality, a.quality) || a.score - b.score
    return a.score - b.score
  })
  return shortlist[0]?.index ?? 0
}

