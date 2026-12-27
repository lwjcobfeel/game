// 四赛区闯关进度（吉安 → 江西 → 全国 → 世界）：
// - 每季 12 支队伍（市级 13 支：本家 + 12 位吉安角色）：每桌 4 人，对手被打光就换下一位，最后 3 人（本家 + 2 对手）决赛按场均净收益排名；
// - 前 2 名晋级上一级（另一位前 2 名作为种子随行）；世界赛前 2 名卫冕、每季重抽 10 国；
// - 决赛 3/4 名：市/省/国 留在本赛区新一季，世界赛降回全国；
// - 中途破产：市级重开、其余降一级；降级后按起始资金（1000 元）重发；
// - 已到达（打通过）的赛区可在大厅赛区路线切回去重打（按该赛区重开新一季、起始资金重发，解锁/图鉴/成就保留）；
// - 角色解锁：初始解锁吉安 13 个；其余角色击败解锁，也可用「角色解锁金」购买已到达赛区的图鉴角色；
//   角色解锁金来自赛季/赛区结算：把本季总资产（余额 + 存入）超出起始资金的部分结转进来（当前赛季资金只用于打牌）。
// - 全国 34 / 世界 30 随机抽 10 位，抽签结果（rivalPool）保存在进度里，读档/回放不重新洗牌。
import {
  CHARACTERS_BY_REGION,
  CHINA_CHARACTERS,
  DEFAULT_CHARACTER,
  INITIAL_UNLOCKED_CHARACTER_IDS,
  JIAN_CHARACTERS,
  JIANGXI_CHARACTERS,
  REGION_IDS,
  REGIONS,
  WORLD_CHARACTERS,
  canonicalCharacterName,
  characterById,
  characterByName,
  rivalCharactersForRegion,
  type RegionId,
  type TableCharacter,
} from './tableCharacters'
import { startingBalance } from './tableMoney'

export interface RegionProgression {
  /** 当前所在赛区 */
  region: RegionId
  /** 第几季（每进入一个新赛季 +1，用于展示与防重复结算） */
  season: number
  /** 各赛区的随行种子角色 id（上届同区前二，从该赛区晋级时确定；降级回去沿用上次种子） */
  seeds: Partial<Record<RegionId, string>>
  /** 本赛季对手姓名（按出场顺序，不含本家）：市级 12 位、其余 11 位 */
  rivalPool: string[]
  /** 到达过的最高赛区 */
  highestRegion: RegionId
  /** 到达过的赛区（用于图鉴购买权限与展示） */
  unlockedRegions: RegionId[]
  /** 各赛区夺冠次数 */
  championships: Record<RegionId, number>
  /** 解锁（可作为本家角色选用）的角色 id */
  unlockedCharacters: string[]
  /** 角色解锁金（元）：赛季/赛区结算时由本季超出起始资金的结余结转而来，专用于图鉴解锁角色（不参与当前赛季打牌） */
  unlockFunds: number
  /** 成就：成就 id → 解锁时间戳（只增不减） */
  achievements: Record<string, number>
  /** 排行榜退出开关（默认参与） */
  leaderboardOptOut: boolean
  /** 是否曾降级 */
  relegatedEver: boolean
  /** 降级后是否又打回过世界赛 */
  returnedAfterRelegation: boolean
  /** 最近一季的最终赛区排名快照（晋级/留级/降级结算时写入；旧存档为 null） */
  lastSeason: SeasonFinalSnapshot | null
  /** 四赛区各自最近一次完赛的最终排名快照（重复赛程结算时覆盖为最新；旧档由 lastSeason 迁移） */
  regionFinals: Partial<Record<RegionId, SeasonFinalSnapshot>>
}

export type RandomSource = () => number

export type SeasonFinalRowState = 'finalist' | 'defeated' | 'unused'

/** 最终赛区排名的一行：决赛四强按决赛名次，其后是本赛季已淘汰对手（按场均净收益递减排 5 名起）。 */
export interface SeasonFinalStanding {
  /** 决赛四强 1–4 名；已淘汰对手从 5 名起顺延；未上场为 null */
  rank: number | null
  name: string
  isHuman: boolean
  state: SeasonFinalRowState
  /** 桌上余额（元）；已淘汰者为出局当局结算余额（可为负） */
  balance: number | null
  /** 存入（元） */
  banked: number | null
  /** 总资产 = 余额 + 存入（元） */
  total: number | null
  /** 本赛季出场局数 */
  rounds: number | null
  /** 场均净收益 =（总资产 − 起始资金）÷ 出场局数（元/局） */
  averageNet: number | null
  /** 是否在前 2 名晋级 / 卫冕区 */
  inPromotionZone: boolean
}

/** 刚结束的一季的最终赛区排名快照（随进度保存，晋级结算后与大厅都能回看）。 */
export interface SeasonFinalSnapshot {
  /** 刚结束的赛季所在赛区 */
  region: RegionId
  /** 刚结束的赛季（第几季） */
  season: number
  /** 新赛季将进入的赛区 */
  nextRegion: RegionId
  transition: SeasonTransition
  /** 本家决赛名次（1–4） */
  humanRank: number
  champion: boolean
  /** 结束时间（毫秒时间戳） */
  at: number
  standings: SeasonFinalStanding[]
}

