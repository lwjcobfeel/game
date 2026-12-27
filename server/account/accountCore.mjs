// 吉安麻将·云端账号服务核心逻辑（不依赖 node 内置模块，纯 ESM + 全局 WebCrypto）。
// 负责：注册/登录/旧本地账号导入迁移/角色/结算战绩/存档/破产重开。
// 规则与前端 localAccountStore / tableMoney 保持一致；HTTP 与磁盘持久化在 server.mjs。
import { CHARACTER_IDS } from './characterCatalog.mjs'
import {
  buildLeaderboard, cloneProgression, defaultProgression, normalizeProgressionSnapshot,
} from './progressionRules.mjs'

export { CHARACTER_IDS }

export const STORE_VERSION = 2
export const USERNAME_PATTERN = /^[\u4e00-\u9fa5A-Za-z0-9_]{2,12}$/
export const PASSWORD_MIN_LENGTH = 4
export const PASSWORD_MAX_LENGTH = 32
/** 起始资金（元）：全场固定 1 元场，本家与对手同额 1000 元。 */
export const STARTING_BALANCE = 1000
/**
 * 牌桌规则 / 金额口径版本：必须与前端 src/game/core/rules/rulesVersion.ts 的 TABLE_RULES_VERSION 一致。
 * 改动起始资金、封顶、杠分、番型等影响存档金额与排名口径的规则时 +1。
 */
export const TABLE_RULES_VERSION = 2
/** 全场固定底注（元 / 底分）：1 元场，不再提供自定义底注；字段保留用于兼容旧存档，值恒为 1。 */
export const DEFAULT_BASE_AMOUNT = 1
export const RULESET_IDS = ['jianan-legacy']
/** 改名前的旧规则 id 别名：旧存档 / 旧客户端仍可能带 `lotus-legacy`，读入时统一归到 `jianan-legacy`。 */
export const LEGACY_RULESET_ALIASES = { 'lotus-legacy': 'jianan-legacy' }
export const MAX_SAVED_MATCH_NAME = 12
/** 客户端保存协议版本：低于该版本的旧页面不允许再写云端，避免旧口径覆盖新数据。 */
export const CLIENT_SCHEMA_VERSION = 6
export function isClientSchemaSupported(body) {
  const version = Number(body?.clientSchema)
  return Number.isInteger(version) && version >= CLIENT_SCHEMA_VERSION
}
export const CLIENT_OUTDATED_RESPONSE = {
  status: 426,
  body: { ok: false, code: 'client_outdated', error: '页面版本过旧，请刷新页面后继续' },
}

export function normalizeUsername(raw) {
  return typeof raw === 'string' ? raw.trim() : ''
}

export function validateUsernameAndPassword(username, password) {
  if (!USERNAME_PATTERN.test(username)) return '用户名需为 2–12 位中文、字母、数字或下划线'
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) return `密码至少 ${PASSWORD_MIN_LENGTH} 位`
  if (password.length > PASSWORD_MAX_LENGTH) return `密码最多 ${PASSWORD_MAX_LENGTH} 位`
  return null
}

function toHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function defaultRandomHex(bytes) {
  const buffer = new Uint8Array(bytes)
  globalThis.crypto.getRandomValues(buffer)
  return toHex(buffer)
}

function fnvHash(password, salt) {
  const data = new TextEncoder().encode(`${salt}:${password}`)
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (const byte of data) {
    h1 = Math.imul(h1 ^ byte, 0x01000193) >>> 0
    h2 = Math.imul(h2 + byte, 0x85ebca6b) >>> 0
  }
  return `fnv-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`
}

const PBKDF2_PREFIX = 'pbkdf2-sha256'
const PBKDF2_ITERATIONS = 210_000
const PBKDF2_MAX_ITERATIONS = 5_000_000

function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2)
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  }
  return bytes
}

function constantTimeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  let diff = 0
  for (let index = 0; index < a.length; index += 1) diff |= a.charCodeAt(index) ^ b.charCodeAt(index)
  return diff === 0
}

/** 旧版浏览器本地账号的哈希（SHA-256(salt:password) 十六进制）；仅用于校验/迁移旧记录，不再用于新密码。 */
export async function hashLegacySha256(password, salt) {
  const data = new TextEncoder().encode(`${salt}:${password}`)
  const subtle = globalThis.crypto?.subtle
  if (!subtle) return fnvHash(password, salt)
  const digest = await subtle.digest('SHA-256', data)
  return toHex(new Uint8Array(digest))
}

