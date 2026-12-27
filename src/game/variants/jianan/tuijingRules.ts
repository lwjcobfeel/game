// 吉安「推精」规则：翻出的牌是指示牌不算精，往后推一张为正精、再推一张为副精。
// 精分每局必算（正精 2 分、副精 1 分，三家各付），含冲关、霸王精；德国无精胡分 ×2，牌型倍数算完后 +5 底注，最后整体乘博精倍数。
// 杠精：手中凑齐 4 张同一种精（无需真杠）按杠分计，正精每家 40、副精每家 20。
// 只做「看牌面 → 统计/结算」的纯函数，不触碰游戏状态。
import type { GamePlayer, TileType } from '../../core/contracts/types'
import type { RuleSet } from '../../core/rules/ruleset'
import { convertDeltasToYuan, DEFAULT_BASE_AMOUNT, winCapAmount } from '../../core/local/tableMoney'
import { computeBoJing, evaluateBasePattern, JIANAN_RULESET, tuijingPatternOptions } from './jiananRules'

/** 精分冲关门槛：精分（正精2分 + 副精1分）达到 5 分即冲关。 */
export const CHONG_GUAN_SCORE = 5
/** 杠精：4 张同种精算杠，正精每家付 40、副精每家付 20（主流规则）。 */
export const GANG_JING_MAIN_POINTS = 40
export const GANG_JING_VICE_POINTS = 20

/** 单家精牌持有明细。 */
export interface JingHolding {
  /** 正精张数（每张 2 分）。 */
  mainCount: number
  /** 副精张数（每张 1 分）。 */
  viceCount: number
  /** 精牌总张数。 */
  jingCount: number
  /** 精分 = 正精×2 + 副精×1。 */
  jingScore: number
  /** 全场只有自己一家持有精牌（其余三家一张精都没有，不分正副）→ 霸王精，精分 ×2。 */
  soleHolder: boolean
  /** 精分达到 5 分 → 冲关。 */
  chongGuan: boolean
  /** 杠精每家应付额：正精 4 张 40 分 / 副精 4 张 20 分（可同时成立并累加）。 */
  gangJingPerPayer: number
  /** 杠精明细标签（如「正精4张」），无杠精为空数组。 */
  gangJingLabels: string[]
}

/** 统计一组牌面里的正精/副精张数。jokers[0]=正精、jokers[1]=副精。 */
export function countJing(tiles: readonly TileType[], jokers: readonly TileType[]) {
  const main = jokers[0]
  const vice = jokers[1]
  let mainCount = 0
  let viceCount = 0
  for (const tile of tiles) {
    if (main && tile === main) mainCount += 1
    else if (vice && tile === vice) viceCount += 1
  }
  return { mainCount, viceCount }
}

function gangJingOf(held: readonly TileType[], jokers: readonly TileType[]) {
  const { mainCount, viceCount } = countJing(held, jokers)
  const labels: string[] = []
  let points = 0
  if (mainCount >= 4) { points += GANG_JING_MAIN_POINTS; labels.push('正精4张') }
  if (viceCount >= 4) { points += GANG_JING_VICE_POINTS; labels.push('副精4张') }
  return { points, labels }
}

/**
 * 四家精牌持有明细。
 * hands[i] 是计入精分的全部牌：手牌 + 副露 + 胡牌张 + 自己牌河里留着的弃牌（打出去被吃碰杠拿走的已不在牌河）。
 * heldHands[i] 是实际握在手里的牌（手牌 + 副露，不含弃牌），用于「杠精」判定。
 */
export function computeJingHoldings(
  hands: readonly (readonly TileType[])[],
  jokers: readonly TileType[],
  heldHands: readonly (readonly TileType[])[] = hands,
): JingHolding[] {
  const counted = hands.map((tiles) => countJing(tiles, jokers))
  // 霸王精：全场只有一家持有精牌（正精、副精合并看，其余三家一张精都没有）。
  const jingHolders = counted.filter((item) => item.mainCount + item.viceCount > 0).length
  return counted.map((item, index) => {
    const jingCount = item.mainCount + item.viceCount
    const jingScore = item.mainCount * 2 + item.viceCount
    const gang = gangJingOf(heldHands[index] ?? [], jokers)
    return {
      ...item,
      jingCount,
      jingScore,
      soleHolder: jingCount > 0 && jingHolders === 1,
      chongGuan: jingScore >= CHONG_GUAN_SCORE,
      gangJingPerPayer: gang.points,
      gangJingLabels: gang.labels,
    }
  })
}

/**
 * 冲关/普通档的每家应付精分（尚未乘霸王精）。
 * - 普通：精分（正精 2 分、副精 1 分）。
 * - 冲关（精分 ≥5）：每家应付 = 精分 × (精分 − 3)。5 分→10、6 分→18、7 分→28。
 */
export function jingBasePayment(holding: JingHolding): number {
  if (holding.jingScore <= 0) return 0
  return holding.chongGuan
    ? holding.jingScore * (holding.jingScore - 3)
    : holding.jingScore
}