const CHAMPIONSHIP_ZERO: Record<RegionId, number> = { jian: 0, jiangxi: 0, china: 0, world: 0 }

/** 图鉴角色解锁价格（1 元场）：省级 25 / 全国 40 / 世界 60 元。 */
export const CHARACTER_UNLOCK_PRICE: Record<RegionId, number> = {
  jian: 0,
  jiangxi: 25,
  china: 40,
  world: 60,
}

/** 中途破产（或市级强制重开）后落入的赛区：市级留级重开，其余降一级。 */
export const RELEGATION_TARGET: Record<RegionId, RegionId> = {
  jian: 'jian',
  jiangxi: 'jian',
  china: 'jiangxi',
  world: 'china',
}

export function relegationTargetOf(region: RegionId): RegionId {
  return RELEGATION_TARGET[region] ?? 'jian'
}

export function unlockPriceFor(characterId: string): number {
  const character = characterById(characterId)
  if (!character || character.region === 'jian') return 0
  return CHARACTER_UNLOCK_PRICE[character.region]
}

function shuffle<T>(list: readonly T[], random: RandomSource): T[] {
  const result = [...list]
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1))
    ;[result[i], result[j]] = [result[j], result[i]]
  }
  return result
}

function sample<T>(list: readonly T[], count: number, random: RandomSource): T[] {
  return shuffle(list, random).slice(0, Math.max(0, count))
}

function tierOfName(name: string): number {
  return characterByName(name)?.tier ?? 2
}

/** 稳定排序：按档位从温和到凶悍（同档保持原相对顺序）。 */
function sortByTier(names: readonly string[]): string[] {
  return names
    .map((name, index) => ({ name, index, tier: tierOfName(name) }))
    .sort((a, b) => a.tier - b.tier || a.index - b.index)
    .map((item) => item.name)
}

function humanNameOf(characterId: string | undefined | null): string {
  return characterById(characterId)?.name ?? DEFAULT_CHARACTER.name
}

function fallbackSeedForRegion(region: RegionId, humanName: string): string {
  // 没有历史种子时：从下一级赛区的角色里挑一位档位最高的当随行种子（避开本家同名）。
  const source = region === 'jiangxi'
    ? JIAN_CHARACTERS
    : region === 'china'
      ? JIANGXI_CHARACTERS
      : CHARACTERS_BY_REGION.china
  const candidates = [...source].filter((item) => item.name !== humanName).sort((a, b) => b.tier - a.tier || a.id.localeCompare(b.id))
  return candidates[0]?.id ?? ''
}

/**
 * 生成某赛区本赛季的对手名单（按出场顺序，不含本家）：
 * - 吉安：13 个吉安角色里除本家外的 12 位；
 * - 江西：10 个地市角色 + 吉安种子（共 11 位；若与本家/种子重合自动从吉安角色补位）；
 * - 全国 / 世界：34 / 30 个角色里随机抽 10 位 + 上级种子（同样自动去重补位）。
 */
export function buildSeasonRivals(params: {
  region: RegionId
  humanCharacterId: string
  seedCharacterId?: string | null
  random?: RandomSource
}): string[] {
  const random = params.random ?? Math.random
  const humanName = humanNameOf(params.humanCharacterId)
  if (params.region === 'jian') {
    return sortByTier(JIAN_CHARACTERS.filter((item) => item.name !== humanName).map((item) => item.name)).slice(0, 12)
  }
  const seed = characterById(params.seedCharacterId ?? '') ?? null
  const seedName = seed && seed.name !== humanName ? seed.name : ''
  const seedIncluded = Boolean(seedName)
  const baseNames: string[] = []
  if (params.region === 'jiangxi') {
    const cities = rivalCharactersForRegion('jiangxi').map((item) => item.name).filter((name) => name !== humanName)
    baseNames.push(...cities)
    if (seedIncluded) baseNames.unshift(seedName)
    const unique = [...new Set(baseNames)]
    if (unique.length < 11) {
      const fillers = JIAN_CHARACTERS
        .map((item) => item.name)
        .filter((name) => name !== humanName && !unique.includes(name))
      unique.push(...fillers.slice(0, 11 - unique.length))
    }
    return sortByTier(unique.slice(0, 11))
  }
  const pool = (params.region === 'china' ? CHINA_CHARACTERS : WORLD_CHARACTERS)
    .map((item) => item.name)
    .filter((name) => name !== humanName && name !== seedName)
  const available = [...new Set(pool)]
  const drawCount = seedIncluded ? 10 : 11
  const drawn = sample(available, drawCount, random)
  const combined = [...(seedIncluded ? [seedName] : []), ...drawn]
  if (combined.length < 11) {
    for (const name of available) {
      if (combined.length >= 11) break
      if (!combined.includes(name)) combined.push(name)
    }
  }
  return sortByTier(combined.slice(0, 11))
}