async function pbkdf2Hex(password, saltHex, iterations) {
  const subtle = globalThis.crypto.subtle
  const key = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: hexToBytes(saltHex), iterations },
    key,
    256,
  )
  return toHex(new Uint8Array(bits))
}

/** 新密码哈希：PBKDF2-HMAC-SHA256（随机 16 字节盐，迭代次数内嵌），格式 pbkdf2-sha256$iters$salt$hash。 */
export async function hashPassword(password) {
  if (!globalThis.crypto?.subtle) return fnvHash(password, defaultRandomHex(8))
  const salt = defaultRandomHex(16)
  const hash = await pbkdf2Hex(password, salt, PBKDF2_ITERATIONS)
  return `${PBKDF2_PREFIX}$${PBKDF2_ITERATIONS}$${salt}$${hash}`
}

/** 是否需要把存量哈希升级成 PBKDF2（旧 SHA-256 / fnv / 迭代次数偏低的记录）。 */
export function passwordNeedsUpgrade(storedHash) {
  if (typeof storedHash !== 'string') return true
  if (!storedHash.startsWith(`${PBKDF2_PREFIX}$`)) return true
  const iterations = Number(storedHash.split('$')[1])
  return !Number.isInteger(iterations) || iterations < PBKDF2_ITERATIONS
}

/**
 * 校验密码：优先按 pbkdf2 记录自带的盐与迭代次数解算；
 * 兼容旧记录（64 位十六进制 SHA-256 用账号 salt，或 fnv- 前缀兜底）。
 */
export async function verifyPasswordHash(password, salt, storedHash) {
  if (typeof storedHash !== 'string' || typeof password !== 'string') return false
  if (storedHash.startsWith(`${PBKDF2_PREFIX}$`)) {
    const parts = storedHash.split('$')
    if (parts.length !== 4) return false
    const iterations = Number(parts[1])
    const saltHex = parts[2]
    const expected = parts[3]
    if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > PBKDF2_MAX_ITERATIONS) return false
    if (!/^[0-9a-f]{16,128}$/.test(saltHex) || !/^[0-9a-f]{64}$/.test(expected)) return false
    if (!globalThis.crypto?.subtle) return false
    const actual = await pbkdf2Hex(password, saltHex, iterations)
    return constantTimeEqualHex(actual, expected)
  }
  if (storedHash.startsWith('fnv-')) return fnvHash(password, salt) === storedHash
  return constantTimeEqualHex(await hashLegacySha256(password, salt), storedHash)
}

function isBroke(balance) {
  return !Number.isFinite(balance) || balance < 1
}

function normalizeBalance(value) {
  const numeric = Number(value)
  return Number.isFinite(numeric) ? Math.round(numeric) : startingBalance()
}

/** 每轮上场时带的钱（元）：全场固定 1 元场，本家与对手同额 1000 元。 */
export function startingBalance() {
  return STARTING_BALANCE
}

const MAX_COUNT = 10_000_000
const MAX_NET_SCORE = 1e12

function countOrZero(value, max = MAX_COUNT) {
  const numeric = Number(value)
  return Number.isFinite(numeric) ? Math.min(max, Math.max(0, Math.floor(numeric))) : 0
}

function normalizeStats(stats, legacy = false) {
  const rounds = countOrZero(stats?.rounds)
  const netNumeric = Number(stats?.netScore)
  return {
    rounds,
    // 胡牌次数不可能超过已打完局数
    wins: Math.min(rounds, countOrZero(stats?.wins)),
    // 旧版按「分」累计，换成元时清零重记；局数/胡数保留。
    netScore: legacy ? 0 : (Number.isFinite(netNumeric) ? Math.max(-MAX_NET_SCORE, Math.min(MAX_NET_SCORE, Math.round(netNumeric))) : 0),
    bankruptcies: legacy ? 0 : countOrZero(stats?.bankruptcies),
    clears: legacy ? 0 : countOrZero(stats?.clears),
  }
}

function normalizeStringList(value, maxLength = MAX_SAVED_MATCH_NAME) {
  return Array.isArray(value)
    ? value
      .filter((item) => typeof item === 'string' && item.trim().length > 0)
      .map((item) => item.trim().slice(0, maxLength))
    : []
}

