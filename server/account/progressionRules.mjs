// 四赛区进度（progression）的服务端规范化 / 排行榜汇总。
// 规则常量与前端 src/game/core/local/regionProgression.ts 保持一致：
// 进度由客户端结算后随整档快照上传，服务端负责校验、兜底与旧存档迁移（旧账号无 progression 时按吉安赛区补齐）。
import {
  CHARACTER_BY_ID,
  CHARACTER_BY_NAME,
  CHARACTER_CATALOG,
  JIAN_CHARACTER_IDS,
  REGION_IDS,
  REGION_RIVAL_COUNT,
  canonicalCharacterName,
} from './characterCatalog.mjs'

const CHAMPIONSHIP_ZERO = { jian: 0, jiangxi: 0, china: 0, world: 0 }
const ACHIEVEMENT_ID_PATTERN = /^[a-z0-9-]{2,40}$/
const MAX_ACHIEVEMENTS = 80
const MAX_COUNT = 100_000
const MAX_ACHIEVEMENT_TIME = 9e12
const ACTIVE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

function tierOf(id) {
  return CHARACTER_BY_ID.get(id)?.tier ?? 2
}

function sortByTier(names) {
  return names
    .map((name, index) => ({ name, index, tier: CHARACTER_BY_NAME.get(name)?.tier ?? 2 }))
    .sort((a, b) => a.tier - b.tier || a.index - b.index)
    .map((item) => item.name)
}

function namesOfRegion(region) {
  return CHARACTER_CATALOG.filter((item) => item.region === region).map((item) => item.name)
}

/** 确定性兜底对手池（不带随机）：当前赛区达到规定人数且不含本家。 */
function fallbackRivals(region, humanName) {
  const expected = REGION_RIVAL_COUNT[region] ?? 11
  if (region === 'jian') {
    const list = namesOfRegion('jian').filter((name) => name !== humanName)
    return sortByTier(list).slice(0, expected)
  }
  if (region === 'jiangxi') {
    const cities = namesOfRegion('jiangxi').filter((name) => name !== humanName)
    const fillers = namesOfRegion('jian')
      .filter((name) => name !== humanName && !cities.includes(name))
      .sort((a, b) => tierOf(CHARACTER_BY_NAME.get(b)?.id) - tierOf(CHARACTER_BY_NAME.get(a)?.id)
        || (CHARACTER_BY_NAME.get(a)?.id ?? '').localeCompare(CHARACTER_BY_NAME.get(b)?.id ?? ''))
    const combined = [...new Set([...cities, ...fillers])].slice(0, expected)
    return sortByTier(combined)
  }
  const pool = namesOfRegion(region)
    .filter((name) => name !== humanName)
    .sort((a, b) => (CHARACTER_BY_NAME.get(a)?.id ?? '').localeCompare(CHARACTER_BY_NAME.get(b)?.id ?? ''))
  return sortByTier(pool.slice(0, expected))
}

/** 缺省种子：从下一级赛区里挑档位最高的代表（避开本家同名），与前端 fallbackSeedForRegion 同口径。 */
function fallbackSeedId(region, humanId) {
  const humanName = humanId ? CHARACTER_BY_ID.get(humanId)?.name ?? '' : ''
  const sourceRegion = region === 'jiangxi' ? 'jian' : region === 'china' ? 'jiangxi' : 'china'
  const candidates = CHARACTER_CATALOG
    .filter((item) => item.region === sourceRegion && item.name !== humanName)
    .sort((a, b) => b.tier - a.tier || a.id.localeCompare(b.id))
  return candidates[0]?.id ?? ''
}

/** 默认进度（吉安赛区、初始解锁吉安 13 个角色）。clears 用于旧存档迁移：旧版通关次数记入吉安冠军数。 */
export function defaultProgression(characterId = '', clears = 0) {
  // 还没选角色（characterId 为空）时与前端一致，按默认本家「吉州薄酥」组 12 位吉安对手。
  const humanName = characterId ? CHARACTER_BY_ID.get(characterId)?.name ?? '' : '吉州薄酥'
  const jianClears = Number.isFinite(Number(clears)) ? Math.min(MAX_COUNT, Math.max(0, Math.floor(Number(clears)))) : 0
  return {
    region: 'jian',
    season: 1,
    seeds: {},
    rivalPool: fallbackRivals('jian', humanName),
    highestRegion: 'jian',
    unlockedRegions: ['jian'],
    championships: { ...CHAMPIONSHIP_ZERO, jian: jianClears },
    unlockedCharacters: [...JIAN_CHARACTER_IDS],
    unlockFunds: 0,
    achievements: {},
    leaderboardOptOut: false,
    relegatedEver: false,
    returnedAfterRelegation: false,
    lastSeason: null,
    regionFinals: {},
  }
}

