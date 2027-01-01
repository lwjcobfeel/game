// 「吉安推精」本地 AI 的读牌、牌值与节奏评估（纯函数，无 IO，可序列化）。
//
// 设计目标：让内置 AI 更积极、更贴近真人打法，且全部计算都能在 Web Worker 里按
// 可克隆数据（对手牌河/副露、自己的牌河、墙余）完成：
//   1. 进攻：按向听/进张（含二向听以内的有效进张）+ 形状价值选弃牌；
//   2. 牌值：推精的德国 ×2 且牌型得分算完后 +5 底注、再乘博精 4/2 倍率；
//      按 300 元封顶估算实际胡牌收入（封顶后继续博精不再增值），不再无上限奖励刷倍数；
//   3. 弃精转德国：手牌有精当万能牌不能胡，只要打掉精后仍听牌/一向听，
//      就主动弃精去吃博精倍率 / 转成无精或精还原的合法胡牌；
//   4. 防守：按对手本局行为档案（牌河/副露在线读出的染手、听牌信号与花色保留度）估威胁与
//      放炮危险（牌型、已见张数、现物、筋、壁）；推精点炮必须对手已博精，只对已博精对手按
//      其博精倍数对应的封顶赔付折算代价；离听牌越远、越到残局越保守，已听牌仍保留实质防守；
//   5. 番型：七对（4 番）/十三烂（2 番）/七星（4 番）的潜力按各自倍数加权，鼓励朝高番做牌。
import type { Meld, TileType } from '../../core/contracts/types'
import { HONORS } from '../../core/rules/tiles'
import type { HandProgress } from '../../shared/ai/handProgress'
import { winCapAmount } from '../../core/local/tableMoney'
import { buildOpponentProfile, type OpponentProfile } from './aiOpponentProfile'

/** 十三烂/七星十三烂潜力：缺陷越少、字牌越齐、精牌越多越接近。 */
export function shiSanLanPotential(hand: readonly TileType[], jokers: readonly TileType[]) {
  const jokerSet = new Set(jokers)
  const natural = hand.filter((tile) => !jokerSet.has(tile))
  let defects = natural.length - new Set(natural).size
  for (const suit of ['m', 'p', 's']) {
    const ranks = natural
      .filter((tile) => tile.length === 2 && tile[0] === suit)
      .map((tile) => Number(tile[1]))
      .sort((a, b) => a - b)
    for (let index = 1; index < ranks.length; index += 1) {
      if (ranks[index] - ranks[index - 1] < 3) defects += 1
    }
  }
  const honorsHeld = HONORS.filter((honor) => natural.includes(honor)).length
  const jokerCount = hand.length - natural.length
  const honorShortfall = Math.max(0, 7 - honorsHeld)
  const jokersAfterHonors = Math.max(0, jokerCount - honorShortfall)
  const defectsAfterJokers = Math.max(0, defects - jokersAfterHonors)
  if (defectsAfterJokers > 3) return 0
  return (4 - defectsAfterJokers) * 4 + honorsHeld + jokerCount
}

/** 七对子潜力：已有对子数 + 精牌可补单张成对。 */
export function sevenPairsPotential(hand: readonly TileType[], jokers: readonly TileType[]) {
  const jokerSet = new Set(jokers)
  const counts = new Map<TileType, number>()
  let jokersInHand = 0
  for (const tile of hand) {
    if (jokerSet.has(tile)) jokersInHand += 1
    else counts.set(tile, (counts.get(tile) ?? 0) + 1)
  }
  let pairs = 0
  let singles = 0
  counts.forEach((count) => {
    pairs += Math.floor(count / 2)
    singles += count % 2
  })
  const nearSeven = pairs + Math.min(singles, jokersInHand)
  if (nearSeven < 5) return 0
  return nearSeven * 4
}

/** 对手公开信息：牌河与副露（不含暗手，任何端都可见）。 */
export interface OpponentView {
  discards: readonly TileType[]
  melds: readonly Meld[]
}

/** 读牌上下文（全部字段可 JSON 克隆，适合 Worker 传输）。 */
export interface ReadContext {
  opponents?: readonly OpponentView[]
  visibleTiles?: readonly TileType[]
  publicTiles?: readonly TileType[]
  wallCount?: number
  selfDiscards?: readonly TileType[]
  /** 本局正/副精：推精点炮要求胡牌者「无博精不可点炮」，生产调用必传。 */
  jokers?: readonly TileType[]
}