function normalizeSavedMatch(saved, defaultRulesVersion = 0) {
  if (!saved || typeof saved !== 'object') return null
  const rawRulesetId = typeof saved.rulesetId === 'string' ? saved.rulesetId : ''
  const rulesetId = LEGACY_RULESET_ALIASES[rawRulesetId] ?? rawRulesetId
  if (!RULESET_IDS.includes(rulesetId)) return null
  const round = Number(saved.round)
  const dealer = Number(saved.dealer)
  const honba = Number(saved.honba)
  const scores = Array.isArray(saved.scores)
    ? saved.scores.map((score) => (Number.isFinite(score) ? Math.round(Number(score)) : NaN))
    : []
  const bankedRaw = Array.isArray(saved.banked) ? saved.banked : []
  const banked = [0, 1, 2, 3].map((index) => {
    const value = Number(bankedRaw[index])
    return Number.isFinite(value) ? Math.min(1e9, Math.max(0, Math.round(value))) : 0
  })
  const rivalNames = normalizeStringList(saved.rivalNames)
  const usedRivalNames = normalizeStringList(saved.usedRivalNames)
  const eliminated = normalizeEliminatedRivals(saved.eliminated)
  // 旧存档缺少出场局数：用已打到第几局（round - 1）近似估算，保证场均净收益排名不除以 0、四家同分母。
  const rawRoundsPlayed = Array.isArray(saved.roundsPlayed) ? saved.roundsPlayed : null
  const fallbackRounds = Number.isFinite(round) ? Math.max(0, Math.floor(round) - 1) : 0
  const roundsPlayed = [0, 1, 2, 3].map((index) => {
    if (!rawRoundsPlayed) return fallbackRounds
    return clampRounds(rawRoundsPlayed[index]) ?? fallbackRounds
  })
  const handSeed = normalizeHandSeed(saved.handSeed)
  const handSnapshot = normalizeHandSnapshot(saved.handSnapshot)
  if (!rulesetId) return null
  if (!Number.isFinite(round) || round < 1 || !Number.isFinite(dealer) || !Number.isFinite(honba)) return null
  if (scores.length !== 4 || scores.some((score) => !Number.isFinite(score))) return null
  if (rivalNames.length !== 3) return null
  // 旧客户端/未带字段的保存：按调用方给的默认版本落档（保存路径传当前版本，防止缓冲期旧页面把存档记成旧口径）；
  // 明确写了版本号（含 0 或非法值）则按原值/旧版处理。
  const fallbackRulesVersion = Number.isFinite(Number(defaultRulesVersion)) ? Math.max(0, Math.floor(Number(defaultRulesVersion))) : 0
  const rawVersion = saved.rulesVersion
  const rawRulesVersion = Number(rawVersion)
  const rulesVersion = rawVersion === undefined || rawVersion === null
    ? fallbackRulesVersion
    : (Number.isFinite(rawRulesVersion) ? Math.max(0, Math.floor(rawRulesVersion)) : 0)
  return {
    rulesetId,
    rulesVersion,
    // 全场固定 1 元场：旧存档的底注字段统一归一为 1。
    baseAmount: DEFAULT_BASE_AMOUNT,
    round: Math.floor(round),
    dealer: ((Math.floor(dealer) % 4) + 4) % 4,
    honba: Math.max(0, Math.floor(honba)),
    scores,
    banked,
    roundsPlayed,
    rivalNames,
    usedRivalNames: [...new Set([...usedRivalNames, ...rivalNames])],
    eliminated,
    ...(handSeed ? { handSeed } : {}),
    ...(handSnapshot ? { handSnapshot } : {}),
    updatedAt: Number.isFinite(saved.updatedAt) ? Number(saved.updatedAt) : 0,
  }
}

function normalizeDice(value) {
  if (!Array.isArray(value) || value.length !== 2) return null
  const a = Number(value[0])
  const b = Number(value[1])
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || a > 6 || b < 1 || b > 6) return null
  return [a, b]
}

function normalizeHandSeed(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  if (!Array.isArray(raw.initialWall) || raw.initialWall.length !== 136) return null
  if (!raw.initialWall.every((tile) => typeof tile === 'string' && tile.length <= 6)) return null
  const openingDice = normalizeDice(raw.openingDice)
  const openingSecondDice = normalizeDice(raw.openingSecondDice)
  if (!openingDice || !openingSecondDice) return null
  return { initialWall: raw.initialWall.slice(), openingDice, openingSecondDice }
}