function sanitizeSeeds(raw) {
  const result = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result
  for (const region of REGION_IDS) {
    const value = raw[region]
    if (typeof value === 'string' && CHARACTER_BY_ID.has(value)) result[region] = value
  }
  return result
}

function sanitizeChampionships(raw) {
  const result = { ...CHAMPIONSHIP_ZERO }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result
  for (const region of REGION_IDS) {
    const numeric = Number(raw[region])
    result[region] = Number.isFinite(numeric) ? Math.min(MAX_COUNT, Math.max(0, Math.floor(numeric))) : 0
  }
  return result
}

function sanitizeAchievements(raw) {
  const result = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result
  for (const [id, ts] of Object.entries(raw)) {
    if (!ACHIEVEMENT_ID_PATTERN.test(id)) continue
    if (typeof ts !== 'number' || !Number.isFinite(ts) || ts < 0) continue
    result[id] = Math.min(MAX_ACHIEVEMENT_TIME, Math.max(0, Math.round(ts)))
    if (Object.keys(result).length >= MAX_ACHIEVEMENTS) break
  }
  return result
}

const SEASON_TRANSITIONS = ['promoted', 'stayed', 'world-champion', 'world-defended', 'world-relegated', 'relegated']
const SEASON_FINAL_STATES = ['finalist', 'defeated', 'unused']
const MAX_SEASON_FINAL_ROWS = 20

function asSignedInt(value) {
  if (value === null || value === undefined || value === '') return null
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return null
  return Math.min(1e9, Math.max(-1e9, Math.round(numeric)))
}

function asNonNegativeInt(value) {
  if (value === null || value === undefined || value === '') return null
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return null
  return Math.min(1e9, Math.max(0, Math.round(numeric)))
}

function asAverageNet(value) {
  if (value === null || value === undefined || value === '') return null
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return null
  return Math.min(1e9, Math.max(-1e9, Math.round(numeric * 100) / 100))
}

function sanitizeSeasonFinalRow(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const name = canonicalCharacterName(raw.name)
  if (!name || !CHARACTER_BY_NAME.has(name)) return null
  if (!SEASON_FINAL_STATES.includes(raw.state)) return null
  const state = raw.state
  const rankRaw = raw.rank === null || raw.rank === undefined ? null : Number(raw.rank)
  let rank = null
  if (rankRaw !== null && Number.isFinite(rankRaw)) {
    const rounded = Math.floor(rankRaw)
    if (state === 'finalist') rank = rounded >= 1 && rounded <= 4 ? rounded : null
    else if (state === 'defeated') rank = rounded >= 1 && rounded <= MAX_SEASON_FINAL_ROWS ? rounded : null
  }
  if (state === 'finalist' && rank === null) return null
  return {
    rank,
    name,
    isHuman: raw.isHuman === true,
    state,
    balance: asSignedInt(raw.balance),
    banked: asNonNegativeInt(raw.banked),
    total: asSignedInt(raw.total),
    rounds: asNonNegativeInt(raw.rounds),
    averageNet: asAverageNet(raw.averageNet),
    inPromotionZone: state === 'finalist' && rank !== null && rank <= 2,
  }
}