function sanitizeSeeds(raw: unknown): Partial<Record<RegionId, string>> {
  const result: Partial<Record<RegionId, string>> = {}
  if (!raw || typeof raw !== 'object') return result
  for (const region of REGION_IDS) {
    const value = (raw as Record<string, unknown>)[region]
    if (typeof value === 'string' && characterById(value)) result[region] = value
  }
  return result
}

function sanitizeChampionships(raw: unknown): Record<RegionId, number> {
  const result = { ...CHAMPIONSHIP_ZERO }
  if (!raw || typeof raw !== 'object') return result
  for (const region of REGION_IDS) {
    const numeric = Number((raw as Record<string, unknown>)[region])
    result[region] = Number.isFinite(numeric) ? Math.min(100000, Math.max(0, Math.floor(numeric))) : 0
  }
  return result
}

function sanitizeAchievements(raw: unknown): Record<string, number> {
  const result: Record<string, number> = {}
  if (!raw || typeof raw !== 'object') return result
  for (const [id, ts] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^[a-z0-9-]{2,40}$/.test(id)) continue
    const numeric = Number(ts)
    if (!Number.isFinite(numeric) || numeric < 0) continue
    result[id] = Math.min(9e12, Math.max(0, Math.round(numeric)))
    if (Object.keys(result).length >= 80) break
  }
  return result
}

const SEASON_TRANSITIONS: readonly SeasonTransition[] = [
  'promoted', 'stayed', 'world-champion', 'world-defended', 'world-relegated', 'relegated',
]
const SEASON_FINAL_STATES: readonly SeasonFinalRowState[] = ['finalist', 'defeated', 'unused']
const MAX_SEASON_FINAL_ROWS = 20

function asSignedInt(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return null
  return Math.min(1e9, Math.max(-1e9, Math.round(numeric)))
}

function asNonNegativeInt(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return null
  return Math.min(1e9, Math.max(0, Math.round(numeric)))
}

function asAverageNet(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return null
  return Math.min(1e9, Math.max(-1e9, Math.round(numeric * 100) / 100))
}

function sanitizeSeasonFinalRow(raw: unknown): SeasonFinalStanding | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const source = raw as Record<string, unknown>
  const name = canonicalCharacterName(typeof source.name === 'string' ? source.name : '')
  if (!name || !characterByName(name)) return null
  const state = SEASON_FINAL_STATES.includes(source.state as SeasonFinalRowState)
    ? source.state as SeasonFinalRowState
    : null
  if (!state) return null
  const rankRaw = source.rank === null || source.rank === undefined ? null : Number(source.rank)
  let rank: number | null = null
  if (rankRaw !== null && Number.isFinite(rankRaw)) {
    const rounded = Math.floor(rankRaw)
    if (state === 'finalist') rank = rounded >= 1 && rounded <= 4 ? rounded : null
    else if (state === 'defeated') rank = rounded >= 1 && rounded <= MAX_SEASON_FINAL_ROWS ? rounded : null
  }
  if (state === 'finalist' && rank === null) return null
  return {
    rank,
    name,
    isHuman: source.isHuman === true,
    state,
    balance: asSignedInt(source.balance),
    banked: asNonNegativeInt(source.banked),
    total: asSignedInt(source.total),
    rounds: asNonNegativeInt(source.rounds),
    averageNet: asAverageNet(source.averageNet),
    inPromotionZone: state === 'finalist' && rank !== null && rank <= 2,
  }
}

/** 规范化存档里的最终赛区排名快照：非法/缺字段/旧档一律返回 null，不抛错。 */
export function normalizeLastSeason(raw: unknown): SeasonFinalSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const source = raw as Record<string, unknown>
  if (!REGION_IDS.includes(source.region as RegionId)) return null
  if (!REGION_IDS.includes(source.nextRegion as RegionId)) return null
  if (!SEASON_TRANSITIONS.includes(source.transition as SeasonTransition)) return null
  const seasonRaw = Number(source.season)
  const season = Number.isFinite(seasonRaw) && seasonRaw >= 1 ? Math.min(99999, Math.floor(seasonRaw)) : 0
  if (!season) return null
  const rankRaw = Number(source.humanRank)
  const humanRank = Number.isFinite(rankRaw) ? Math.floor(rankRaw) : 0
  if (humanRank < 1 || humanRank > 4) return null
  const atRaw = Number(source.at)
  const at = Number.isFinite(atRaw) && atRaw >= 0 ? Math.min(9e12, Math.round(atRaw)) : 0
  if (!Array.isArray(source.standings)) return null
  const seen = new Set<string>()
  const standings: SeasonFinalStanding[] = []
  for (const item of source.standings) {
    const row = sanitizeSeasonFinalRow(item)
    if (!row || seen.has(row.name)) continue
    seen.add(row.name)
    standings.push(row)
    if (standings.length >= MAX_SEASON_FINAL_ROWS) break
  }
  if (!standings.length || !standings.some((row) => row.isHuman)) return null
  const order: Record<SeasonFinalRowState, number> = { finalist: 0, defeated: 1, unused: 2 }
  standings.sort((a, b) => (
    order[a.state] - order[b.state]
    || (a.rank ?? 99) - (b.rank ?? 99)
    || (b.averageNet ?? -Infinity) - (a.averageNet ?? -Infinity)
  ))
  return {
    region: source.region as RegionId,
    season,
    nextRegion: source.nextRegion as RegionId,
    transition: source.transition as SeasonTransition,
    humanRank,
    champion: source.champion === true,
    at,
    standings,
  }
}