/** 中局盘面快照：只做结构与体积护栏，具体盘面合法性由客户端恢复时校验并使用。 */
function normalizeHandSnapshot(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  try {
    const text = JSON.stringify(raw)
    if (text.length > 60000) return null
    const parsed = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) return null
    const state = parsed.state
    const resume = parsed.resume
    if (!state || typeof state !== 'object' || Array.isArray(state)) return null
    if (!resume || typeof resume !== 'object' || Array.isArray(resume)) return null
    if (resume.kind !== 'turn' && resume.kind !== 'claims') return null
    if (!Array.isArray(state.players) || state.players.length !== 4) return null
    if (!Array.isArray(state.wall) || state.wall.length > 136) return null
    return parsed
  } catch {
    return null
  }
}

function clampSignedMoney(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  return Math.min(1e9, Math.max(-1e9, Math.round(number)))
}

function clampRounds(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  return Math.min(1_000_000, Math.max(0, Math.floor(number)))
}

function normalizeEliminatedRivals(raw) {
  if (!Array.isArray(raw)) return []
  const list = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const name = typeof item.name === 'string' ? item.name.trim() : ''
    const value = Number(item.total)
    if (!name || !Number.isFinite(value)) continue
    if (list.some((entry) => entry.name === name)) continue
    const entry = { name: name.slice(0, 24), total: clampSignedMoney(value) ?? 0 }
    const balance = clampSignedMoney(item.balance)
    const bankedRaw = clampSignedMoney(item.banked)
    // 新版留有 balance/banked 明细时以明细为准校正 total；旧记录没有明细，只保留 total。
    if (balance !== null && bankedRaw !== null) {
      const banked = Math.max(0, bankedRaw)
      entry.balance = balance
      entry.banked = banked
      entry.total = clampSignedMoney(balance + banked) ?? entry.total
    }
    const rounds = clampRounds(item.rounds)
    if (rounds !== null) entry.rounds = rounds
    list.push(entry)
    if (list.length >= 12) break
  }
  return list
}

function hasEliminatedDetail(item) {
  return Boolean(item) && typeof item.balance === 'number' && Number.isFinite(item.balance)
    && typeof item.banked === 'number' && Number.isFinite(item.banked)
}

/**
 * 新赛季开始前，已淘汰名单只能追加、不能被旧页面/旧本机缓存用「只带 total 的旧口径」覆盖。
 * 同赛季存档同时满足「轮次不回退 + 已上场名单只增不减」时，已有明细（balance/banked）为权威：
 * 旧快照里同名的旧口径值、以及缺失的旧名字（仍在本季已上场名单里）都用已有明细补回来。
 */
function mergeEliminatedRivals(existingMatch, incomingMatch) {
  const incoming = Array.isArray(incomingMatch?.eliminated) ? incomingMatch.eliminated : []
  if (!existingMatch || !incomingMatch || existingMatch.rulesetId !== incomingMatch.rulesetId) return incoming
  const existing = Array.isArray(existingMatch.eliminated) ? existingMatch.eliminated : []
  if (!existing.some(hasEliminatedDetail)) return incoming
  const existingUsed = Array.isArray(existingMatch.usedRivalNames) ? existingMatch.usedRivalNames : []
  const incomingUsed = new Set(Array.isArray(incomingMatch.usedRivalNames) ? incomingMatch.usedRivalNames : [])
  if (Number(incomingMatch.round) < Number(existingMatch.round)) return incoming
  if (!existingUsed.every((name) => incomingUsed.has(name))) return incoming
  const merged = []
  for (const item of incoming) {
    const prior = existing.find((entry) => entry.name === item.name && hasEliminatedDetail(entry))
    if (!prior) {
      merged.push({ ...item })
      continue
    }
    // 已有明细为权威；旧记录缺少出场局数时，用新快照里的同名字段补上。
    const withRounds = Number.isFinite(prior.rounds) || !Number.isFinite(item.rounds)
      ? { ...prior }
      : { ...prior, rounds: item.rounds }
    merged.push(withRounds)
  }
  for (const prior of existing) {
    if (!hasEliminatedDetail(prior) || !incomingUsed.has(prior.name)) continue
    if (merged.some((entry) => entry.name === prior.name)) continue
    merged.push({ ...prior })
  }
  return merged.slice(0, 12)
}

