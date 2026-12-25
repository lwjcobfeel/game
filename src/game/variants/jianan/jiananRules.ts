// 「吉安麻将」纯规则核心（旧版翻精规则，独立引擎）。
// 与现行「吉安麻将」的 rules.ts 解耦：本局癞子（精）由开局翻牌动态决定，
// 以 `jokers: TileType[]` 传入各判定函数。只做「看手牌 → 判定/番数」的纯函数，
// 不触碰任何游戏状态，因此可独立单元测试。
import type { TileType } from '../../core/contracts/types'
import { HONORS, SUITS, TILE_TYPES } from '../../core/rules/tiles'
import { countTiles, matchingCount } from '../../shared/rules/tileTools'
import type { RuleEvaluationContext, RuleSet } from '../../core/rules/ruleset'

export { matchingCount }

// ── 癞子（精）判定 ──────────────────────────────────────────────

/** 同序下一张：数牌 1→…→9→1；风 东南西北循环；箭 中发白循环。 */
export function nextInSequence(tile: TileType): TileType {
  const suited = /^([mps])([1-9])$/.exec(tile)
  if (suited) {
    const next = Number(suited[2]) === 9 ? 1 : Number(suited[2]) + 1
    return `${suited[1]}${next}` as TileType
  }
  const winds = ['east', 'south', 'west', 'north']
  if (winds.includes(tile)) return winds[(winds.indexOf(tile) + 1) % 4] as TileType
  const dragons = ['red', 'green', 'white']
  if (dragons.includes(tile)) return dragons[(dragons.indexOf(tile) + 1) % 3] as TileType
  return tile
}

/** 本局癞子 = [指示牌, 同序下一张]（恰 2 张，二者不同）。
 * 白板翻精：指示牌是白板 → 精牌 = [白板, 红中]（箭循环白→中），白板本身作为精
 * （可替代任意牌）。此前把白板从精牌里过滤掉（只留红中），导致白板翻精时不作精。 */
export function computeJokers(flipTile: TileType): TileType[] {
  return [...new Set([flipTile, nextInSequence(flipTile)])]
}

/** 吉安推精：翻出的牌是指示牌、本身不算精，往后推一张为正精、再推一张为副精。
 * 正精 = next(翻出牌)，副精 = next(next(翻出牌))；如翻一万 → 正二万 / 副三万。 */
export function computeTuiJingJokers(flipTile: TileType): TileType[] {
  const main = nextInSequence(flipTile)
  return [main, nextInSequence(main)]
}

export function isJoker(tile: TileType, jokers: TileType[]): boolean {
  return jokers.includes(tile)
}

function effectiveJokers(jokers: TileType[], jokerSubstitutes: TileType[] = []) {
  return [...new Set([...jokers, ...jokerSubstitutes])]
}

function countAvailableTiles(hand: TileType[], candidates: TileType[], ordinaryJokers: TileType[] = []) {
  const ordinaryCounts = new Map<TileType, number>()
  ordinaryJokers.forEach((tile) => ordinaryCounts.set(tile, (ordinaryCounts.get(tile) ?? 0) + 1))
  let count = 0
  for (let index = hand.length - 1; index >= 0; index -= 1) {
    const tile = hand[index]
    const ordinary = ordinaryCounts.get(tile) ?? 0
    if (ordinary > 0) {
      ordinaryCounts.set(tile, ordinary - 1)
    } else if (candidates.includes(tile)) {
      count += 1
    }
  }
  return count
}

function wildcardCounts(hand: TileType[], jokers: TileType[], ordinaryJokers: TileType[], jokerSubstitutes: TileType[]) {
  const physicalSubstitutes = jokerSubstitutes.filter((tile) => !jokers.includes(tile))
  return {
    unrestricted: countAvailableTiles(hand, jokers, ordinaryJokers),
    limited: countAvailableTiles(hand, physicalSubstitutes, ordinaryJokers),
    // 白板可替代两张精牌及白板本身；精牌自身仍由 unrestricted 处理。
    limitedTiles: [...new Set([...jokers, ...physicalSubstitutes])],
  }
}

/** Keep selected joker instances as natural tiles (for a discard/robbed-kong tile). */
function naturalTiles(hand: TileType[], jokers: TileType[], ordinaryJokers: TileType[] = [], jokerSubstitutes: TileType[] = []) {
  const allJokers = effectiveJokers(jokers, jokerSubstitutes)
  const ordinaryCounts = new Map<TileType, number>()
  ordinaryJokers.forEach((tile) => ordinaryCounts.set(tile, (ordinaryCounts.get(tile) ?? 0) + 1))
  const ordinaryIndexes = new Set<number>()
  // 外部加入的牌在 winHand 末尾，倒序消费才能保留手牌中原有精牌的万能身份。
  for (let index = hand.length - 1; index >= 0; index -= 1) {
    const tile = hand[index]
    if (!isJoker(tile, allJokers)) continue
    const remaining = ordinaryCounts.get(tile) ?? 0
    if (remaining <= 0) continue
    ordinaryCounts.set(tile, remaining - 1)
    ordinaryIndexes.add(index)
  }
  return hand.filter((tile, index) => !isJoker(tile, allJokers) || ordinaryIndexes.has(index))
}

// ── 平胡面子分解（乱风顺 / 三元顺 / 癞子补缺）──────────────────────────

const WIND_CYCLE: TileType[] = ['east', 'south', 'west', 'north']
const DRAGONS: TileType[] = ['red', 'green', 'white']

export type BasePattern = 'pinghu' | 'sevenPairs' | 'bigSevenPairs' | 'shiSanLan' | 'qiXing' | 'thirteenOrphans'

export interface PatternResult {
  pattern: BasePattern
  fan: number
}

/** 推精牌型判定选项（默认全关，保持推精基础口径）。 */
export interface PatternOptions {
  /** 大七对（碰碰胡）：四组刻子/杠 + 一对将算大七对（推精开启）。 */
  bigSevenPairs?: boolean
  /**
   * 副露中「刻子/杠」的数量（碰、明杠、暗杠；不含吃、风杠）。
   * 只有它等于副露总数时才判定带副露的大七对；不传则只判门前清大七对。
   */
  exposedTripletMeldCount?: number
}