/** 四赛区最终排名字典清洗：键必须是赛区 id 且与快照 region 一致；旧档缺省时由 lastSeason 迁移补齐。 */
export function normalizeRegionFinals(
  raw: unknown,
  legacyLastSeason: SeasonFinalSnapshot | null = null,
): Partial<Record<RegionId, SeasonFinalSnapshot>> {
  const result: Partial<Record<RegionId, SeasonFinalSnapshot>> = {}
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const source = raw as Record<string, unknown>
    for (const regionId of REGION_IDS) {
      const snapshot = normalizeLastSeason(source[regionId])
      if (snapshot && snapshot.region === regionId) result[regionId] = snapshot
    }
  }
  if (legacyLastSeason && !result[legacyLastSeason.region]) {
    result[legacyLastSeason.region] = legacyLastSeason
  }
  return result
}

export interface SeasonFinalInputStanding {
  name: string
  isHuman?: boolean
  rank: number
  balance?: number
  banked?: number
  total?: number
  rounds?: number
  averageNet?: number | null
}

export interface SeasonFinalInputEliminated {
  name?: string
  total?: number
  balance?: number
  banked?: number
  rounds?: number
}

function resolvedMoney(balance: number | null, banked: number | null, total: number | null): number | null {
  if (total !== null) return total
  if (balance !== null && banked !== null) return asSignedInt(balance + banked)
  return null
}

/**
 * 生成刚结束的一季最终赛区排名快照（在 finishRegionSeason 里调用）：
 * - 决赛四强按 standings 里的决赛名次排 1–4 名（前 2 名在晋级/卫冕区）；
 * - 已淘汰对手按场均净收益从高到低排 5 名起（无局数记在最后）；
 * - 还没上场的对手列在末尾（正常打完不会出现）。
 */
export function buildSeasonFinalSnapshot(params: {
  progression: RegionProgression
  outcome: Pick<SeasonOutcome, 'fromRegion' | 'region' | 'transition' | 'champion' | 'rank'>
  standings: readonly SeasonFinalInputStanding[]
  eliminated?: readonly SeasonFinalInputEliminated[]
  /** 本赛季对手池（默认取 progression.rivalPool） */
  pool?: readonly string[]
  at?: number
}): SeasonFinalSnapshot {
  const baseline = startingBalance()
  const seen = new Set<string>()
  const finalists: SeasonFinalStanding[] = []
  const finalistInputs = [...params.standings]
    .map((item) => ({ item, rank: Math.floor(Number(item.rank)) }))
    .filter(({ rank }) => Number.isFinite(rank) && rank >= 1 && rank <= 4)
    .sort((a, b) => a.rank - b.rank)
  for (const { item, rank } of finalistInputs) {
    const name = canonicalCharacterName(typeof item.name === 'string' ? item.name : '')
    if (!characterByName(name) || seen.has(name)) continue
    seen.add(name)
    const balance = asSignedInt(item.balance)
    const banked = asNonNegativeInt(item.banked)
    const rounds = asNonNegativeInt(item.rounds)
    const total = resolvedMoney(balance, banked, asSignedInt(item.total))
    let averageNet = asAverageNet(item.averageNet)
    if (averageNet === null && total !== null && rounds !== null) {
      averageNet = asAverageNet((total - baseline) / Math.max(1, rounds))
    }
    finalists.push({
      rank,
      name,
      isHuman: item.isHuman === true,
      state: 'finalist',
      balance,
      banked,
      total,
      rounds,
      averageNet,
      inPromotionZone: rank <= 2,
    })
  }

  const eliminated: SeasonFinalStanding[] = []
  for (const item of params.eliminated ?? []) {
    const name = canonicalCharacterName(typeof item.name === 'string' ? item.name : '')
    if (!name || !characterByName(name) || seen.has(name)) continue
    seen.add(name)
    const balance = asSignedInt(item.balance)
    const banked = asNonNegativeInt(item.banked)
    const rounds = asNonNegativeInt(item.rounds)
    const total = resolvedMoney(balance, banked, asSignedInt(item.total))
    const averageNet = total !== null && rounds !== null
      ? asAverageNet((total - baseline) / Math.max(1, rounds))
      : null
    eliminated.push({
      rank: null,
      name,
      isHuman: false,
      state: 'defeated',
      balance,
      banked,
      total,
      rounds,
      averageNet,
      inPromotionZone: false,
    })
  }
  eliminated.sort((a, b) => {
    if (a.averageNet === null && b.averageNet === null) return (b.total ?? -1e9) - (a.total ?? -1e9)
    if (a.averageNet === null) return 1
    if (b.averageNet === null) return -1
    return b.averageNet - a.averageNet || (b.total ?? 0) - (a.total ?? 0) || a.name.localeCompare(b.name)
  })
  let nextRank = finalists.reduce((max, row) => Math.max(max, row.rank ?? 0), 0)
  for (const row of eliminated) row.rank = ++nextRank

  const pool = params.pool ?? params.progression.rivalPool
  const unused: SeasonFinalStanding[] = []
  for (const rawName of pool) {
    const name = canonicalCharacterName(typeof rawName === 'string' ? rawName : '')
    if (!name || !characterByName(name) || seen.has(name)) continue
    seen.add(name)
    unused.push({
      rank: null,
      name,
      isHuman: false,
      state: 'unused',
      balance: null,
      banked: null,
      total: null,
      rounds: null,
      averageNet: null,
      inPromotionZone: false,
    })
  }

  return {
    region: params.outcome.fromRegion,
    season: Math.max(1, Math.floor(Number(params.progression.season) || 1)),
    nextRegion: params.outcome.region,
    transition: params.outcome.transition,
    humanRank: params.outcome.rank,
    champion: params.outcome.champion,
    at: params.at ?? Date.now(),
    standings: [...finalists, ...eliminated, ...unused].slice(0, MAX_SEASON_FINAL_ROWS),
  }
}