/** 读取旧本地账号（v1/v2，来自浏览器 localStorage）并规范成云端账号；无法验证密码的脏数据返回 null。 */
function sanitizeImportedAccount(raw, now) {
  if (!raw || typeof raw !== 'object') return null
  const username = normalizeUsername(raw.username)
  if (!USERNAME_PATTERN.test(username)) return null
  if (typeof raw.salt !== 'string' || raw.salt.length < 1 || raw.salt.length > 128) return null
  const hashPattern = /^(?:[0-9a-f]{64}|fnv-[0-9a-f]{16}|pbkdf2-sha256\$[0-9]{4,7}\$[0-9a-f]{16,128}\$[0-9a-f]{64})$/
  if (typeof raw.passwordHash !== 'string' || !hashPattern.test(raw.passwordHash)) return null
  const legacy = raw.version !== STORE_VERSION
  const stats = normalizeStats(raw.stats, legacy)
  const baseAmount = DEFAULT_BASE_AMOUNT
  const savedMatch = legacy ? null : normalizeSavedMatch(raw.savedMatch)
  const characterId = CHARACTER_IDS.includes(raw.characterId) ? raw.characterId : ''
  const progression = normalizeProgressionSnapshot(raw.progression, { characterId, clears: stats.clears })
  return {
    version: STORE_VERSION,
    username,
    salt: raw.salt,
    passwordHash: raw.passwordHash,
    characterId,
    balance: legacy ? startingBalance() : normalizeBalance(raw.balance),
    baseAmount,
    stats,
    savedMatch,
    progression,
    // 云端字段：未选角色的旧账号补默认值与时间戳
    createdAt: Number.isFinite(raw.createdAt) ? Number(raw.createdAt) : now,
    lastLoginAt: Number.isFinite(raw.lastLoginAt) ? Number(raw.lastLoginAt) : now,
    updatedAt: now,
    rev: 1,
  }
}

/** 校验客户端整档保存的快照：字段必须合法，数值封顶，底注统一归一为 1 元场。 */
export function normalizeProfileSnapshot(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const balanceRaw = Number(raw.balance)
  if (!Number.isFinite(balanceRaw)) return null
  const balance = Math.round(balanceRaw)
  if (Math.abs(balance) > 1e9) return null
  const characterId = raw.characterId === '' || raw.characterId === null || raw.characterId === undefined
    ? ''
    : (CHARACTER_IDS.includes(raw.characterId) ? raw.characterId : null)
  if (characterId === null) return null
  const stats = normalizeStats(raw.stats, false)
  const baseAmount = DEFAULT_BASE_AMOUNT
  const savedMatch = normalizeSavedMatch(raw.savedMatch, TABLE_RULES_VERSION)
  const progression = normalizeProgressionSnapshot(raw.progression, { characterId, clears: stats.clears })
  // 角色必须是已解锁的（吉安 13 个初始解锁；其余靠击败或余钱购买，由客户端进度携带）
  if (characterId && !progression.unlockedCharacters.includes(characterId)) return null
  return { balance, characterId, stats, baseAmount, savedMatch, progression }
}

/** 固定窗口限流器（内存版）：用于登录/注册/保存接口按 IP 或用户名限速。 */
export function createRateLimiter({ windowMs = 60_000, max = 30, now = () => Date.now() } = {}) {
  const buckets = new Map()
  function consume(key, cost = 1) {
    const time = now()
    if (buckets.size > 5000) {
      for (const [bucketKey, bucket] of buckets) if (bucket.resetAt <= time) buckets.delete(bucketKey)
    }
    let bucket = buckets.get(key)
    if (!bucket || bucket.resetAt <= time) {
      bucket = { count: 0, resetAt: time + windowMs }
      buckets.set(key, bucket)
    }
    if (bucket.count + cost > max) {
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - time) / 1000)) }
    }
    bucket.count += cost
    return { allowed: true, remaining: max - bucket.count }
  }
  function reset(key) {
    buckets.delete(key)
  }
  return { consume, reset, size: () => buckets.size }
}

function cloneSavedMatch(saved) {
  return saved
    ? {
      ...saved,
      scores: [...saved.scores],
      banked: Array.isArray(saved.banked) ? [...saved.banked] : [],
      roundsPlayed: Array.isArray(saved.roundsPlayed) ? [...saved.roundsPlayed] : [],
      rivalNames: [...saved.rivalNames],
      usedRivalNames: [...saved.usedRivalNames],
      eliminated: Array.isArray(saved.eliminated) ? saved.eliminated.map((item) => ({ ...item })) : [],
    }
    : null
}