/** 吉安推精牌型口径：大七对 ×2；有副露时副露须全为刻子/杠。 */
export function tuijingPatternOptions(exposedTripletMeldCount?: number): PatternOptions {
  return { bigSevenPairs: true, exposedTripletMeldCount }
}

const PATTERN_LABELS: Record<BasePattern, string> = {
  pinghu: '平胡',
  sevenPairs: '七对子',
  bigSevenPairs: '大七对',
  shiSanLan: '十三烂',
  qiXing: '七星十三烂',
  thirteenOrphans: '十三幺',
}

export function patternLabel(pattern: BasePattern) {
  return PATTERN_LABELS[pattern]
}


const TILE_INDEX = new Map<TileType, number>(TILE_TYPES.map((tile, index) => [tile, index]))
const WIND_INDICES = WIND_CYCLE.map((tile) => TILE_INDEX.get(tile)!)
const DRAGON_INDICES = DRAGONS.map((tile) => TILE_INDEX.get(tile)!)

/** 每个牌面作为锚点时可能参与的数牌顺子窗口（按原实现的 start 顺序）。 */
const SEQUENCE_WINDOWS: number[][][] = TILE_TYPES.map((tile) => {
  const suited = /^([mps])([1-9])$/.exec(tile)
  if (!suited) return []
  const rank = Number(suited[2])
  const windows: number[][] = []
  for (let start = Math.max(1, rank - 2); start <= Math.min(7, rank); start += 1) {
    windows.push([0, 1, 2].map((offset) => TILE_INDEX.get(`${suited[1]}${start + offset}` as TileType)!))
  }
  return windows
})

/** 每个风牌作为锚点时的乱风顺窗口：锚点 + 其余三风里任取两种。 */
const WIND_WINDOWS: number[][][] = TILE_TYPES.map((_, index) => {
  if (!WIND_INDICES.includes(index)) return []
  const others = WIND_INDICES.filter((wind) => wind !== index)
  const windows: number[][] = []
  for (let a = 0; a < others.length; a += 1) {
    for (let b = a + 1; b < others.length; b += 1) windows.push([index, others[a], others[b]])
  }
  return windows
})

function countsSignature(counts: Uint8Array): string {
  let signature = ''
  for (let index = 0; index < counts.length; index += 1) signature += String.fromCharCode(48 + counts[index])
  return signature
}

function limitedMaskOf(limitedTiles: TileType[]): Uint8Array {
  const mask = new Uint8Array(34)
  for (const tile of limitedTiles) {
    const index = TILE_INDEX.get(tile)
    if (index !== undefined) mask[index] = 1
  }
  return mask
}

/**
 * 回溯分解：把自然牌拆成 needed 组面子，缺张用 jokers 张万能牌补齐。
 * 面子候选：①三张刻子（癞子补足）②数牌顺子（癞子补缺）③乱风顺（任意 3 种不同风）
 * ④三元顺（中发白）。以「序最低自然牌」为锚 + 消耗式递归，天然避免同一张牌被
 * 重复计入刻子与乱风。
 */
function meldsPossible(
  counts: Uint8Array,
  jokers: number,
  needed: number,
  limitedJokers: number,
  limitedMask: Uint8Array,
  memo: Map<string, boolean>,
): boolean {
  const signature = `${needed}|${jokers}|${limitedJokers}|${countsSignature(counts)}`
  const cached = memo.get(signature)
  if (cached !== undefined) return cached

  let anchor = -1
  for (let index = 0; index < counts.length; index += 1) {
    if (counts[index] > 0) { anchor = index; break }
  }
  if (anchor < 0) {
    const result = jokers + limitedJokers === needed * 3
    memo.set(signature, result)
    return result
  }
  if (needed <= 0) {
    memo.set(signature, false)
    return false
  }

  // 尝试一个面子窗口：窗口内已有的自然牌消耗掉，缺的用癞子/限定癞子补；结束后原样还原。
  const attempt = (windowTiles: number[]): boolean => {
    const consumedIndices: number[] = []
    const missing: number[] = []
    for (const index of windowTiles) {
      if (counts[index] > 0) { counts[index] -= 1; consumedIndices.push(index) }
      else missing.push(index)
    }
    let result = false
    if (missing.length <= jokers + limitedJokers) {
      let limitedEligible = 0
      for (const index of missing) if (limitedMask[index]) limitedEligible += 1
      const minLimited = Math.max(0, missing.length - jokers)
      const maxLimited = Math.min(limitedJokers, limitedEligible)
      for (let usedLimited = minLimited; usedLimited <= maxLimited; usedLimited += 1) {
        if (meldsPossible(counts, jokers - (missing.length - usedLimited), needed - 1, limitedJokers - usedLimited, limitedMask, memo)) {
          result = true
          break
        }
      }
    }
    for (const index of consumedIndices) counts[index] += 1
    return result
  }

  // (1) 刻子：三张相同，癞子补足
  if (attempt([anchor, anchor, anchor])) { memo.set(signature, true); return true }
  // (2) 数牌顺子：以当前牌 rank 覆盖的窗口
  for (const windowTiles of SEQUENCE_WINDOWS[anchor]) {
    if (attempt(windowTiles)) { memo.set(signature, true); return true }
  }
  // (3) 乱风顺：任意 3 种不同风牌（锚定当前最低风牌，从其余 3 风取 2）
  for (const windowTiles of WIND_WINDOWS[anchor]) {
    if (attempt(windowTiles)) { memo.set(signature, true); return true }
  }
  // (4) 三元顺：中发白组成一组面子
  if (DRAGON_INDICES.includes(anchor) && attempt(DRAGON_INDICES)) { memo.set(signature, true); return true }

  memo.set(signature, false)
  return false
}