/** 客户端上传的最终赛区排名快照：只保留合法字段，非法/旧档返回 null（不影响账号其它进度）。 */
export function normalizeLastSeason(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  if (!REGION_IDS.includes(raw.region) || !REGION_IDS.includes(raw.nextRegion)) return null
  if (!SEASON_TRANSITIONS.includes(raw.transition)) return null
  const seasonRaw = Number(raw.season)
  const season = Number.isFinite(seasonRaw) && seasonRaw >= 1 ? Math.min(99999, Math.floor(seasonRaw)) : 0
  if (!season) return null
  const rankRaw = Number(raw.humanRank)
  const humanRank = Number.isFinite(rankRaw) ? Math.floor(rankRaw) : 0
  if (humanRank < 1 || humanRank > 4) return null
  const atRaw = Number(raw.at)
  const at = Number.isFinite(atRaw) && atRaw >= 0 ? Math.min(9e12, Math.round(atRaw)) : 0
  if (!Array.isArray(raw.standings)) return null
  const seen = new Set()
  const standings = []
  for (const item of raw.standings) {
    const row = sanitizeSeasonFinalRow(item)
    if (!row || seen.has(row.name)) continue
    seen.add(row.name)
    standings.push(row)
    if (standings.length >= MAX_SEASON_FINAL_ROWS) break
  }
  if (!standings.length || !standings.some((row) => row.isHuman)) return null
  const order = { finalist: 0, defeated: 1, unused: 2 }
  standings.sort((a, b) => (
    order[a.state] - order[b.state]
    || (a.rank ?? 99) - (b.rank ?? 99)
    || (b.averageNet ?? -Infinity) - (a.averageNet ?? -Infinity)
  ))
  return {
    region: raw.region,
    season,
    nextRegion: raw.nextRegion,
    transition: raw.transition,
    humanRank,
    champion: raw.champion === true,
    at,
    standings,
  }
}

/** 四赛区最终排名字典清洗：键必须是赛区 id 且与快照 region 一致；旧档缺省时由 lastSeason 迁移补齐。 */
export function normalizeRegionFinals(raw, legacyLastSeason = null) {
  const result = {}
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const regionId of REGION_IDS) {
      const snapshot = normalizeLastSeason(raw[regionId])
      if (snapshot && snapshot.region === regionId) result[regionId] = snapshot
    }
  }
  if (legacyLastSeason && !result[legacyLastSeason.region]) {
    result[legacyLastSeason.region] = legacyLastSeason
  }
  return result
}

/**
 * 规范化客户端上传 / 磁盘读出的进度：
 * - 缺字段（旧账号）按吉安赛区默认进度补齐，旧版 clears 记入吉安冠军数；
 * - 字段类型/取值逐项夹紧，rivalPool 人数不足或撞本家时回退到确定性兜底名单；
 * - 解锁角色只能是目录内角色，且非吉安角色要求已到达过该赛区。
 */
export function normalizeProgressionSnapshot(raw, { characterId = '', clears = 0 } = {}) {
  const humanId = typeof characterId === 'string' && CHARACTER_BY_ID.has(characterId) ? characterId : ''
  const base = defaultProgression(humanId, clears)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base
  const humanName = humanId ? CHARACTER_BY_ID.get(humanId)?.name ?? '' : ''

  const region = REGION_IDS.includes(raw.region) ? raw.region : base.region
  let highestRegion = REGION_IDS.includes(raw.highestRegion) ? raw.highestRegion : region
  if (REGION_IDS.indexOf(highestRegion) < REGION_IDS.indexOf(region)) highestRegion = region

  const unlockedRegionSet = new Set(['jian'])
  if (Array.isArray(raw.unlockedRegions)) {
    for (const value of raw.unlockedRegions) {
      if (REGION_IDS.includes(value)) unlockedRegionSet.add(value)
    }
  }
  const highestRank = REGION_IDS.indexOf(highestRegion)
  for (const id of REGION_IDS) {
    if (REGION_IDS.indexOf(id) <= highestRank) unlockedRegionSet.add(id)
  }
  unlockedRegionSet.add(region)
  const unlockedRegions = REGION_IDS.filter((id) => unlockedRegionSet.has(id))

  const seeds = sanitizeSeeds(raw.seeds)
  if (region !== 'jian' && !seeds[region]) {
    const fallbackSeed = fallbackSeedId(region, humanId)
    if (fallbackSeed) seeds[region] = fallbackSeed
  }

  const expected = REGION_RIVAL_COUNT[region] ?? 11
  const rawPool = Array.isArray(raw.rivalPool)
    ? raw.rivalPool.map((name) => canonicalCharacterName(name)).filter((name) => CHARACTER_BY_NAME.has(name))
    : []
  const uniquePool = [...new Set(rawPool)].filter((name) => name !== humanName)
  const validPool = uniquePool.length >= expected
    ? uniquePool.slice(0, expected)
    : fallbackRivals(region, humanName)

  const unlockedSet = new Set(JIAN_CHARACTER_IDS)
  if (Array.isArray(raw.unlockedCharacters)) {
    for (const id of raw.unlockedCharacters) {
      if (typeof id !== 'string') continue
      const character = CHARACTER_BY_ID.get(id)
      if (!character) continue
      if (character.region === 'jian' || unlockedRegionSet.has(character.region)) unlockedSet.add(id)
    }
  }

  const seasonRaw = Number(raw.season)
  const lastSeason = normalizeLastSeason(raw.lastSeason)
  // 角色解锁金：赛季/赛区结算结转而来，非负整数（元）；旧存档缺省为 0，非法值夹到 0。
  const unlockFundsRaw = Number(raw.unlockFunds)
  const unlockFunds = Number.isFinite(unlockFundsRaw) ? Math.min(1e9, Math.max(0, Math.floor(unlockFundsRaw))) : 0
  return {
    region,
    season: Number.isFinite(seasonRaw) && seasonRaw >= 1 ? Math.min(99_999, Math.floor(seasonRaw)) : 1,
    seeds,
    rivalPool: validPool,
    highestRegion,
    unlockedRegions,
    championships: sanitizeChampionships(raw.championships),
    unlockedCharacters: Array.from(unlockedSet),
    unlockFunds,
    achievements: sanitizeAchievements(raw.achievements),
    leaderboardOptOut: raw.leaderboardOptOut === true,
    relegatedEver: raw.relegatedEver === true,
    returnedAfterRelegation: raw.returnedAfterRelegation === true,
    lastSeason,
    regionFinals: normalizeRegionFinals(raw.regionFinals, lastSeason),
  }
}