const SUITED = /^([mps])([1-9])$/
/** 未传 jokers 时的旧口径危险系数（仅用于向后兼容的离线调用）。 */
const LEGACY_TILE_DANGER_SCALE = 15

/**
 * 元→候选分折算：按 2 分/元计入候选分，使高博精对手的期望赔付能与听牌 +80 同量纲。
 */
const RON_LOSS_SCORE_PER_YUAN = 2


/** 单张牌的基础放炮危险（中张最危险，字牌/幺九最安全）。 */
export function tileBaseDanger(tile: TileType): number {
  const matched = SUITED.exec(tile)
  if (!matched) return 0.36
  const rank = Number(matched[2])
  if (rank >= 4 && rank <= 6) return 1
  if (rank === 3 || rank === 7) return 0.82
  if (rank === 2 || rank === 8) return 0.58
  return 0.4
}

/** 对手威胁度（0~1）：副露越多、牌河越长、墙越短越像已听牌。 */
export function opponentThreat(opponent: OpponentView, wallCount = 99): number {
  const melds = opponent.melds.length
  const turns = opponent.discards.length
  let threat = melds >= 3 ? 0.95
    : melds === 2 ? 0.74
      : melds === 1 ? 0.45
        : turns >= 10 ? 0.3
          : turns >= 6 ? 0.17
            : 0.06
  // 门清但牌河很长：可能在憋大牌或已默听。
  if (melds === 0 && turns >= 9) threat += 0.08
  if (wallCount <= 16) threat += 0.22
  else if (wallCount <= 32) threat += 0.12
  else if (wallCount <= 48) threat += 0.04
  return Math.min(1, threat)
}

/** 其余三家的最大威胁（0~1）：未传对手时视为无威胁。 */
export function maxOpponentThreat(opponents: readonly OpponentView[] | undefined, wallCount = 99): number {
  if (!opponents?.length) return 0
  let worst = 0
  for (const opponent of opponents) worst = Math.max(worst, opponentThreat(opponent, wallCount))
  return worst
}

function countTile(tiles: readonly TileType[], tile: TileType): number {
  let count = 0
  for (const item of tiles) if (item === tile) count += 1
  return count
}

function seenCount(tile: TileType, context: ReadContext): number {
  const publicCount = context.publicTiles ? countTile(context.publicTiles, tile) : 0
  const visibleCount = context.visibleTiles ? countTile(context.visibleTiles, tile) : 0
  // 真实对局里 publicTiles ⊂ visibleTiles，取 max 避免重复计数；测试里两者可能分开传。
  return Math.max(publicCount, visibleCount)
}

/** 同一花色里与 r 相差 3 的牌（筋：对手打过 4，1/7 的危险下降；本引擎不判振听，只作温和修正）。 */
function sujiPartners(suit: string, rank: number): TileType[] {
  const partners: TileType[] = []
  if (rank - 3 >= 1) partners.push(`${suit}${rank - 3}` as TileType)
  if (rank + 3 <= 9) partners.push(`${suit}${rank + 3}` as TileType)
  return partners
}

/** 仍然「活着」的顺子搭子形状数：所需两张牌都被打绝（4 张全见）的形状视为死形（壁）。 */
function aliveSequenceShapes(suit: string, rank: number, context: ReadContext): { alive: number; total: number } {
  let alive = 0
  let total = 0
  for (let start = Math.max(1, rank - 2); start <= Math.min(rank, 7); start += 1) {
    const others = [start, start + 1, start + 2].filter((value) => value !== rank)
    if (others.length !== 2) continue
    total += 1
    const bothAvailable = others.every((value) => seenCount(`${suit}${value}` as TileType, context) < 4)
    if (bothAvailable) alive += 1
  }
  return { alive, total }
}