/** 默认进度：吉安赛区、初始解锁吉安 13 个角色。 */
export function defaultProgression(humanCharacterId = '', random: RandomSource = Math.random): RegionProgression {
  return {
    region: 'jian',
    season: 1,
    seeds: {},
    rivalPool: buildSeasonRivals({ region: 'jian', humanCharacterId, random }),
    highestRegion: 'jian',
    unlockedRegions: ['jian'],
    championships: { ...CHAMPIONSHIP_ZERO },
    unlockedCharacters: [...INITIAL_UNLOCKED_CHARACTER_IDS],
    unlockFunds: 0,
    achievements: {},
    leaderboardOptOut: false,
    relegatedEver: false,
    returnedAfterRelegation: false,
    lastSeason: null,
    regionFinals: {},
  }
}

/** 规范化 / 兼容旧存档：没有进度字段时按吉安赛区新进度处理（保留已解锁的吉安角色）。 */
export function normalizeProgression(
  raw: unknown,
  options: { characterId?: string; clears?: number; random?: RandomSource } = {},
): RegionProgression {
  const random = options.random ?? Math.random
  const humanCharacterId = options.characterId ?? ''
  const base = defaultProgression(humanCharacterId, random)
  if (!raw || typeof raw !== 'object') {
    const clears = Math.max(0, Math.floor(Number(options.clears) || 0))
    return { ...base, championships: { ...base.championships, jian: clears } }
  }
  const source = raw as Partial<RegionProgression> & Record<string, unknown>
  const region = REGION_IDS.includes(source.region as RegionId) ? source.region as RegionId : base.region
  const highestCandidate = REGION_IDS.includes(source.highestRegion as RegionId) ? source.highestRegion as RegionId : region
  const highestRegion = REGION_IDS.indexOf(highestCandidate) >= REGION_IDS.indexOf(region) ? highestCandidate : region
  const unlockedRegions = new Set<RegionId>(['jian'])
  if (Array.isArray(source.unlockedRegions)) {
    for (const value of source.unlockedRegions) {
      if (REGION_IDS.includes(value as RegionId)) unlockedRegions.add(value as RegionId)
    }
  }
  // 到达过的赛区按最高赛区补齐：当前赛区与最高赛区之间的所有赛区都算到达过。
  const highestRank = REGION_IDS.indexOf(highestRegion)
  for (const regionId of REGION_IDS) {
    if (REGION_IDS.indexOf(regionId) <= highestRank) unlockedRegions.add(regionId)
  }
  unlockedRegions.add(region)
  const seeds = sanitizeSeeds(source.seeds)
  // 当前赛区非市级时确保有种子（老数据缺省时补一个下级代表）
  if (region !== 'jian' && !seeds[region]) {
    seeds[region] = fallbackSeedForRegion(region, humanNameOf(humanCharacterId))
  }
  const unlockedSet = new Set<string>([...INITIAL_UNLOCKED_CHARACTER_IDS])
  if (Array.isArray(source.unlockedCharacters)) {
    for (const id of source.unlockedCharacters) {
      if (typeof id === 'string' && characterById(id)) unlockedSet.add(id)
    }
  }
  if (humanCharacterId && characterById(humanCharacterId)) unlockedSet.add(humanCharacterId)
  const rawPool = Array.isArray(source.rivalPool)
    ? source.rivalPool
      .filter((name): name is string => typeof name === 'string')
      .map((name) => canonicalCharacterName(name))
      .filter((name) => Boolean(characterByName(name)))
    : []
  const uniquePool = [...new Set(rawPool)]
  const humanName = humanNameOf(humanCharacterId)
  const expectedCount = REGIONS[region].rivalCount
  const validPool = uniquePool.length >= expectedCount && !uniquePool.includes(humanName)
    ? uniquePool.slice(0, expectedCount)
    : buildSeasonRivals({ region, humanCharacterId, seedCharacterId: seeds[region], random })
  const seasonRaw = Number(source.season)
  const lastSeason = normalizeLastSeason(source.lastSeason)
  const unlockFundsRaw = Number(source.unlockFunds)
  const unlockFunds = Number.isFinite(unlockFundsRaw) ? Math.min(1e9, Math.max(0, Math.floor(unlockFundsRaw))) : 0
  return {
    region,
    season: Number.isFinite(seasonRaw) && seasonRaw >= 1 ? Math.min(99999, Math.floor(seasonRaw)) : 1,
    seeds,
    rivalPool: validPool,
    highestRegion,
    unlockedRegions: REGION_IDS.filter((id) => unlockedRegions.has(id)),
    championships: sanitizeChampionships(source.championships),
    unlockedCharacters: Array.from(unlockedSet),
    unlockFunds,
    achievements: sanitizeAchievements(source.achievements),
    leaderboardOptOut: source.leaderboardOptOut === true,
    relegatedEver: source.relegatedEver === true,
    returnedAfterRelegation: source.returnedAfterRelegation === true,
    lastSeason,
    regionFinals: normalizeRegionFinals(source.regionFinals, lastSeason),
  }
}