export function canMakeMelds(
  counts: Map<TileType, number>,
  jokers: number,
  needed: number,
  limitedJokers = 0,
  limitedTiles: TileType[] = [],
  memo = new Map<string, boolean>(),
): boolean {
  const array = new Uint8Array(34)
  counts.forEach((count, tile) => {
    const index = TILE_INDEX.get(tile)
    if (index !== undefined) array[index] = count
  })
  return meldsPossible(array, jokers, needed, limitedJokers, limitedMaskOf(limitedTiles), memo)
}

/** 平胡：4 - exposedMeldCount 组面子 + 1 对将。将可为自然对 / 单张+1癞 / 2癞。 */
export function canMakePinghu(naturals: TileType[], jokerCount: number, neededMelds: number, limitedJokerCount = 0, limitedTiles: TileType[] = []): boolean {
  const counts = new Uint8Array(34)
  for (const tile of naturals) {
    const index = TILE_INDEX.get(tile)
    if (index !== undefined) counts[index] += 1
  }
  const limitedMask = limitedMaskOf(limitedTiles)
  // 共享 memo：不同将牌候选走到深处时状态可能重合（原实现每个候选都新建空 memo）。
  const memo = new Map<string, boolean>()
  for (let index = 0; index < counts.length; index += 1) {
    const naturalPair = Math.min(2, counts[index])
    const missing = 2 - naturalPair
    const limitedForPair = limitedMask[index] ? Math.min(missing, limitedJokerCount) : 0
    const unrestrictedForPair = missing - limitedForPair
    if (unrestrictedForPair > jokerCount) continue
    counts[index] -= naturalPair
    const matched = meldsPossible(
      counts,
      jokerCount - unrestrictedForPair,
      neededMelds,
      limitedJokerCount - limitedForPair,
      limitedMask,
      memo,
    )
    counts[index] += naturalPair
    if (matched) return true
  }
  return false
}

/**
 * 大七对：4 - exposedMeldCount 组刻子/杠 + 1 对将（将不限花色）。
 * 副露是否全是刻子/杠由调用方通过 PatternOptions.exposedTripletMeldCount 控制。
 * 每张牌余数不足三张的部分用癞子补齐；选完将后余牌张数恒等于 neededMelds×3，补得齐即成立。
 */
export function canMakeBigSevenPairs(naturals: TileType[], jokerCount: number, neededMelds: number, limitedJokerCount = 0, limitedTiles: TileType[] = []): boolean {
  if (neededMelds < 0) return false
  const counts = new Uint8Array(34)
  for (const tile of naturals) {
    const index = TILE_INDEX.get(tile)
    if (index !== undefined) counts[index] += 1
  }
  const limitedMask = limitedMaskOf(limitedTiles)
  for (let pairIndex = 0; pairIndex < counts.length; pairIndex += 1) {
    const naturalPair = Math.min(2, counts[pairIndex])
    const missingPair = 2 - naturalPair
    const limitedForPair = limitedMask[pairIndex] ? Math.min(missingPair, limitedJokerCount) : 0
    const unrestrictedForPair = missingPair - limitedForPair
    if (unrestrictedForPair > jokerCount) continue
    counts[pairIndex] -= naturalPair
    let missingForMelds = 0
    let eligibleMissing = 0
    for (let index = 0; index < counts.length; index += 1) {
      const remainder = counts[index] % 3
      if (remainder === 0) continue
      const missing = 3 - remainder
      missingForMelds += missing
      if (limitedMask[index]) eligibleMissing += missing
    }
    counts[pairIndex] += naturalPair
    const freeJokers = jokerCount - unrestrictedForPair
    const freeLimited = limitedJokerCount - limitedForPair
    if (missingForMelds > freeJokers + freeLimited) continue
    if (missingForMelds - freeJokers > Math.min(eligibleMissing, freeLimited)) continue
    return true
  }
  return false
}

// ── 特殊牌型 ─────────────────────────────────────────────────────

/** 七对子：恰好 14 张；单张可与 1 张癞子配对，余下癞子须两两成对。 */
export function isSevenPairs(hand: TileType[], jokers: TileType[], ordinaryJokers: TileType[] = [], jokerSubstitutes: TileType[] = []): boolean {
  if (hand.length !== 14) return false
  const naturals = naturalTiles(hand, jokers, ordinaryJokers, jokerSubstitutes)
  const { unrestricted, limited, limitedTiles } = wildcardCounts(hand, jokers, ordinaryJokers, jokerSubstitutes)
  let pairs = 0
  let singles = 0
  let eligibleSingles = 0
  for (const count of countTiles(naturals).values()) {
    if (count === 2) pairs += 1
    else if (count === 4) pairs += 2
    else if (count === 3) { pairs += 1; singles += 1 }
    else if (count === 1) singles += 1
  }
  for (const [tile, count] of countTiles(naturals)) {
    if ((count === 1 || count === 3) && limitedTiles.includes(tile)) eligibleSingles += 1
  }
  for (let limitedForSingles = 0; limitedForSingles <= Math.min(limited, eligibleSingles); limitedForSingles += 1) {
    const requiredUnrestricted = singles - limitedForSingles
    if (requiredUnrestricted > unrestricted) continue
    const remainingUnrestricted = unrestricted - requiredUnrestricted
    const remainingLimited = limited - limitedForSingles
    const remainingWildcards = remainingUnrestricted + remainingLimited
    if (remainingWildcards % 2 !== 0) continue
    if (remainingUnrestricted === 0 && remainingLimited === 1) continue
    return true
  }
  return false
}

/**
 * 十三烂：14 张、全不重复、同花色相邻点数至少相差 3。
 * 精牌可以替代任意一张尚未出现的牌；字牌无点数，数量不限。
 */
function hasShiSanLanSpacing(tiles: TileType[]): boolean {
  const seen = new Set<TileType>()
  for (const tile of tiles) {
    if (seen.has(tile)) return false
    seen.add(tile)
  }
  for (const suit of SUITS) {
    // 必须精确匹配数牌（2 字符且首字为花色）：startsWith('s') 会误把 'south' 当数牌。
    const ranks = tiles
      .filter((tile) => tile.length === 2 && tile[0] === suit)
      .map((tile) => Number(tile[1]))
      .sort((a, b) => a - b)
    for (let i = 1; i < ranks.length; i += 1) {
      if (ranks[i] - ranks[i - 1] < 3) return false
    }
  }
  return true
}