/** 对单个对手的放炮危险率（0~1.3）。 */
export function dangerRateAgainst(
  tile: TileType,
  opponent: OpponentView,
  context: ReadContext,
  profile: OpponentProfile = buildOpponentProfile(opponent.discards, opponent.melds),
): number {
  let rate = tileBaseDanger(tile)
  const seen = seenCount(tile, context)
  const unseen = Math.max(0, 4 - seen)
  rate *= unseen === 0 ? 0.12 : 0.3 + 0.7 * (unseen / 4)
  if (seen >= 3) rate *= 0.25
  // 对手自己打过的牌（现物）：基本安全，但不是 0（本引擎不判振听）。
  if (opponent.discards.includes(tile)) rate *= 0.18
  const matched = SUITED.exec(tile)
  if (matched) {
    const suit = matched[1]
    const rank = Number(matched[2])
    // 筋：对手打过 r±3，常见的两面听（如等 r 的 r-1/r+1 另一头）就多一层顾忌，温和下调。
    const sujiHits = sujiPartners(suit, rank).filter((partner) => opponent.discards.includes(partner)).length
    if (sujiHits === 1) rate *= 0.72
    else if (sujiHits >= 2) rate *= 0.55
    // 壁：能凑成含 r 顺子的牌都被打绝时，r 基本只能靠对子/刻子或单吊成胡，危险明显下降。
    const shapes = aliveSequenceShapes(suit, rank, context)
    if (shapes.total > 0) {
      if (shapes.alive === 0) rate *= 0.42
      else if (shapes.alive < shapes.total) rate *= 0.75
    }
  }
  // 旧有阈值保留：牌河 ≥8 张且某门已丢 ≥5 张，说明大多不要那门，该门相对安全。
  const tileSuit = SUITED.exec(tile)?.[1]
  if (tileSuit === 'm' || tileSuit === 'p' || tileSuit === 's') {
    if (opponent.discards.length >= 8) {
      const discardedOfSuit = opponent.discards.filter((item) => item[0] === tileSuit).length
      if (discardedOfSuit >= 5) rate *= 0.78
    } else if (profile.suitHold[tileSuit] >= 0.7) {
      // 短牌河：某门几乎没打只轻轻加一点（样本少，不比旧阈值强）。
      rate *= 1.06
    }
  }
  // 染手/做一色：副露集中（高置信）沿用原强度，纯牌河推断（低置信）只轻轻加一点。
  if (profile.focusSuit && profile.focusConfidence > 0) {
    const conf = profile.focusConfidence
    const strong = conf >= 0.7
    if (tileSuit === 'm' || tileSuit === 'p' || tileSuit === 's') {
      if (strong) rate *= tileSuit === profile.focusSuit ? 1.25 : 0.55
      else rate *= tileSuit === profile.focusSuit ? 1 + 0.15 * conf : 1 - 0.25 * conf
    } else {
      const honorsRelevant = opponent.melds.some((meld) => !SUITED.test(meld.tile))
      if (strong) rate *= honorsRelevant ? 0.9 : 0.5
      else rate *= honorsRelevant ? 0.92 : Math.max(0.6, 0.78 - 0.1 * conf)
    }
  }
  return Math.min(1.3, rate)
}

/**
 * 推精点炮赔付估算（元，1 元场）：按 12×博精倍数作风险基数，每家胡牌项封顶 300。
 */
export function estimatedRonPaymentYuan(boJingMultiplier: number, cap = winCapAmount()): number {
  if (!Number.isFinite(cap) || cap <= 0) return 0
  const mult = Math.max(1, Math.floor(boJingMultiplier))
  return Math.min(cap, 12 * mult)
}

/**
 * 弃一张牌的放炮代价（与 AI 候选分同量纲）。
 * 推精点炮要求胡牌者「无精且已博精」（canTuiJingWinOnDiscard）：未博精者只能自摸，接不了点炮，
 * 因此只把已博精对手计入放炮风险，并按其博精倍数对应的真实赔付折算罚分；
 * 对手威胁叠加本局行为读出的听牌信号（buildOpponentProfile）。
 * 一次弃牌最多被一家胡，所以取风险最大的一家，而不是三家相加。
 */
export function discardDanger(tile: TileType, context: ReadContext): number {
  const opponents = context.opponents ?? []
  if (!opponents.length) return 0
  const wallCount = context.wallCount ?? 99
  const jokers = context.jokers

  let worst = 0
  for (const opponent of opponents) {
    const profile = buildOpponentProfile(opponent.discards, opponent.melds)
    const threat = Math.min(1, opponentThreat(opponent, wallCount) + profile.tenpaiTell)
    if (threat <= 0) continue
    let lossScore: number
    if (jokers?.length) {
      const boJing = boJingMultiplierFromRiver(opponent.discards, jokers)
      if (boJing <= 1) continue
      lossScore = estimatedRonPaymentYuan(boJing) * RON_LOSS_SCORE_PER_YUAN
    } else {
      lossScore = LEGACY_TILE_DANGER_SCALE
    }
    worst = Math.max(worst, threat * dangerRateAgainst(tile, opponent, context, profile) * lossScore)
  }
  return worst
}