/** 本家换角色后同步本赛季对手池：市级按 13 选 12 重建；其他赛区仅当池里撞上本家角色时重建。 */
export function syncPoolWithCharacter(
  progression: RegionProgression,
  humanCharacterId: string,
  random: RandomSource = Math.random,
): RegionProgression {
  const humanName = humanNameOf(humanCharacterId)
  const region = progression.region
  if (region === 'jian' || progression.rivalPool.includes(humanName) || progression.rivalPool.length !== REGIONS[region].rivalCount) {
    return {
      ...progression,
      rivalPool: buildSeasonRivals({ region, humanCharacterId, seedCharacterId: progression.seeds[region], random }),
    }
  }
  return progression
}

/** 解锁角色（按姓名或 id）：返回新进度与本次新解锁的角色（去重、初始吉安角色不算新解锁）。 */
export function unlockCharacters(
  progression: RegionProgression,
  namesOrIds: readonly string[],
): { progression: RegionProgression; unlocked: TableCharacter[] } {
  const owned = new Set(progression.unlockedCharacters)
  const unlocked: TableCharacter[] = []
  for (const key of namesOrIds) {
    const character = characterById(key) ?? characterByName(key)
    if (!character || owned.has(character.id)) continue
    owned.add(character.id)
    unlocked.push(character)
  }
  if (!unlocked.length) return { progression, unlocked }
  return {
    progression: { ...progression, unlockedCharacters: Array.from(owned) },
    unlocked,
  }
}

/** 赛季末对手结算低于本家（rank 大于本家）的对手算被击败。 */
export function defeatedByStandings<T extends { name: string; isHuman?: boolean; rank: number }>(
  standings: readonly T[],
  humanRank: number,
): string[] {
  return standings
    .filter((item) => !item.isHuman && item.rank > humanRank)
    .map((item) => canonicalCharacterName(item.name))
}

export type SeasonTransition = 'promoted' | 'stayed' | 'world-champion' | 'world-defended' | 'world-relegated' | 'relegated'

export interface SeasonOutcome {
  progression: RegionProgression
  /** 赛前所在赛区 */
  fromRegion: RegionId
  /** 新赛季所在赛区 */
  region: RegionId
  transition: SeasonTransition
  /** 是否夺冠（任何赛区决赛第 1 名） */
  champion: boolean
  /** 本家决赛名次（1–4） */
  rank: number
  /** 决赛中排在本家后面的对手姓名（击败解锁） */
  defeatedNames: string[]
  /** 给玩家看的一句话结果 */
  notice: string
}

export interface StandingLike {
  name: string
  isHuman?: boolean
  rank: number
}

function nextSeasonState(
  progression: RegionProgression,
  targetRegion: RegionId,
  humanCharacterId: string,
  random: RandomSource,
): RegionProgression {
  const seeds = { ...progression.seeds }
  if (targetRegion !== 'jian' && !seeds[targetRegion]) {
    seeds[targetRegion] = fallbackSeedForRegion(targetRegion, humanNameOf(humanCharacterId))
  }
  const unlockedRegions = new Set(progression.unlockedRegions)
  unlockedRegions.add(targetRegion)
  const highestRegion = REGION_IDS.indexOf(targetRegion) > REGION_IDS.indexOf(progression.highestRegion)
    ? targetRegion
    : progression.highestRegion
  return {
    ...progression,
    region: targetRegion,
    season: progression.season + 1,
    seeds,
    rivalPool: buildSeasonRivals({ region: targetRegion, humanCharacterId, seedCharacterId: seeds[targetRegion], random }),
    highestRegion,
    unlockedRegions: REGION_IDS.filter((id) => unlockedRegions.has(id) || REGION_IDS.indexOf(id) <= REGION_IDS.indexOf(highestRegion)),
  }
}

/**
 * 决赛结束后的赛区流转：
 * - 市/省/国：前 2 名晋级上一级，另一位前 2 名作随行种子；3/4 名留在本赛区新一季；
 * - 世界：前 2 名卫冕（第 1 名夺冠，第 2 名留任），每季重抽 10 国；3/4 名降回全国赛；
 * - 每次进入新赛季都会重建 rivalPool（全国/世界重新随机抽 10 位）。
 */