function progressionOf(account) {
  return normalizeProgressionSnapshot(account.progression, {
    characterId: account.characterId,
    clears: account.stats?.clears,
  })
}

export function publicProfile(account) {
  return {
    username: account.username,
    characterId: account.characterId,
    balance: account.balance,
    baseAmount: DEFAULT_BASE_AMOUNT,
    stats: { ...account.stats },
    savedMatch: cloneSavedMatch(account.savedMatch),
    progression: cloneProgression(progressionOf(account)),
    createdAt: account.createdAt,
    lastLoginAt: account.lastLoginAt,
    updatedAt: account.updatedAt ?? account.lastLoginAt,
    // 每次写操作 +1，客户端保存时带上它做并发校验（多设备同时改不会静默覆盖）
    rev: Number.isInteger(account.rev) && account.rev > 0 ? account.rev : 1,
    // 账号被整体重置过几次（运维重置脚本 +1）：客户端发现云端比本机大时自动丢弃旧草稿，不再弹冲突框
    resetEpoch: Number.isInteger(account.resetEpoch) && account.resetEpoch > 0 ? account.resetEpoch : 0,
  }
}

function cloneAccount(account) {
  return {
    ...account,
    stats: { ...account.stats },
    savedMatch: cloneSavedMatch(account.savedMatch),
    progression: cloneProgression(progressionOf(account)),
  }
}

function ok(profile) {
  return { status: 200, body: { ok: true, profile } }
}

function fail(status, code, error) {
  return { status, body: { ok: false, code, error } }
}

/**
 * store: { getAccount(username): account | null, putAccount(account): void }
 * 返回的每个业务方法都给出 { status, body }，HTTP 层直接照搬。
 */