/** 攻防权重：已听牌仍保留实质防守（不把放炮罚分压到 0.5）、离听牌越远越保守、残局加大、早巡减小。 */
export function dangerWeight(ready: boolean, shanten: number, wallCount?: number): number {
  let weight = ready ? 0.75 : shanten <= 1 ? 0.95 : 1.25
  const wall = wallCount ?? 70
  if (wall <= 24) weight *= 1.25
  else if (wall > 70) weight *= 0.6
  return weight
}

export interface PatternInfo {
  /** 特殊牌型潜力（十三烂/七星、七对，取最高）。 */
  specialScore: number
  /** 按各牌型倍数加权后的价值分（加进候选分）。 */
  weightedBonus: number
}

/** 特殊牌型潜力与倍数加权价值（门清才计）。 */
export function patternPotentialInfo(
  hand: readonly TileType[],
  exposedMelds: number,
  jokers: readonly TileType[],
): PatternInfo {
  if (exposedMelds > 0 || hand.length < 8) return { specialScore: 0, weightedBonus: 0 }
  const wildcards = [...new Set<TileType>([...jokers, 'white'])]
  const seven = sevenPairsPotential(hand, wildcards)
  const shan = shiSanLanPotential(hand, wildcards)
  const specialScore = Math.max(seven, shan)
  // 推精：七对 4 番、七星 4 番、十三烂 2 番（吉安麻将不设十三幺）。
  const weighted = Math.max(seven * 4, shan * 2)
  return { specialScore, weightedBonus: weighted * 0.9 }
}

/** 牌河里的精牌倍率：打出的正精每张 ×4、副精每张 ×2 连乘。 */
export function boJingMultiplierFromRiver(
  selfDiscards: readonly TileType[],
  jokers: readonly TileType[],
): number {
  const main = jokers[0]
  const vice = jokers[1]
  let multiplier = 1
  for (const tile of selfDiscards) {
    if (main && tile === main) multiplier *= 4
    else if (vice && tile === vice) multiplier *= 2
  }
  return multiplier
}

/** 德国 +5 底注，1 底注 = 1 元（1 元场）。 */
const DEUTSCH_BONUS_UNITS = 5
/** 把封顶后的胡牌收入（元）折算到 AI 候选分：与向听/进张分同量纲，避免刷倍数压过听牌质量。 */
const CAPPED_WIN_VALUE_SCALE = 0.5

/**
 * 按当前 300 元封顶规则估算一手牌的大致胡牌收入（元）。
 * 以 1 番底子、非庄自摸拆分估算：庄家付 4H、两闲各付 2H，三家各自封顶 300 元；
 * 德国时 H 再 ×2 且每家固定 +5 底注 × 博精倍数。封顶后继续涨倍数收入不再增加。
 */
export function estimatedCappedWinYuan(multiplier: number, deutsch: boolean, baseFan = 1): number {
  const cap = winCapAmount()
  if (!Number.isFinite(cap) || cap <= 0) return 0
  const mult = Math.max(1, Math.floor(multiplier))
  const hYuan = baseFan * mult * (deutsch ? 2 : 1)
  const bonusPerPayer = deutsch ? DEUTSCH_BONUS_UNITS * mult : 0
  const dealerPays = Math.min(cap, 4 * hYuan + bonusPerPayer)
  const nonDealerPays = Math.min(cap, 2 * hYuan + bonusPerPayer)
  return dealerPays + nonDealerPays * 2
}

/**
 * 博精倍率是否已高到「带精万能自摸（哪怕平胡 1 番）也能至少把一家打爆 300 封顶」。
 * 达到这个倍率后精牌事实上就是合法万能牌（自摸靠封顶放行即可胡），继续为刷倍率弃精毫无收益
 * （封顶后收入不再增加），反而丢掉万能牌听口速度。
 */
export function wildcardCapLegal(multiplier: number, cap = winCapAmount()): boolean {
  if (!Number.isFinite(cap) || cap <= 0) return false
  return 4 * Math.max(1, Math.floor(multiplier)) > cap
}

/** 推精牌值加成：德国、博精（封顶感知）、特殊牌型倍数。
 * `deutsch` 不传时按手牌无精算；AI 按自然牌评估精还原时显式传 true。 */