/** 单家精分每家应付额（含冲关与霸王精 ×2）。 */
export function jingPaymentPerPayer(holding: JingHolding): number {
  const base = jingBasePayment(holding)
  return holding.soleHolder ? base * 2 : base
}

/**
 * 精分结算：返回每家的净分变化（可为负）。
 * - 普通：单家应付 = 精分（正2副1），三家各付一份。
 * - 冲关：精分 ≥5 时，单家应付 = 精分 × (精分−3)；例 5 分每家 10、共 30。
 * - 霸王精：全场只有自己一家有精（其余三家正副精都没有），精分再 ×2。
 * - 杠精：4 张同种精按杠分另计（正精每家 40、副精每家 20），不参与冲关与霸王倍率。
 * 双向结算：每家向另外三家各付自己的单家应付额，同时收其他三家的应付额。
 */
export function computeJingDeltas(holdings: readonly JingHolding[]): number[] {
  const payable = holdings.map((holding) => (
    holding.jingCount === 0 && holding.gangJingPerPayer === 0
      ? 0
      : jingPaymentPerPayer(holding) + holding.gangJingPerPayer
  ))
  return holdings.map((_, index) => {
    // 单家应付额 = 其他三家各付给「我」的一份 → 我应收 = 应付额 ×3；我应付 = 其他三家的应付额之和。
    const income = payable[index] * (holdings.length - 1)
    const outflow = payable.reduce((sum, amount, other) => sum + (other === index ? 0 : amount), 0)
    return income - outflow
  })
}

/** 精分结算明细（供结算面板展示）。 */
export interface JingSettlementDetail {
  label: string
  points?: number
}

/** 生成某家精分结算的人读说明。 */
export function describeJingSettlement(holding: JingHolding): JingSettlementDetail[] {
  const details: JingSettlementDetail[] = []
  if (holding.jingCount > 0) {
    details.push({
      label: `精分 正精${holding.mainCount}·副精${holding.viceCount}`,
      points: holding.jingScore,
    })
  }
  if (holding.chongGuan) {
    details.push({ label: `冲关 ${holding.jingScore} 分`, points: jingBasePayment(holding) })
  }
  if (holding.soleHolder) {
    details.push({
      label: '霸王精（全场仅此一家有精）',
      points: jingPaymentPerPayer(holding),
    })
  }
  if (holding.gangJingPerPayer > 0) {
    details.push({ label: `杠精 ${holding.gangJingLabels.join('、')}`, points: holding.gangJingPerPayer })
  }
  return details
}

/**
 * 德国：胡牌手牌（含胡牌张）一张精都没有，或手里的精全部「还原」——
 * 把精全部当成本来的牌面、不带任何万能牌重新判型也能成立，即精没当万能牌用。
 */
export function isTuiJingDeutsch(
  winHand: readonly TileType[],
  jokers: readonly TileType[],
  exposedMeldCount = 0,
  exposedTripletMeldCount?: number,
): boolean {
  if (!winHand.some((tile) => jokers.includes(tile))) return true
  // 无精、无白板替身重新判型：能成胡说明精一张都没当万能牌用。
  // 必须带上推精牌型口径（大七对 ×2、副露全刻/杠才判），否则大七对里的精还原会被漏判成「不是德国」。
  return evaluateBasePattern(
    [...winHand],
    exposedMeldCount,
    [],
    [],
    [],
    tuijingPatternOptions(exposedTripletMeldCount),
  ) !== null
}

/** 带精自摸按封顶放行的判定参数。 */
export interface TuiJingJokerSelfDrawCapOptions {
  /** 含摸到/胡牌张的完整手牌。 */
  winHand: readonly TileType[]
  exposedMeldCount: number
  jokers: readonly TileType[]
  jokerSubstitutes?: readonly TileType[]
  /** 胡牌者自己的牌河（博精倍数）。 */
  discards?: readonly TileType[]
  /** 副露中刻子/杠数量（大七对判定）。 */
  exposedTripletMeldCount?: number
  /** 胡牌者是否庄家。 */
  isDealer?: boolean
  /** 是否杠上开花（自摸型额外 ×2）。 */
  kongBloom?: boolean
  ruleset?: RuleSet
  /** 封顶上限（元），默认 1 元场的 300；非正数视为不封顶。 */
  cap?: number
  /** 原始分 → 元换算；不传按固定 1 元底注换算。 */
  convertDeltas?: (deltas: number[]) => number[]
}

/**
 * 带精自摸是否因「最少有一家被打爆（封顶）」而放行：
 * 按这手带精牌（非德国）自摸的实际胡牌结算算分，若另外三家至少有一家原本应付超过封顶上限
 * （会被压到 300 元），返回 true。只看胡牌项、不含精分；只用于自摸/杠上开花，点炮与抢杠不走这里。
 */