/**
 * 十三烂 / 七星十三烂的共用判定骨架。
 * naturals 先剔除精面/白板面并满足数牌间距；精牌（含白板 limited）随后填入
 * 未占用的牌面。requireSevenHonors 时，最终 14 张牌须包含东南西北中发白 7 个字
 * ——七字允许由精牌替补。
 */
function hasShiSanLanShape(
  hand: TileType[],
  jokers: TileType[],
  ordinaryJokers: TileType[],
  jokerSubstitutes: TileType[],
  requireSevenHonors: boolean,
): boolean {
  if (hand.length !== 14) return false

  const naturals = naturalTiles(hand, jokers, ordinaryJokers, jokerSubstitutes)
  if (!hasShiSanLanSpacing(naturals)) return false

  const { unrestricted, limited, limitedTiles } = wildcardCounts(hand, jokers, ordinaryJokers, jokerSubstitutes)
  const used = new Set<TileType>(naturals)
  const memo = new Set<string>()

  function fillJokers(unrestrictedRemaining: number, limitedRemaining: number): boolean {
    if (unrestrictedRemaining === 0 && limitedRemaining === 0) {
      return !requireSevenHonors || HONORS.every((honor) => used.has(honor))
    }
    const key = `${unrestrictedRemaining}:${limitedRemaining}:${[...used].sort().join(',')}`
    if (memo.has(key)) return false
    memo.add(key)

    const fillPool = limitedRemaining > 0 ? limitedTiles : TILE_TYPES
    for (const candidate of fillPool) {
      if (used.has(candidate)) continue
      used.add(candidate)
      if (hasShiSanLanSpacing([...used])
        && fillJokers(unrestrictedRemaining - (limitedRemaining > 0 ? 0 : 1), limitedRemaining - (limitedRemaining > 0 ? 1 : 0))) return true
      used.delete(candidate)
    }
    return false
  }

  // Limited whiteboards are tried first; unrestricted jokers can still fill any remaining slot.
  return fillJokers(unrestricted, limited)
}

export function isShiSanLan(hand: TileType[], jokers: TileType[] = [], ordinaryJokers: TileType[] = [], jokerSubstitutes: TileType[] = []): boolean {
  return hasShiSanLanShape(hand, jokers, ordinaryJokers, jokerSubstitutes, false)
}

/**
 * 七星十三烂 = 十三烂 + 东南西北中发白 七字全有。
 * 七字允许精牌替补。
 */
export function isQiXingShiSanLan(
  hand: TileType[],
  jokers: TileType[] = [],
  ordinaryJokers: TileType[] = [],
  jokerSubstitutes: TileType[] = [],
): boolean {
  return hasShiSanLanShape(hand, jokers, ordinaryJokers, jokerSubstitutes, true)
}

const THIRTEEN_ORPHAN_TILES: TileType[] = [
  'm1', 'm9', 'p1', 'p9', 's1', 's9',
  'east', 'south', 'west', 'north', 'red', 'green', 'white',
]

/** 十三幺：门前清，13 种幺九/字牌全有且其一成对（14 张内唯一重复）。精牌可替补缺失的幺九牌。 */
export function isThirteenOrphans(
  hand: TileType[],
  jokers: TileType[] = [],
  ordinaryJokers: TileType[] = [],
  jokerSubstitutes: TileType[] = [],
): boolean {
  if (hand.length !== 14) return false
  const naturals = naturalTiles(hand, jokers, ordinaryJokers, jokerSubstitutes)
  // 非幺九牌不能混入；每种幺九牌最多 2 张（唯一一对）。
  if (naturals.some((tile) => !THIRTEEN_ORPHAN_TILES.includes(tile))) return false
  const counts = countTiles(naturals)
  if (THIRTEEN_ORPHAN_TILES.some((tile) => (counts.get(tile) || 0) > 2)) return false

  const { unrestricted, limited, limitedTiles } = wildcardCounts(hand, jokers, ordinaryJokers, jokerSubstitutes)
  // 白板（limited）只能替补精牌面或白板本身；只有属于幺九牌的候选才可用。
  const limitedCandidates = limitedTiles.filter((tile) => THIRTEEN_ORPHAN_TILES.includes(tile))

  // 缺失的幺九牌种类必须由精牌补齐。
  const missing = THIRTEEN_ORPHAN_TILES.filter((tile) => (counts.get(tile) || 0) === 0)
  // 已有成对（count === 2）时，精牌只需补缺；否则还需一张精牌补成对子。
  const alreadyPaired = THIRTEEN_ORPHAN_TILES.some((tile) => (counts.get(tile) || 0) === 2)
  const totalWildcards = unrestricted + limited
  if (missing.length > totalWildcards) return false
  const spare = totalWildcards - missing.length
  if (alreadyPaired ? spare !== 0 : spare !== 1) return false

  // limited 只能补 limitedCandidates 中的种类：缺字中不属于 limitedCandidates 的必须用 unrestricted。
  const missingLimitedEligible = missing.filter((tile) => limitedCandidates.includes(tile)).length
  const missingUnrestrictedOnly = missing.length - missingLimitedEligible
  if (missingUnrestrictedOnly > unrestricted) return false
  // 成对那张：unrestricted 补缺后仍有余量可直接补任意已有 1 张的种类；
  // 否则需 limited 补缺后仍有余量，且该 limited 能补到某个最终为 1 张的 limitedCandidates 种类。
  if (alreadyPaired) return true
  if (unrestricted - missingUnrestrictedOnly >= 1) return true
  return limited >= missingLimitedEligible + 1
    && (missingLimitedEligible >= 1 || limitedCandidates.some((tile) => (counts.get(tile) || 0) === 1))
}

function sortedTilesKey(tiles: readonly TileType[]) {
  return [...tiles].sort().join(',')
}

const patternCache = new Map<string, PatternResult | null>()