export function handValueBonus(input: {
  hand: readonly TileType[]
  jokers: readonly TileType[]
  selfDiscards?: readonly TileType[]
  weightedPatternBonus?: number
  deutsch?: boolean
}): number {
  const { hand, jokers, selfDiscards = [], weightedPatternBonus = 0 } = input
  let bonus = weightedPatternBonus
  const jokersInHand = hand.filter((tile) => jokers.includes(tile)).length
  const multiplier = Math.max(1, boJingMultiplierFromRiver(selfDiscards, jokers))
  const deutsch = input.deutsch ?? (jokersInHand === 0)
  bonus += estimatedCappedWinYuan(multiplier, deutsch) * CAPPED_WIN_VALUE_SCALE
  // 没有博精时点炮/抢杠一律不能胡；有一张精在牌河后解锁点炮，给一个小幅加成（再多也只按封顶收入计）。
  // 推精点炮还要求手牌一张精都没有，所以手里还握着精时不算这份加成。
  if (multiplier > 1 && deutsch && jokersInHand === 0) bonus += 8
  return bonus
}

/**
 * 主动弃精奖励：打出手里的精之后，若手牌仍保持听牌/一向听，就给额外分。
 * 打掉最后一张精（转德国/无精听牌）再加码：手牌有精当万能牌时不能胡，
 * 弃精既能解除限制、又能拿博精倍率（由 handValueBonus 另算）。
 * 原本有两张及以上精（弃一张后手里还剩精）时也提高奖励：避免抱着多张精迟迟不打，
 * 早一张弃精才能朝精还原/德国方向推进；但略低于打掉最后一张精的德国加成。
 */
export function jokerFloatBonus(input: {
  handAfter: readonly TileType[]
  jokers: readonly TileType[]
  selfDiscardsAfter: readonly TileType[]
  postShanten: number
  postReady: boolean
}): number {
  const { handAfter, jokers, selfDiscardsAfter, postShanten, postReady } = input
  const remainingJokers = handAfter.filter((tile) => jokers.includes(tile)).length
  if (postReady) return 46 + (remainingJokers === 0 ? 28 : 20)
  const multiplier = Math.max(1, boJingMultiplierFromRiver(selfDiscardsAfter, jokers))
  if (postShanten === 1) {
    const base = 16 + (remainingJokers === 0 ? 12 : 10)
    if (remainingJokers === 0) return base
    // 手里还攥着精时，先打一张是朝博精/德国推进的第一步：按已打出的倍率和剩余精张数
    // 给后续还能翻倍的潜力加成，避免因为万能牌进张多而一直抱着多张精不打。
    return base + Math.min(48, 12 * remainingJokers * Math.log2(multiplier))
  }
  // 手握 3 张及以上精时，哪怕弃一张暂时退到二向听，也要给「开始泄精」的起步奖励：
  // 否则三张正精会因为带精牌效一直更高而永远打不出去（博精 ×64 的路线无法启动）。
  if (remainingJokers >= 2) return Math.min(72, 18 * remainingJokers * Math.log2(multiplier))
  return 0
}

/** 非听牌的牌效分：向听越低越好，再看向听内的有效进张（二向听以内）。 */
export function progressValue(progress: HandProgress): number {
  if (progress.shanten <= 0) return 0
  const base = Math.max(0, 8 - progress.shanten) * 28
  const ukeire = Math.min(progress.ukeire, 64) * (progress.shanten <= 1 ? 1.2 : 0.5)
  const remaining = progress.shanten <= 1 ? Math.min(progress.effectiveRemaining, 32) * 0.6 : 0
  return base + ukeire + remaining
}

/**
 * 手牌连接度（形状价值）：对子、相邻/隔张搭子越多越值钱；字牌孤张几乎不值钱。
 * 用于向听相同或进张相同时的取舍（早巡散手尤其依赖它，避免“留字牌、拆好搭”）。
 */
export function shapeValue(hand: readonly TileType[], jokers: readonly TileType[]): number {
  const protectedTiles = new Set(jokers)
  let score = 0
  for (let index = 0; index < hand.length; index += 1) {
    const tile = hand[index]
    if (protectedTiles.has(tile)) { score += 2.5; continue }
    let same = 0
    for (let other = 0; other < hand.length; other += 1) {
      if (other !== index && hand[other] === tile && !protectedTiles.has(tile)) same += 1
    }
    score += Math.min(same, 2) * 2
    const matched = SUITED.exec(tile)
    if (matched) {
      const suit = matched[1]
      const rank = Number(matched[2])
      if (hand.includes(`${suit}${rank - 1}` as TileType) || hand.includes(`${suit}${rank + 1}` as TileType)) score += 2
      else if (hand.includes(`${suit}${rank - 2}` as TileType) || hand.includes(`${suit}${rank + 2}` as TileType)) score += 0.8
    }
  }
  return score
}