export function createAccountService({ store, now = () => Date.now(), randomHex = defaultRandomHex } = {}) {
  const stamp = () => now()

  function touch(account) {
    account.updatedAt = stamp()
    account.rev = (Number(account.rev) || 0) + 1
  }

  function commit(account) {
    touch(account)
    store.putAccount(account)
    return ok(publicProfile(account))
  }

  async function register({ username: rawUsername, password } = {}) {
    const username = normalizeUsername(rawUsername)
    const invalid = validateUsernameAndPassword(username, password)
    if (invalid) return fail(400, 'invalid', invalid)
    if (store.getAccount(username)) return fail(409, 'exists', '这个用户名已经注册过了，换个名字或直接登录')
    const salt = randomHex(12)
    const passwordHash = await hashPassword(password)
    // 哈希是异步的：await 回来后再查一次，防止同名并发注册
    if (store.getAccount(username)) return fail(409, 'exists', '这个用户名已经注册过了，换个名字或直接登录')
    const time = stamp()
    const account = {
      version: STORE_VERSION,
      username,
      salt,
      passwordHash,
      characterId: '',
      balance: startingBalance(),
      baseAmount: DEFAULT_BASE_AMOUNT,
      stats: { rounds: 0, wins: 0, netScore: 0, bankruptcies: 0, clears: 0 },
      savedMatch: null,
      progression: defaultProgression('', 0),
      createdAt: time,
      lastLoginAt: time,
      updatedAt: time,
      rev: 1,
    }
    store.putAccount(account)
    return ok(publicProfile(account))
  }

  async function login({ username: rawUsername, password } = {}) {
    const username = normalizeUsername(rawUsername)
    if (!username || typeof password !== 'string' || !password) return fail(400, 'invalid', '请输入用户名和密码')
    const account = store.getAccount(username)
    if (!account) return fail(404, 'no_account', '没有这个账号，先注册一个吧')
    const passed = await verifyPasswordHash(password, account.salt, account.passwordHash)
    if (!passed) return fail(401, 'wrong_password', '密码不对，再想想')
    // 旧格式哈希（单轮 SHA-256 / FNV）登录成功后静默升级为 PBKDF2，原有密码不变。
    if (passwordNeedsUpgrade(account.passwordHash)) {
      account.passwordHash = await hashPassword(password)
    }
    account.lastLoginAt = stamp()
    return commit(account)
  }

  /** 旧浏览器本地账号无感迁移：客户端上传本地账号记录（含原 salt/passwordHash），云端校验规范后收编。 */
  async function importAccount(raw) {
    const account = sanitizeImportedAccount(raw, stamp())
    if (!account) return fail(400, 'invalid', '本地旧账号数据不完整，无法迁移')
    if (store.getAccount(account.username)) return fail(409, 'exists', '云端已有同名账号')
    store.putAccount(account)
    return ok(publicProfile(account))
  }

  function getProfile(username) {
    const account = store.getAccount(username)
    if (!account) return fail(404, 'no_account', '账号不存在')
    return ok(publicProfile(account))
  }

  function setCharacter(username, characterId) {
    const account = store.getAccount(username)
    if (!account) return fail(404, 'no_account', '账号不存在')
    if (!CHARACTER_IDS.includes(characterId)) return fail(400, 'invalid', '没有这个角色')
    const progression = progressionOf(account)
    if (!progression.unlockedCharacters.includes(characterId)) {
      return fail(403, 'locked', '这个角色还没解锁：先在赛区里击败它，或用多余的钱解锁图鉴')
    }
    const changing = Boolean(account.characterId) && account.characterId !== characterId
    if (changing && account.savedMatch && !isBroke(account.balance)) {
      return fail(409, 'locked', '对局进行中，破产重新开始后才能更换角色')
    }
    account.characterId = characterId
    // 换角色后当前赛季对手池若撞上本家，交给读取时规范化重建（客户端会用同一规则同步）
    account.progression = progressionOf(account)
    return commit(account)
  }

  function applyRoundOutcome(username, payload = {}) {
    const account = store.getAccount(username)
    if (!account) return fail(404, 'no_account', '账号不存在')
    const balanceRaw = Number(payload.balance)
    if (!Number.isFinite(balanceRaw)) return fail(400, 'invalid', '缺少结算余额')
    const balance = Math.round(balanceRaw)
    if (Math.abs(balance) > 1e9) return fail(400, 'invalid', '结算余额超出范围')
    const draw = Boolean(payload.draw)
    const winnerRaw = Number(payload.winnerIndex)
    const winnerIndex = payload.winnerIndex !== null && payload.winnerIndex !== undefined && Number.isFinite(winnerRaw)
      ? Math.round(winnerRaw)
      : null
    if (winnerIndex !== null && (winnerIndex < 0 || winnerIndex > 3)) return fail(400, 'invalid', '赢家座位不合法')
    const humanWon = !draw && winnerIndex === 0
    const deltaRaw = Number(payload.humanDelta)
    const humanDelta = Number.isFinite(deltaRaw) ? Math.max(-1e9, Math.min(1e9, Math.round(deltaRaw))) : 0
    const clears = Math.min(10, countOrZero(payload.clears))
    const bankrupt = payload.bankrupt === true || isBroke(balance)
    const progression = clears > 0 ? progressionOf(account) : null
    account.balance = balance
    account.stats = {
      rounds: account.stats.rounds + 1,
      wins: account.stats.wins + (humanWon ? 1 : 0),
      netScore: clears > 0 ? 0 : account.stats.netScore + humanDelta,
      bankruptcies: account.stats.bankruptcies + (bankrupt ? 1 : 0),
      clears: account.stats.clears + clears,
    }
    // 旧版「夺冠 clears+1」接口：同步记入吉安赛区冠军数（新客户端走整档保存自带 progression）
    if (progression) {
      account.progression = {
        ...progression,
        championships: { ...progression.championships, jian: progression.championships.jian + clears },
      }
    }
    return commit(account)
  }

  function saveMatch(username, snapshot) {
    const account = store.getAccount(username)
    if (!account) return fail(404, 'no_account', '账号不存在')
    let savedMatch = normalizeSavedMatch(snapshot, TABLE_RULES_VERSION)
    if (!savedMatch) return fail(400, 'invalid', '存档数据不合法')
    savedMatch.eliminated = mergeEliminatedRivals(account.savedMatch, savedMatch)
    savedMatch.updatedAt = stamp()
    account.savedMatch = savedMatch
    return commit(account)
  }

  function clearMatch(username) {
    const account = store.getAccount(username)
    if (!account) return fail(404, 'no_account', '账号不存在')
    if (account.savedMatch) account.savedMatch = null
    return commit(account)
  }

  /**
   * 整档保存（客户端「保存」键 / 自动保存都走这里）：带 baseRev 做乐观并发校验。
   * baseRev 与服务端 rev 不一致时返回 409 conflict + 云端当前档案，由用户决定保留哪一份，
   * 不再像旧版命令队列那样「后写覆盖」。
   */
  function saveProfile(username, baseRev, snapshot) {
    const account = store.getAccount(username)
    if (!account) return fail(404, 'no_account', '账号不存在')
    const currentRev = Number.isInteger(account.rev) && account.rev > 0 ? account.rev : 1
    if (Number(baseRev) !== currentRev) {
      return {
        status: 409,
        body: {
          ok: false,
          code: 'conflict',
          error: '云端进度已在其他设备更新，请选择保留哪一份',
          profile: publicProfile(account),
        },
      }
    }
    const normalized = normalizeProfileSnapshot(snapshot)
    if (!normalized) return fail(400, 'invalid', '保存内容不合法')
    // 旧客户端（快照不带 progression）保存时保留云端已有赛区进度，不要被打回吉安
    const snapshotHasProgression = Boolean(
      snapshot && typeof snapshot === 'object' && snapshot.progression && typeof snapshot.progression === 'object',
    )
    // 对局中（保存前账号已有未打完存档且未破产）不能借整档保存换角色；
    // 用保存前状态判断，因为「大厅换角色 → 开新局产生存档」在一次保存里是合法的。
    const changingCharacter = Boolean(account.characterId) && normalized.characterId !== '' && normalized.characterId !== account.characterId
    if (changingCharacter && account.savedMatch && !isBroke(account.balance)) {
      return fail(409, 'locked', '对局进行中，破产重新开始后才能更换角色')
    }
    account.balance = normalized.balance
    account.stats = normalized.stats
    account.characterId = normalized.characterId
    account.baseAmount = DEFAULT_BASE_AMOUNT
    account.progression = snapshotHasProgression ? normalized.progression : progressionOf(account)
    let savedMatch = normalized.savedMatch
    if (savedMatch) {
      savedMatch.eliminated = mergeEliminatedRivals(account.savedMatch, savedMatch)
      savedMatch.updatedAt = stamp()
    }
    account.savedMatch = savedMatch
    return commit(account)
  }

  function restart(username) {
    const account = store.getAccount(username)
    if (!account) return fail(404, 'no_account', '账号不存在')
    if (!isBroke(account.balance)) return fail(409, 'not_broke', '余额还够，不用重新开始')
    // 恢复到起始资金（1000 元，与对手同额）。
    account.balance = startingBalance()
    account.stats = { ...account.stats, netScore: 0 }
    // 破产保留本轮闯关进度（savedMatch 里的对手名单/余额/已击败名单）
    return commit(account)
  }

  /** 公开排行榜：只读，默认排除已退出排行榜的账号，不暴露余额等隐私。 */
  function getLeaderboard(options = {}) {
    const accounts = typeof store.listAccounts === 'function' ? store.listAccounts() : []
    const summary = buildLeaderboard(accounts, { now: stamp(), top: options.top })
    return { status: 200, body: { ok: true, ...summary } }
  }

  return {
    register,
    login,
    importAccount,
    getProfile,
    setCharacter,
    applyRoundOutcome,
    saveMatch,
    clearMatch,
    saveProfile,
    restart,
    getLeaderboard,
  }
}