function cloneFinalSnapshot(snapshot) {
  return { ...snapshot, standings: snapshot.standings.map((row) => ({ ...row })) }
}

export function cloneProgression(progression) {
  const regionFinals = {}
  for (const [id, snapshot] of Object.entries(progression.regionFinals ?? {})) {
    if (snapshot) regionFinals[id] = cloneFinalSnapshot(snapshot)
  }
  return {
    ...progression,
    seeds: { ...progression.seeds },
    rivalPool: [...progression.rivalPool],
    unlockedRegions: [...progression.unlockedRegions],
    championships: { ...progression.championships },
    unlockedCharacters: [...progression.unlockedCharacters],
    achievements: { ...progression.achievements },
    lastSeason: progression.lastSeason ? cloneFinalSnapshot(progression.lastSeason) : null,
    regionFinals,
  }
}

/**
 * 排行榜（公开只读）：按最高赛区 → 冠军总数 → 胜局 → 局数排序，排除已退出排行榜的账号，
 * 只输出名次/用户名/角色/最高赛区/冠军数/胜局/局数，不暴露余额、底注等隐私。
 */
export function buildLeaderboard(accounts, { now = Date.now(), top = 100 } = {}) {
  const list = Array.isArray(accounts) ? accounts.filter((account) => account && typeof account.username === 'string') : []
  const activeSince = now - ACTIVE_WINDOW_MS
  let activePlayers = 0
  const ranked = []
  for (const account of list) {
    const progression = normalizeProgressionSnapshot(account.progression, {
      characterId: account.characterId,
      clears: account.stats?.clears,
    })
    const lastActive = Math.max(Number(account.lastLoginAt) || 0, Number(account.updatedAt) || 0)
    if (lastActive >= activeSince) activePlayers += 1
    if (progression.leaderboardOptOut) continue
    const wins = Math.max(0, Math.floor(Number(account.stats?.wins) || 0))
    const rounds = Math.max(0, Math.floor(Number(account.stats?.rounds) || 0))
    ranked.push({
      username: account.username,
      characterId: CHARACTER_BY_ID.has(account.characterId) ? account.characterId : '',
      highestRegion: progression.highestRegion,
      championships: REGION_IDS.reduce((sum, id) => sum + progression.championships[id], 0),
      wins,
      rounds,
    })
  }
  ranked.sort((a, b) => (
    REGION_IDS.indexOf(b.highestRegion) - REGION_IDS.indexOf(a.highestRegion)
    || b.championships - a.championships
    || b.wins - a.wins
    || b.rounds - a.rounds
    || a.username.localeCompare(b.username, 'zh-Hans-CN')
  ))
  const limit = Math.max(1, Math.min(500, Math.floor(Number(top) || 100)))
  return {
    totalPlayers: list.length,
    activePlayers,
    rankedPlayers: ranked.length,
    entries: ranked.slice(0, limit).map((item, index) => ({ rank: index + 1, ...item })),
    generatedAt: now,
  }
}