export function finishSeason(params: {
  progression: RegionProgression
  humanCharacterId: string
  standings: readonly StandingLike[]
  humanRank: number
  random?: RandomSource
}): SeasonOutcome {
  const random = params.random ?? Math.random
  const progression = params.progression
  const fromRegion = progression.region
  const rank = Math.min(4, Math.max(1, Math.floor(params.humanRank)))
  const champion = rank === 1
  const defeatedNames = defeatedByStandings(params.standings, rank)
  const championships = { ...progression.championships }
  if (champion) championships[fromRegion] += 1
  const otherTop2 = rank <= 2 ? params.standings.find((item) => !item.isHuman && item.rank <= 2) : undefined
  const seedId = otherTop2 ? characterByName(otherTop2.name)?.id ?? '' : ''
  let targetRegion: RegionId = fromRegion
  let transition: SeasonTransition = 'stayed'
  let notice = ''
  const seeds: Partial<Record<RegionId, string>> = { ...progression.seeds }

  if (fromRegion === 'jian') {
    if (rank <= 2) {
      targetRegion = 'jiangxi'
      if (seedId) seeds.jiangxi = seedId
      transition = 'promoted'
      notice = `吉安赛区第 ${rank} 名 · 晋级江西赛区！${otherTop2 ? `同区 ${otherTop2.name} 作为种子随行。` : ''}`
    } else {
      transition = 'stayed'
      notice = `吉安赛区第 ${rank} 名 · 留在吉安赛区，新一季重新争夺前 2 名`
    }
  } else if (fromRegion === 'jiangxi') {
    if (rank <= 2) {
      targetRegion = 'china'
      if (seedId) seeds.china = seedId
      transition = 'promoted'
      notice = `江西赛区第 ${rank} 名 · 晋级全国赛区！${otherTop2 ? `同区 ${otherTop2.name} 作为种子随行。` : ''}`
    } else {
      transition = 'stayed'
      notice = `江西赛区第 ${rank} 名 · 留在江西赛区，新一季重争晋级`
    }
  } else if (fromRegion === 'china') {
    if (rank <= 2) {
      targetRegion = 'world'
      if (seedId) seeds.world = seedId
      transition = 'promoted'
      notice = `全国赛区第 ${rank} 名 · 晋级世界赛区！${otherTop2 ? `同区 ${otherTop2.name} 作为种子随行。` : ''}`
    } else {
      transition = 'stayed'
      notice = `全国赛区第 ${rank} 名 · 留在全国赛区，新一季重争晋级`
    }
  } else {
    // 世界赛
    if (rank <= 2) {
      targetRegion = 'world'
      if (seedId) seeds.world = seedId
      if (rank === 1) {
        transition = 'world-champion'
        notice = `世界冠军！第 ${championships.world} 次捧杯，下季保留前 2 名并重新抽取 10 国卫冕。`
      } else {
        transition = 'world-defended'
        notice = '世界赛第 2 名 · 保留前 2 名席位，下季重新抽取 10 国继续卫冕。'
      }
    } else {
      targetRegion = 'china'
      transition = 'world-relegated'
      notice = `世界赛第 ${rank} 名 · 降回全国赛区，重新争夺世界名额`
    }
  }

  let next: RegionProgression = {
    ...progression,
    championships,
    seeds,
    relegatedEver: progression.relegatedEver || transition === 'world-relegated',
  }
  next = nextSeasonState(next, targetRegion, params.humanCharacterId, random)
  if (targetRegion === 'world' && next.relegatedEver) {
    next.returnedAfterRelegation = true
  }
  return {
    progression: next,
    fromRegion,
    region: targetRegion,
    transition,
    champion,
    rank,
    defeatedNames,
    notice,
  }
}

/** 中途破产：市级重开、其余降一级；进入新赛季并重建对手池（余额/存档由调用方按起始资金重置）。 */
export function resolveRelegation(params: {
  progression: RegionProgression
  humanCharacterId: string
  random?: RandomSource
}): { progression: RegionProgression; region: RegionId; demoted: boolean; notice: string } {
  const random = params.random ?? Math.random
  const fromRegion = params.progression.region
  const targetRegion: RegionId = relegationTargetOf(fromRegion)
  const demoted = targetRegion !== fromRegion
  let next: RegionProgression = {
    ...params.progression,
    relegatedEver: params.progression.relegatedEver || demoted,
  }
  next = nextSeasonState(next, targetRegion, params.humanCharacterId, random)
  const notice = demoted
    ? `中途破产 · 从${REGIONS[fromRegion].name}降级至${REGIONS[targetRegion].name}，新一季重新出发`
    : '吉安赛区中途破产 · 赛季强制重开（角色解锁、图鉴与成就保留）'
  return { progression: next, region: targetRegion, demoted, notice }
}

export interface SwitchRegionOutcome {
  ok: boolean
  error?: string
  progression?: RegionProgression
  region?: RegionId
  notice?: string
}