/**
 * 完整胡牌判定（带结果缓存）。特殊牌型仅在门前清（exposedMeldCount === 0 且 14 张）时判定，
 * 优先级：十三幺(8) > 七星十三烂(4) > 十三烂(2) > 七对子(2) > 平胡(1)。
 * 键为「副露数 + 精/白/手牌多重集」：判定只依赖各牌面张数，与排列顺序无关。
 * UI 听牌提示与 AI 听口枚举会反复对同一手牌求值，缓存可把重复开销降到 0。
 */
export function evaluateBasePattern(
  hand: TileType[],
  exposedMeldCount: number,
  jokers: TileType[],
  ordinaryJokers: TileType[] = [],
  jokerSubstitutes: TileType[] = [],
  options: PatternOptions = {},
): PatternResult | null {
  const optionsKey = `${options.bigSevenPairs ? 1 : 0}:${options.exposedTripletMeldCount ?? 'x'}`
  const cacheKey = `${exposedMeldCount}|${sortedTilesKey(jokers)}|${sortedTilesKey(ordinaryJokers)}|${sortedTilesKey(jokerSubstitutes)}|${optionsKey}|${sortedTilesKey(hand)}`
  const cached = patternCache.get(cacheKey)
  if (cached !== undefined) return cached
  const result = evaluateBasePatternUncached(hand, exposedMeldCount, jokers, ordinaryJokers, jokerSubstitutes, options)
  if (patternCache.size >= 200_000) patternCache.clear()
  patternCache.set(cacheKey, result)
  return result
}

function evaluateBasePatternUncached(
  hand: TileType[],
  exposedMeldCount: number,
  jokers: TileType[],
  ordinaryJokers: TileType[] = [],
  jokerSubstitutes: TileType[] = [],
  options: PatternOptions = {},
): PatternResult | null {
  if (exposedMeldCount === 0 && hand.length === 14) {
    if (isThirteenOrphans(hand, jokers, ordinaryJokers, jokerSubstitutes)) return { pattern: 'thirteenOrphans', fan: 8 }
    if (isQiXingShiSanLan(hand, jokers, ordinaryJokers, jokerSubstitutes)) return { pattern: 'qiXing', fan: 4 }
    if (isShiSanLan(hand, jokers, ordinaryJokers, jokerSubstitutes)) return { pattern: 'shiSanLan', fan: 2 }
    if (isSevenPairs(hand, jokers, ordinaryJokers, jokerSubstitutes)) return { pattern: 'sevenPairs', fan: 2 }
  }
  const neededMelds = 4 - exposedMeldCount
  if (hand.length !== neededMelds * 3 + 2) return null
  const naturals = naturalTiles(hand, jokers, ordinaryJokers, jokerSubstitutes)
  const { unrestricted, limited, limitedTiles } = wildcardCounts(hand, jokers, ordinaryJokers, jokerSubstitutes)
  // 推精大七对：门前清四刻一将；有副露时仅当副露全是刻子/杠（吃、风杠不算）才判定。
  if (options.bigSevenPairs
    && (exposedMeldCount === 0 || options.exposedTripletMeldCount === exposedMeldCount)
    && canMakeBigSevenPairs(naturals, unrestricted, neededMelds, limited, limitedTiles)) {
    return { pattern: 'bigSevenPairs', fan: 2 }
  }
  return canMakePinghu(naturals, unrestricted, neededMelds, limited, limitedTiles)
    ? { pattern: 'pinghu', fan: 1 }
    : null
}

export function isWinningHand(hand: TileType[], exposedMeldCount: number, jokers: TileType[], ordinaryJokers: TileType[] = [], jokerSubstitutes: TileType[] = [], options: PatternOptions = {}): boolean {
  return evaluateBasePattern(hand, exposedMeldCount, jokers, ordinaryJokers, jokerSubstitutes, options) !== null
}

// ── 番数与收付 ──────────────────────────────────────────────────────

/** 结算底分：H = 底分 × 基础番数（与 JIANAN_RULESET.baseScore 同值）。 */
export const FAN_UNIT = 100

/** 天胡/地胡固定番数：三家各付「底分 × 10」，不叠加庄家/自摸/点炮者翻倍。 */
export const OPENING_WIN_FAN = 10

/**
 * 德国（无精 / 精全部还原）加计：除胡分 ×2 外，另把 5 个底注并入基数一起乘倍数。
 * 1 个底注 = FAN_UNIT（100）原始分；并入基数后随自摸/庄家/博精/德国等倍数一同放大。
 */
export const DEUTSCH_BONUS_UNITS = 5
export const DEUTSCH_BONUS_POINTS = DEUTSCH_BONUS_UNITS * FAN_UNIT

// ── 吉安博精 ─────────────────────────────────────────────────────
/** 胡牌者本局打出的精牌明细。正精 = jokers[0]（指示牌），副精 = jokers[1]（同序下一张）。 */
export interface BoJingResult {
  mainCount: number
  viceCount: number
  /** 4^正精张数 × 2^副精张数（吉安「博一正精×4、博一副精×2」，连乘）。 */
  multiplier: number
}

/** 统计胡牌者弃牌里打出的正/副精张数，算博精倍率。精牌打出后按自身牌面计。 */
export function computeBoJing(discards: readonly TileType[], jokers: readonly TileType[]): BoJingResult {
  const main = jokers[0]
  const vice = jokers[1]
  const mainCount = main ? discards.filter((tile) => tile === main).length : 0
  const viceCount = vice ? discards.filter((tile) => tile === vice).length : 0
  return {
    mainCount,
    viceCount,
    multiplier: (4 ** mainCount) * (2 ** viceCount),
  }
}

export interface ScoreFlags {
  dealer: boolean
  /** 普通点炮时，出铳者是否为庄家；自摸型结算忽略。 */
  discarderIsDealer?: boolean
  selfDraw: boolean
  robbedKong: boolean
  kongBloom: boolean
  tianhu: boolean
  dihu: boolean
}

export interface FanPattern {
  label: string
  multiplier?: number
  points?: number
}