export function jokerSelfDrawHitsCap(options: TuiJingJokerSelfDrawCapOptions): boolean {
  const ruleset = options.ruleset ?? JIANAN_RULESET
  if (ruleset.id !== 'jianan-legacy') return false
  const cap = options.cap ?? winCapAmount()
  if (!Number.isFinite(cap) || cap <= 0) return false
  const apply = ruleset.score.applyWinSettlement
  if (!apply) return false
  const jokers = [...options.jokers]
  const score = ruleset.fan?.scoreFan(
    [...options.winHand],
    options.exposedMeldCount,
    {
      dealer: Boolean(options.isDealer),
      selfDraw: true,
      robbedKong: false,
      kongBloom: Boolean(options.kongBloom),
      tianhu: false,
      dihu: false,
    },
    {
      jokers,
      ordinaryJokers: [],
      jokerSubstitutes: [...(options.jokerSubstitutes ?? [])],
      boJing: computeBoJing(options.discards ?? [], jokers),
      tuijingDeutsch: false,
      exposedTripletMeldCount: options.exposedTripletMeldCount ?? 0,
    },
  )
  if (!score) return false
  const virtualPlayers = [0, 1, 2, 3].map((seat) => ({ seat, score: 0 })) as unknown as GamePlayer[]
  apply(virtualPlayers, 0, score.settlement, options.isDealer ? 0 : 1, null)
  const rawDeltas = virtualPlayers.map((player) => player.score)
  const moneyDeltas = options.convertDeltas
    ? options.convertDeltas(rawDeltas)
    : convertDeltasToYuan(rawDeltas, DEFAULT_BASE_AMOUNT, ruleset.baseScore)
  const limit = Math.floor(cap)
  return moneyDeltas.some((delta, index) => index !== 0 && delta < -limit)
}

/**
 * 推精自摸胡牌资格（自摸、天胡、杠上开花）：
 * - 手牌无精，或手里的精全部还原（按原牌面使用，即德国）→ 可以自摸；
 * - 手牌有精且当万能牌用（非精还原）→ 默认不能胡；但若按自摸结算至少有一家输家被封顶
 *   （每家最多出 300 元），另有 jokerSelfDrawHitsCap 放行（见调用方组合判断）。
 * 博精只加胡分，不单独解锁胡牌；点炮/抢杠不走这里，另见 canTuiJingWinOnDiscard。
 */
export function canTuiJingSelfDrawWin(
  winHand: readonly TileType[],
  exposedMeldCount: number,
  jokers: readonly TileType[],
  _discards: readonly TileType[] = [],
  exposedTripletMeldCount?: number,
): boolean {
  return isTuiJingDeutsch(winHand, jokers, exposedMeldCount, exposedTripletMeldCount)
}

/**
 * 推精点炮/抢杠胡限制，两个条件都要满足：
 * 1. 手牌（含被胡牌张与副露）一张精都没有（无精德国）；手里有正/副精时即使精还原成胡也不行；
 * 2. 自己已经博精：自己牌河里还留着打出的正精或副精（被拿走的精不算博精）。
 * 没有博精的手牌只能自摸，不能抓点炮/抢杠。
 */
export function canTuiJingWinOnDiscard(
  baseAllowed: boolean,
  hand: readonly TileType[],
  tile: TileType,
  _exposedMeldCount: number,
  jokers: readonly TileType[],
  _jokerSubstitutes: readonly TileType[] = [],
  exposedTiles: readonly TileType[] = [],
  discards: readonly TileType[] = [],
): boolean {
  if (!baseAllowed) return false
  if ([...hand, tile, ...exposedTiles].some((item) => jokers.includes(item))) return false
  return discards.some((item) => jokers.includes(item))
}

/**
 * 过手（失碰 / 漏胡）状态，按家各存一份：
 * - 失碰：能碰却放过，过手（自己下一次回合）之前不能再碰别家的弃牌。
 * - 漏胡：听牌后能胡却放过，过手之前只能胡比放过那张「胡分更高」的牌（胡前不胡后、胡大不胡小）。
 * 自己的下一个回合开始（摸牌 / 吃碰杠后接手）即「过手」，限制清零。
 */
export interface TuiJingPassState {
  pengLocked: boolean
  huFloor: number | null
}

export function createTuiJingPassState(): TuiJingPassState {
  return { pengLocked: false, huFloor: null }
}

export function resetTuiJingPassState(state: TuiJingPassState): void {
  state.pengLocked = false
  state.huFloor = null
}

/** 能碰的牌放过 → 过手前不能再碰。 */
export function noteTuiJingPassedPeng(state: TuiJingPassState): void {
  state.pengLocked = true
}

/** 能胡的牌放过 → 过手前只能胡胡分更高的牌。 */
export function noteTuiJingPassedHu(state: TuiJingPassState, huFan: number): void {
  if (!Number.isFinite(huFan)) return
  state.huFloor = state.huFloor === null ? huFan : Math.max(state.huFloor, huFan)
}

/** 过手前能否胡：没有漏胡记录，或本次胡分严格高于之前放弃的胡分。 */
export function canHuAfterTuiJingPass(state: TuiJingPassState, huFan: number): boolean {
  return state.huFloor === null || huFan > state.huFloor
}