/** 已到达（打通过）的非当前赛区：可以在大厅赛区路线里随时切回去重打。 */
export function canSwitchRegion(progression: RegionProgression, region: RegionId): boolean {
  return region !== progression.region && progression.unlockedRegions.includes(region)
}

/**
 * 切回已到达（打通过）的赛区重打：当作该赛区新一季开始 —— 赛季 +1、按该赛区重建对手池；
 * 余额/存档/累计输赢由调用方按起始资金清空；最高赛区、解锁角色、图鉴、成就与冠军数都保留。
 * 注意：手动切回世界赛不算「降级后重新打回」，不会触发「王者归来」成就（仍需靠晋级重新打回世界）。
 */
export function switchRegion(params: {
  progression: RegionProgression
  humanCharacterId: string
  region: RegionId
  random?: RandomSource
}): SwitchRegionOutcome {
  const random = params.random ?? Math.random
  const progression = params.progression
  const region = params.region
  if (!REGION_IDS.includes(region)) return { ok: false, error: '没有这个赛区' }
  if (region === progression.region) return { ok: false, error: `当前就在${REGIONS[region].name}，不用切换` }
  if (!progression.unlockedRegions.includes(region)) {
    return { ok: false, error: `还没到达${REGIONS[region].name}，通关前一赛区后才能回来重打` }
  }
  const next = nextSeasonState(progression, region, params.humanCharacterId, random)
  const highestName = REGIONS[progression.highestRegion].name
  const notice = region === progression.highestRegion
    ? `已切回${REGIONS[region].name}（第 ${next.season} 季）· 余额按起始资金重新发放，角色解锁、图鉴与成就保留`
    : `已回到${REGIONS[region].name}重打（第 ${next.season} 季）· 余额按起始资金重新发放，随时可在赛区路线切回${highestName}`
  return { ok: true, progression: next, region, notice }
}

export interface BuyCharacterResult {
  ok: boolean
  error?: string
  progression?: RegionProgression
  price?: number
  /** 购买后剩余的角色解锁金（元） */
  unlockFunds?: number
}

/**
 * 赛季/赛区结算时可结转的结余 = 本季总资产（余额 + 存入）超过起始资金（1000 元）的部分。
 * 结算后余额回到起始资金、存入清空，这笔结余转入角色解锁金，不再白白清零。
 */
export function seasonSettlementLeftover(balance: number, banked: number): number {
  const seat = startingBalance()
  const total = Math.round(Number(balance) || 0) + Math.max(0, Math.round(Number(banked) || 0))
  return Math.max(0, total - seat)
}

/** 把本季结算结余结转进「角色解锁金」，返回结转后的进度、本次结转金额与解锁金总额。 */
export function carryToUnlockFunds(
  progression: RegionProgression,
  balance: number,
  banked: number,
): { progression: RegionProgression; carried: number; unlockFunds: number } {
  const carried = seasonSettlementLeftover(balance, banked)
  const current = Math.max(0, Math.round(Number(progression.unlockFunds) || 0))
  const unlockFunds = Math.min(1e9, current + carried)
  return {
    progression: { ...progression, unlockFunds },
    carried,
    unlockFunds,
  }
}

/**
 * 用角色解锁金购买图鉴角色：只能买已到达赛区（不含吉安）里尚未解锁的角色。
 * 只扣进度里的 unlockFunds，不触碰当前赛季的余额 / 存入（当前赛季资金只用于打牌）。
 */
export function buyCharacterWithUnlockFunds(params: {
  progression: RegionProgression
  characterId: string
}): BuyCharacterResult {
  const character = characterById(params.characterId)
  if (!character) return { ok: false, error: '没有这个角色' }
  if (params.progression.unlockedCharacters.includes(character.id)) return { ok: false, error: '这个角色已经解锁了' }
  if (character.region === 'jian') return { ok: false, error: '吉安角色初始已全部解锁' }
  if (!params.progression.unlockedRegions.includes(character.region)) {
    return { ok: false, error: `还没到达${REGIONS[character.region].name}，先打上去才能解锁它的图鉴` }
  }
  const price = unlockPriceFor(character.id)
  const unlockFunds = Math.max(0, Math.round(Number(params.progression.unlockFunds) || 0))
  if (unlockFunds < price) {
    return {
      ok: false,
      error: `角色解锁金不足：需要 ${price} 元，当前解锁金 ${unlockFunds} 元（赛季结算时本季超出起始资金的结余会转入解锁金）`,
    }
  }
  return {
    ok: true,
    price,
    unlockFunds: unlockFunds - price,
    progression: {
      ...params.progression,
      unlockFunds: unlockFunds - price,
      unlockedCharacters: [...params.progression.unlockedCharacters, character.id],
    },
  }
}

/** 某赛区已解锁角色数 / 总角色数（图鉴进度）。 */
export function collectionProgress(progression: RegionProgression, region: RegionId): { owned: number; total: number } {
  const owned = new Set(progression.unlockedCharacters)
  const chars = CHARACTERS_BY_REGION[region]
  return { owned: chars.filter((item) => owned.has(item.id)).length, total: chars.length }
}