export interface WinSettlement {
  H: number
  dealerPays: number
  nonDealerPays: number
  total: number
  /**
   * 平收番型（天胡/地胡）：未胡三家各付一份，不再按庄/闲身份分档，
   * 也不把点炮者的那一笔翻倍。
   */
  flat?: boolean
  /**
   * 每家固定加计（原始分）：三家各付一份，不参与庄/闲分档、不随点炮者翻倍。
   * 仅作为通用收付能力保留；推精德国加计现已并入基数参与倍数连乘，不再走这里。
   */
  bonusPerPayer?: number
}

export interface FanResult {
  /** 展示番数 = baseFan × 各加计倍数的连乘（与 scoreHand.multiplier 一致）。 */
  fan: number
  /** 基础番数（1/2/4/8），驱动收付表 H。 */
  baseFan: number
  patterns: FanPattern[]
  settlement: WinSettlement
}

/**
 * 胡牌收付表（§7）：无论点炮还是自摸，未胡三家都要支付。
 * H = 底分 × 基础番数。
 */
export function winPayments(
  baseFan: number,
  opts: { winnerIsDealer: boolean; selfDrawStyle: boolean; discarderIsDealer?: boolean },
): WinSettlement {
  const H = FAN_UNIT * baseFan
  if (!opts.winnerIsDealer && !opts.selfDrawStyle) {
    // 三家基础共 4H；点炮者那一笔再翻倍：庄点炮 +2H，闲点炮 +1H。
    return { H, dealerPays: 2 * H, nonDealerPays: H, total: (opts.discarderIsDealer ? 6 : 5) * H }
  }
  if (opts.winnerIsDealer && !opts.selfDrawStyle) {
    return { H, dealerPays: 0, nonDealerPays: 2 * H, total: 8 * H }      // 闲点庄：4H + 2H + 2H
  }
  if (!opts.winnerIsDealer && opts.selfDrawStyle) {
    return { H, dealerPays: 4 * H, nonDealerPays: 2 * H, total: 8 * H }  // 闲自摸/闲抢杠
  }
  return { H, dealerPays: 0, nonDealerPays: 4 * H, total: 12 * H }       // 庄自摸
}

/**
 * 天胡/地胡收付表：未胡三家各付一份「底分 × 10」，合计 3H。
 * 不计庄家 ×2、不计点炮者 ×2，也不叠加自摸/平胡（文档 §3、§7）。
 */
export function openingWinPayments(): WinSettlement {
  const H = FAN_UNIT * OPENING_WIN_FAN
  return { H, dealerPays: H, nonDealerPays: H, total: 3 * H, flat: true }
}

/**
 * 结算详情。天胡/地胡（10 番）：三家各付「底分 × 10」，不计庄家 ×2、不计点炮者 ×2，
 * 也不叠加自摸/平胡（文档 §3、§7）。
 * 其余：抢杠胡与杠上开花均「加计自摸和庄家」，即自摸 ×2 之外再各自 ×2。
 * 若手牌并非可胡牌型返回 null（调用方应已确认胡牌）。
 */
export function scoreFan(
  hand: TileType[],
  exposedMeldCount: number,
  jokers: TileType[],
  flags: ScoreFlags,
  ordinaryJokers: TileType[] = [],
  jokerSubstitutes: TileType[] = [],
  boJing?: BoJingResult,
  deutsch = false,
  patternOptions: PatternOptions = tuijingPatternOptions(),
): FanResult | null {
  if (flags.tianhu || flags.dihu) {
    const label = flags.tianhu ? '天胡' : '地胡'
    return {
      fan: OPENING_WIN_FAN,
      baseFan: OPENING_WIN_FAN,
      patterns: [{ label, multiplier: OPENING_WIN_FAN }],
      settlement: openingWinPayments(),
    }
  }
  const base = evaluateBasePattern(hand, exposedMeldCount, jokers, ordinaryJokers, jokerSubstitutes, patternOptions)
  if (!base) return null
  // 吉安推精：德国（无精或精全部还原）把 +5 个底注并入基数，随后一起参与所有倍数连乘。
  const deutschMultiplier = deutsch ? 2 : 1
  const baseFan = base.fan + (deutsch ? DEUTSCH_BONUS_UNITS : 0)
  let fan = baseFan
  const patterns: FanPattern[] = [{ label: PATTERN_LABELS[base.pattern], multiplier: base.fan }]
  if (deutsch) patterns.push({ label: `德国 +${DEUTSCH_BONUS_UNITS} 底注（并入基数）` })
  const selfDrawStyle = flags.selfDraw || flags.robbedKong || flags.kongBloom
  if (selfDrawStyle) {
    fan *= 2
    patterns.push({ label: '自摸', multiplier: 2 })
  }
  if (flags.robbedKong) {
    fan *= 2
    patterns.push({ label: '抢杠胡', multiplier: 2 })
  }
  if (flags.kongBloom) {
    fan *= 2
    patterns.push({ label: '杠上开花', multiplier: 2 })
  }
  if (flags.dealer) {
    fan *= 2
    patterns.push({ label: '庄家', multiplier: 2 })
  }
  // 吉安博精：胡牌者每打出一张正精 ×4、副精 ×2，连乘。作用于展示番数与每家收付。
  const boJingMultiplier = boJing?.multiplier ?? 1
  if (boJingMultiplier > 1) {
    fan *= boJingMultiplier
    patterns.push({ label: `博精 正精${boJing!.mainCount}·副精${boJing!.viceCount}`, multiplier: boJingMultiplier })
  }
  // 吉安推精：德国胡分 ×2；+5 底注已并入基数，与自摸、庄家、抢杠、杠上开花、博精及德国 ×2 一起连乘。
  if (deutsch) {
    fan *= deutschMultiplier
    patterns.push({ label: '德国', multiplier: deutschMultiplier })
  }
  const settlement = winPayments(baseFan * boJingMultiplier * deutschMultiplier, {
    winnerIsDealer: flags.dealer,
    selfDrawStyle,
    discarderIsDealer: flags.discarderIsDealer,
  })
  return {
    fan,
    baseFan: base.fan,
    patterns,
    settlement,
  }
}

// ── 听牌 ─────────────────────────────────────────────────────────