/** 内存版 store（测试用）；真实磁盘存储在 server.mjs。 */
export function createMemoryAccountStore(seed = {}) {
  const accounts = new Map()
  for (const [username, account] of Object.entries(seed)) accounts.set(username, cloneAccount(account))
  return {
    getAccount: (username) => {
      const account = accounts.get(username)
      return account ? cloneAccount(account) : null
    },
    putAccount: (account) => {
      accounts.set(account.username, cloneAccount(account))
    },
    listAccounts: () => [...accounts.values()].map(cloneAccount),
  }
}


/**
 * 限流用真实客户端 IP：nginx 反代用 `X-Real-IP: $remote_addr` 覆盖，优先取它；
 * `X-Forwarded-For` 可能被客户端自带假值污染，只认最后一段（最靠近服务的一跳追加的地址）。
 */
export function resolveClientIp(headers, remoteAddress) {
  const real = headers?.['x-real-ip']
  if (typeof real === 'string' && real.trim()) return real.trim()
  const forwarded = headers?.['x-forwarded-for']
  if (typeof forwarded === 'string' && forwarded.trim()) {
    const last = forwarded.split(',').pop().trim()
    if (last) return last
  }
  return remoteAddress || 'unknown'
}

export const __test__ = { sanitizeImportedAccount, normalizeSavedMatch, normalizeStats, normalizeProfileSnapshot, mergeEliminatedRivals }