const waitingTilesCache = new Map<string, TileType[]>()

/** 列出补入后能胡的牌（34 种候选；癞子面也可是听口，因为会增加癞子数）。 */
export function waitingTiles(hand: TileType[], exposedMeldCount: number, jokers: TileType[], jokerSubstitutes: TileType[] = ['white'], options: PatternOptions = {}): TileType[] {
  const cacheKey = `${exposedMeldCount}|${sortedTilesKey(jokers)}|${sortedTilesKey(jokerSubstitutes)}|${options.bigSevenPairs ? 1 : 0}:${options.exposedTripletMeldCount ?? 'x'}|${sortedTilesKey(hand)}`
  const cached = waitingTilesCache.get(cacheKey)
  if (cached) return cached
  const waits = TILE_TYPES.filter((tile) => isWinningHand([...hand, tile], exposedMeldCount, jokers, [], jokerSubstitutes, options))
  if (waitingTilesCache.size >= 50_000) waitingTilesCache.clear()
  waitingTilesCache.set(cacheKey, waits)
  return waits
}

/**
 * 听任意：覆盖所有尚可能摸入的牌面；手中已占满四张的牌面无需再等待第五张。
 * 产品规则（2026-10 确认）：吉安麻将听任意**只能自摸**——点炮胡（含地胡）与抢杠胡
 * 均不成立，只有摸牌成胡可胡（杠上开花属自摸，保留）。后端 JiananLegacyRuleSet.is_any_wait
 * 同一口径（manager.find_claims / can_rob_kong 封锁）。
 */
export function isAnyWait(hand: TileType[], exposedMeldCount: number, jokers: TileType[], jokerSubstitutes: TileType[] = ['white'], options: PatternOptions = {}): boolean {
  return coversAllDraws(waitingTiles(hand, exposedMeldCount, jokers, jokerSubstitutes, options), hand)
}

/** 只排除本家已持有四张的牌面，不能用牌河耗尽把普通窄听变成任意听。 */
export function coversAllDraws(waits: readonly TileType[], ownedTiles: readonly TileType[] = []): boolean {
  return waits.length > 0 && TILE_TYPES.every(tile => waits.includes(tile) || ownedTiles.filter(t => t === tile).length >= 4)
}

/** 点炮胡（吃胡）：手牌补入弃牌成胡，且非听任意——听任意只能自摸，不提供吃胡。 */
export function canWinOnDiscard(
  hand: TileType[],
  tile: TileType,
  exposedMeldCount: number,
  jokers: TileType[],
  ordinaryJokers: TileType[] = [],
  jokerSubstitutes: TileType[] = ['white'],
  options: PatternOptions = {},
): boolean {
  if (!isWinningHand([...hand, tile], exposedMeldCount, jokers, ordinaryJokers, jokerSubstitutes, options)) return false
  return !isAnyWait(hand, exposedMeldCount, jokers, jokerSubstitutes, options)
}

// ── 吃 / 碰 / 杠 合法性 ──────────────────────────────────────────────

/**
 * 可用于吃/碰的牌张计数：精牌不能吃、不能碰——打出的牌是精时返回 0；
 * 手牌里的精牌也不当普通牌面凑吃碰（只计非精实牌）。
 */
function nonJokerMatchCount(hand: TileType[], tile: TileType, jokers: readonly TileType[]): number {
  if (jokers.includes(tile)) return 0
  return hand.filter((item) => item === tile && !jokers.includes(item)).length
}

/** 碰：手中至少两张非精实牌与该弃牌相同；打出的牌是精或需用精凑数时都不能碰。 */
export function canPeng(hand: TileType[], tile: TileType, jokers: TileType[]): boolean {
  return nonJokerMatchCount(hand, tile, jokers) >= 2
}

export interface ChiMeld {
  kind: 'sequence' | 'wind' | 'dragon'
  tiles: TileType[]
}

export interface ChiOptions {
  /** 保留旧口径（精牌按普通牌面参与吃）；吉安/推精默认禁止精牌吃。 */
  allowJokers?: boolean
}

/**
 * 吃：返回含被弃牌的具体吃面子（仅下家可吃，判定由回合层负责）。
 * 数牌顺子窗口 / 乱风吃（任意 3 种不同风）/ 箭牌吃（中发白）。吃面子为落地牌，
 * 精牌不能吃：打出的精牌不能吃，手牌里的精牌也不能当普通牌面凑吃。
 */
export function canChi(hand: TileType[], tile: TileType, jokers: TileType[], options: ChiOptions = {}): ChiMeld[] {
  const count = (item: TileType) => options.allowJokers
    ? matchingCount(hand, item)
    : nonJokerMatchCount(hand, item, jokers)
  if (!options.allowJokers && jokers.includes(tile)) return []
  const results: ChiMeld[] = []
  const suited = /^([mps])([1-9])$/.exec(tile)
  if (suited) {
    const rank = Number(suited[2])
    for (let start = Math.max(1, rank - 2); start <= Math.min(7, rank); start += 1) {
      const meld = Array.from({ length: 3 }, (_, index) => `${suited[1]}${start + index}` as TileType)
      const companions = meld.filter((item) => item !== tile)
      if (companions.every((item) => count(item) >= 1)) {
        results.push({ kind: 'sequence', tiles: meld })
      }
    }
  } else if (WIND_CYCLE.includes(tile)) {
    const others = WIND_CYCLE.filter((wind) => wind !== tile)
    for (let a = 0; a < others.length; a += 1) {
      for (let b = a + 1; b < others.length; b += 1) {
        if (count(others[a]) >= 1 && count(others[b]) >= 1) {
          results.push({ kind: 'wind', tiles: [tile, others[a], others[b]] })
        }
      }
    }
  } else if (DRAGONS.includes(tile)) {
    const others = DRAGONS.filter((dragon) => dragon !== tile)
    if (others.every((dragon) => count(dragon) >= 1)) {
      results.push({ kind: 'dragon', tiles: [...DRAGONS] })
    }
  }
  return results
}

/** 暗杠候选：4 张相同的牌；精牌在此按自身牌面作为普通牌使用。 */
export function concealedKongs(hand: TileType[], _jokers: TileType[]): TileType[] {
  return TILE_TYPES.filter((tile) => matchingCount(hand, tile) === 4)
}

export function canRobKong(hand: TileType[], kongTile: TileType, exposedMeldCount: number, jokers: TileType[], jokerSubstitutes: TileType[] = [], options: PatternOptions = {}): boolean {
  const allJokers = effectiveJokers(jokers, jokerSubstitutes)
  if (!isWinningHand(
    [...hand, kongTile],
    exposedMeldCount,
    jokers,
    allJokers.includes(kongTile) ? [kongTile] : [],
    jokerSubstitutes,
    options,
  )) return false
  // 听任意只能自摸：抢杠胡一并不提供（与后端 JiananLegacyRuleSet.can_rob_kong 同口径）。
  // 推精本来就没有白板替身，不再把空 jokerSubstitutes 兜底成 ['white']。
  return !isAnyWait(hand, exposedMeldCount, jokers, jokerSubstitutes, options)
}

/**
 * Adapter used by the core engine. The legacy Jianan implementation keeps its
 * explicit joker arguments for backwards compatibility, while the ruleset
 * boundary carries them in a context object.
 */
export const JIANAN_RULESET: RuleSet = {
  id: 'jianan-legacy',
  baseScore: FAN_UNIT,
  flow: {
    mode: 'single-win',
    continueAfterWin: false,
    allowMultipleWinners: false,
  },
  win: {
    isWinningHand: (tiles, exposedMeldCount = 0, context?: RuleEvaluationContext) => (
      isWinningHand(
        tiles,
        exposedMeldCount,
        [...(context?.jokers ?? [])],
        [...(context?.ordinaryJokers ?? [])],
        [...(context?.jokerSubstitutes ?? ['white'])],
        tuijingPatternOptions(context?.exposedTripletMeldCount),
      )
    ),
    waitingTiles: (tiles, exposedMeldCount = 0, context?: RuleEvaluationContext) => (
      waitingTiles(
        tiles,
        exposedMeldCount,
        [...(context?.jokers ?? [])],
        [...(context?.jokerSubstitutes ?? ['white'])],
        tuijingPatternOptions(context?.exposedTripletMeldCount),
      )
    ),
    canRobKong: (tiles, kongTile, exposedMeldCount = 0, context?: RuleEvaluationContext) => (
      canRobKong(
        tiles,
        kongTile,
        exposedMeldCount,
        [...(context?.jokers ?? [])],
        [...(context?.jokerSubstitutes ?? ['white'])],
        tuijingPatternOptions(context?.exposedTripletMeldCount),
      )
    ),
    concealedKongs: (tiles) => concealedKongs(tiles, []),
    evaluatePattern: (tiles, exposedMeldCount, context?: RuleEvaluationContext) => (
      evaluateBasePattern(
        tiles,
        exposedMeldCount,
        [...(context?.jokers ?? [])],
        [...(context?.ordinaryJokers ?? [])],
        [...(context?.jokerSubstitutes ?? ['white'])],
        tuijingPatternOptions(context?.exposedTripletMeldCount),
      )
    ),
  },
  fan: {
    scoreFan: (tiles, exposedMeldCount, flags, context?: RuleEvaluationContext) => scoreFan(
      tiles,
      exposedMeldCount,
      [...(context?.jokers ?? [])],
      flags,
      [...(context?.ordinaryJokers ?? [])],
      [...(context?.jokerSubstitutes ?? ['white'])],
      context?.boJing
        ? { mainCount: context.boJing.mainCount, viceCount: context.boJing.viceCount, multiplier: context.boJing.multiplier }
        : undefined,
      context?.tuijingDeutsch ?? false,
      tuijingPatternOptions(context?.exposedTripletMeldCount),
    ),
  },
  score: {
    applyKongScore: (players, kongPlayerIndex, type, fromIndex = null) => {
      // 明杠（点杠）与补杠同口径：由放杠者（点杠者，或碰牌时打出这张牌的那家）单独出
      // 3 个底分（原始 300），其余两家不出。
      if (type === 'discard' || type === 'added') {
        const payer = fromIndex
        if (
          typeof payer !== 'number'
          || !Number.isInteger(payer)
          || payer === kongPlayerIndex
          || !players[payer]
          || !players[kongPlayerIndex]
        ) return []
        const payment = 300
        players[payer].score -= payment
        players[kongPlayerIndex].score += payment
        return [
          { playerIndex: kongPlayerIndex, amount: payment },
          { playerIndex: payer, amount: -payment },
        ]
      }
      // 暗杠：其余三家每家出 2 个底分（原始 200）。
      const payers = players.map((_, index) => index).filter((index) => index !== kongPlayerIndex)
      const payment = 200
      const validPayers = payers.filter((index): index is number => Number.isInteger(index) && index !== kongPlayerIndex)
      validPayers.forEach((index) => {
        players[index].score -= payment
        players[kongPlayerIndex].score += payment
      })
      return [
        { playerIndex: kongPlayerIndex, amount: payment * validPayers.length },
        ...validPayers.map((playerIndex) => ({ playerIndex, amount: -payment })),
      ].filter(({ amount }) => amount !== 0)
    },
    applyWinSettlement: (players, winnerIndex, settlement, dealerIndex, sourceIndex = null) => {
      let total = 0
      players.forEach((player, index) => {
        if (index === winnerIndex) return
        const basePayment = index === dealerIndex ? settlement.dealerPays : settlement.nonDealerPays
        // 平收番型（天胡/地胡）：点炮者的那一笔不翻倍。
        // bonusPerPayer 是通用固定加计：三家各加一份，不参与点炮翻倍。
        const payment = (!settlement.flat && index === sourceIndex ? basePayment * 2 : basePayment)
          + (settlement.bonusPerPayer ?? 0)
        if (payment <= 0) return
        player.score -= payment
        total += payment
      })
      players[winnerIndex].score += total
      return total
    },
  },
  extension: {
    patternProviders: [],
    settlementHooks: [],
  },
}
