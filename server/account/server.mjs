// 吉安麻将·云端账号服务（HTTP 入口）。
// 运行：node server.mjs（默认监听 0.0.0.0:5280，数据目录 /data 或环境变量 DATA_DIR）。
// 数据：accounts.json（账号）/ sessions.json（登录令牌）/ backups/（每日备份 accounts-YYYY-MM-DD.json 保留 14 份；
// 账号重置前快照 accounts-reset-*.json 由 scripts/account-reset.mjs 保留最近 5 份）；
// 落盘统一用 AES-256-GCM 加密（密钥来自 ACCOUNT_KEY_FILE，默认 /run/secrets/account.key，
// 与数据目录分开放，单拿数据文件解不开）；旧明文文件启动时自动重新加密写回。
// 通过站点 nginx 的 /api/account/ 反向代理对外提供；全部 JSON，无第三方依赖。

import { createServer } from 'node:http'
import { createHash, timingSafeEqual } from 'node:crypto'
import {
  copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import {
  CLIENT_OUTDATED_RESPONSE, createAccountService, createRateLimiter, defaultRandomHex,
  isClientSchemaSupported, resolveClientIp, STORE_VERSION,
} from './accountCore.mjs'
import { createFileCipher, parseKeyMaterial } from './fileCrypto.mjs'
import {
  DEFAULT_AI_STRATEGY_CONFIG, cloneAiStrategyConfig, sanitizeStoredAiStrategyConfig, validateAiStrategyConfig,
} from './aiStrategyRules.mjs'

const PORT = Number(process.env.PORT) || 5280
const HOST = process.env.HOST || '0.0.0.0'
const DATA_DIR = process.env.DATA_DIR || '/data'
const KEY_FILE = process.env.ACCOUNT_KEY_FILE || '/run/secrets/account.key'
const MAX_BODY_BYTES = 64 * 1024
const SESSION_TTL_MS = 180 * 24 * 60 * 60 * 1000 // 登录令牌半年有效
const BACKUP_KEEP = 14

function fatal(message) {
  console.error(`[account] 启动失败：${message}`)
  process.exit(1)
}

if (!existsSync(KEY_FILE)) {
  fatal(`找不到数据加密密钥文件 ${KEY_FILE}（需 32 字节，十六进制或 base64，权限 600；可用 openssl rand -hex 32 生成）`)
}
const keyMaterial = parseKeyMaterial(readFileSync(KEY_FILE, 'utf8'))
if (!keyMaterial) fatal(`密钥文件 ${KEY_FILE} 格式不对，需要 32 字节（64 位十六进制或 base64）`)
const cipher = await createFileCipher(keyMaterial)

mkdirSync(DATA_DIR, { recursive: true })
const BACKUP_DIR = join(DATA_DIR, 'backups')
mkdirSync(BACKUP_DIR, { recursive: true })
const ACCOUNTS_FILE = join(DATA_DIR, 'accounts.json')
const SESSIONS_FILE = join(DATA_DIR, 'sessions.json')
const AI_STRATEGY_FILE = join(DATA_DIR, 'ai-strategy.json')
const ADMIN_KEY_FILE = process.env.AI_ADMIN_KEY_FILE || '/run/secrets/ai-admin.key'
const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000

function isEnvelopeText(raw) {
  try {
    return cipher.isEnvelope(JSON.parse(raw))
  } catch {
    return false
  }
}

async function readDecrypted(file, fallback) {
  if (!existsSync(file)) return { value: fallback, plaintext: false }
  try {
    const raw = readFileSync(file, 'utf8')
    const plaintext = !isEnvelopeText(raw)
    const text = await cipher.open(raw)
    const parsed = JSON.parse(text)
    return { value: parsed && typeof parsed === 'object' ? parsed : fallback, plaintext }
  } catch (error) {
    // 已存在的文件解不开（密钥不对 / 文件损坏）：直接终止，绝不拿空数据覆盖。
    fatal(`读取 ${file} 失败（${error.message}）；请确认密钥文件与数据匹配、原文件未被改动`)
  }
}

async function writeJsonAtomic(file, value) {
  const sealed = await cipher.seal(JSON.stringify(value))
  const tmp = `${file}.tmp-${process.pid}`
  writeFileSync(tmp, sealed, { encoding: 'utf8', mode: 0o600 })
  renameSync(tmp, file)
}

function todayKey() {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** 之前版本留下的明文备份：逐份加密写回（内容不变，只换存储形态）。 */
async function migratePlaintextBackups() {
  for (const name of readdirSync(BACKUP_DIR)) {
    if (!/^accounts-\d{4}-\d{2}-\d{2}\.json$/.test(name)) continue
    const file = join(BACKUP_DIR, name)
    try {
      const raw = readFileSync(file, 'utf8')
      if (isEnvelopeText(raw)) continue
      JSON.parse(raw)
      const tmp = `${file}.tmp-${process.pid}`
      writeFileSync(tmp, await cipher.seal(raw), { encoding: 'utf8', mode: 0o600 })
      renameSync(tmp, file)
    } catch (error) {
      console.error(`[account] 加密旧备份 ${name} 失败：${error.message}`)
    }
  }
}

/** 每日首次写入前把当前账号文件留一份（已是密文，直接复制）。 */
function backupAccountsFile() {
  try {
    if (!existsSync(ACCOUNTS_FILE)) return
    const target = join(BACKUP_DIR, `accounts-${todayKey()}.json`)
    if (!existsSync(target)) {
      copyFileSync(ACCOUNTS_FILE, target)
      const keep = readdirSync(BACKUP_DIR).filter((name) => /^accounts-\d{4}-\d{2}-\d{2}\.json$/.test(name)).sort()
      while (keep.length > BACKUP_KEEP) {
        const oldest = keep.shift()
        try { unlinkSync(join(BACKUP_DIR, oldest)) } catch { /* 忽略清理失败 */ }
      }
    }
  } catch (error) {
    console.error(`[account] 备份失败：${error.message}`)
  }
}

// ── 账号存储 ──
const accountsLoad = await readDecrypted(ACCOUNTS_FILE, { version: STORE_VERSION, accounts: {} })
let accountsData = accountsLoad.value
if (!accountsData.accounts || typeof accountsData.accounts !== 'object') accountsData = { version: STORE_VERSION, accounts: {} }
const accounts = new Map(Object.entries(accountsData.accounts))

// 写盘走串行队列：保证按调用顺序落盘，响应前可 await 完成。
let accountsWriteChain = Promise.resolve()
function queueAccountsPersist() {
  accountsWriteChain = accountsWriteChain.then(async () => {
    backupAccountsFile()
    accountsData = { version: STORE_VERSION, accounts: Object.fromEntries(accounts), updatedAt: Date.now() }
    await writeJsonAtomic(ACCOUNTS_FILE, accountsData)
  }).catch((error) => {
    console.error(`[account] 写盘失败：${error.message}`)
  })
  return accountsWriteChain
}

const accountStore = {
  getAccount(username) {
    const account = accounts.get(username)
    return account ? JSON.parse(JSON.stringify(account)) : null
  },
  putAccount(account) {
    accounts.set(account.username, JSON.parse(JSON.stringify(account)))
    queueAccountsPersist()
  },
  listAccounts() {
    return Array.from(accounts.values(), (account) => JSON.parse(JSON.stringify(account)))
  },
}

// ── 会话（登录令牌）──
const sessionsLoad = await readDecrypted(SESSIONS_FILE, { sessions: {} })
const sessionsData = sessionsLoad.value
const sessions = new Map(Object.entries(sessionsData.sessions && typeof sessionsData.sessions === 'object' ? sessionsData.sessions : {}))

let sessionsWriteChain = Promise.resolve()
function queueSessionsPersist() {
  sessionsWriteChain = sessionsWriteChain.then(async () => {
    await writeJsonAtomic(SESSIONS_FILE, { sessions: Object.fromEntries(sessions), updatedAt: Date.now() })
  }).catch((error) => {
    console.error(`[account] 会话写盘失败：${error.message}`)
  })
  return sessionsWriteChain
}

function createSession(username) {
  const token = defaultRandomHex(24)
  sessions.set(token, { username, createdAt: Date.now() })
  queueSessionsPersist()
  return token
}

function getSession(token) {
  if (!token) return null
  const session = sessions.get(token)
  if (!session) return null
  if (Date.now() - (session.createdAt || 0) > SESSION_TTL_MS) {
    sessions.delete(token)
    queueSessionsPersist()
    return null
  }
  if (!accounts.has(session.username)) return null
  return session
}

function deleteSession(token) {
  if (!token) return
  if (sessions.delete(token)) queueSessionsPersist()
}

// 清理过期会话（启动时一次 + 每日一次）
function pruneSessions() {
  let changed = false
  for (const [token, session] of sessions) {
    if (Date.now() - (session.createdAt || 0) > SESSION_TTL_MS || !accounts.has(session.username)) {
      sessions.delete(token)
      changed = true
    }
  }
  if (changed) queueSessionsPersist()
}
pruneSessions()
setInterval(pruneSessions, 24 * 60 * 60 * 1000).unref()

// ── AI 策略后台（公开读配置；管理密钥登录后才能改）──
function loadAdminKey() {
  const envKey = typeof process.env.AI_ADMIN_KEY === 'string' ? process.env.AI_ADMIN_KEY.trim() : ''
  if (envKey) return envKey
  try {
    if (existsSync(ADMIN_KEY_FILE)) return readFileSync(ADMIN_KEY_FILE, 'utf8').trim()
  } catch (error) {
    console.error(`[account] 读取 AI 后台管理密钥失败：${error.message}`)
  }
  return ''
}
const adminKey = loadAdminKey()
if (!adminKey) {
  console.warn('[account] 未配置 AI 后台管理密钥（AI_ADMIN_KEY 或 AI_ADMIN_KEY_FILE），AI 策略后台暂不可写入')
}

function secretDigest(text) {
  return createHash('sha256').update(String(text)).digest()
}

function adminKeyMatches(input) {
  if (!adminKey || typeof input !== 'string' || !input) return false
  return timingSafeEqual(secretDigest(input), secretDigest(adminKey))
}

// 后台登录令牌只放内存：账号服务重启后需要重新输入管理密钥，不落盘。
const adminSessions = new Map()
function pruneAdminSessions() {
  const now = Date.now()
  for (const [token, expiresAt] of adminSessions) {
    if (expiresAt <= now) adminSessions.delete(token)
  }
}
setInterval(pruneAdminSessions, 60 * 60 * 1000).unref()

function createAdminSession() {
  pruneAdminSessions()
  const token = defaultRandomHex(32)
  const expiresAt = Date.now() + ADMIN_SESSION_TTL_MS
  adminSessions.set(token, expiresAt)
  return { token, expiresAt }
}

function adminSessionOf(req) {
  const token = bearerToken(req)
  if (!token) return null
  const expiresAt = adminSessions.get(token)
  if (!expiresAt) return null
  if (expiresAt <= Date.now()) {
    adminSessions.delete(token)
    return null
  }
  return { token, expiresAt }
}

const aiStrategyLoad = await readDecrypted(AI_STRATEGY_FILE, null)
let aiStrategyStored = null
if (aiStrategyLoad.value && typeof aiStrategyLoad.value === 'object' && aiStrategyLoad.value.config) {
  const checked = validateAiStrategyConfig(aiStrategyLoad.value.config)
  if (checked.ok) {
    aiStrategyStored = {
      config: checked.config,
      updatedAt: typeof aiStrategyLoad.value.updatedAt === 'string' ? aiStrategyLoad.value.updatedAt : null,
    }
  } else {
    console.warn(`[account] ai-strategy.json 配置不合法，已回退默认：${checked.error}`)
  }
}

let aiStrategyWriteChain = Promise.resolve()
function queueAiStrategyPersist(snapshot) {
  aiStrategyWriteChain = aiStrategyWriteChain.then(async () => {
    await writeJsonAtomic(AI_STRATEGY_FILE, snapshot)
  }).catch((error) => {
    console.error(`[account] AI 策略配置写盘失败：${error.message}`)
  })
  return aiStrategyWriteChain
}

function currentAiStrategyResponse() {
  const builtIn = !aiStrategyStored
  const config = builtIn ? cloneAiStrategyConfig(DEFAULT_AI_STRATEGY_CONFIG) : aiStrategyStored.config
  return {
    ok: true,
    config: cloneAiStrategyConfig(config),
    updatedAt: aiStrategyStored?.updatedAt ?? null,
    builtIn,
  }
}

const ADMIN_UNAUTHORIZED = {
  status: 401,
  body: { ok: false, code: 'unauthorized', error: '后台登录已失效，请重新输入管理密钥' },
}

// 启动时把旧的明文账号/会话/备份文件重新写成密文（已有密文的不动）
const legacyPlaintext = accountsLoad.plaintext || sessionsLoad.plaintext
if (accountsLoad.plaintext && existsSync(ACCOUNTS_FILE)) {
  await writeJsonAtomic(ACCOUNTS_FILE, { version: STORE_VERSION, accounts: Object.fromEntries(accounts), updatedAt: Date.now() })
}
if (sessionsLoad.plaintext && existsSync(SESSIONS_FILE)) {
  await writeJsonAtomic(SESSIONS_FILE, { sessions: Object.fromEntries(sessions), updatedAt: Date.now() })
}
await migratePlaintextBackups()

// ── 业务服务 ──
const service = createAccountService({ store: accountStore })

// ── 限流（按真实客户端 IP：经 nginx 反代后优先 X-Real-IP，XFF 只认最后一段）──
const limiters = {
  login: createRateLimiter({ windowMs: 15 * 60_000, max: 12 }),
  register: createRateLimiter({ windowMs: 60 * 60_000, max: 10 }),
  importAccount: createRateLimiter({ windowMs: 60 * 60_000, max: 20 }),
  read: createRateLimiter({ windowMs: 60_000, max: 240 }),
  write: createRateLimiter({ windowMs: 60_000, max: 120 }),
  strategyRead: createRateLimiter({ windowMs: 60_000, max: 120 }),
  adminLogin: createRateLimiter({ windowMs: 15 * 60_000, max: 10 }),
  adminWrite: createRateLimiter({ windowMs: 60_000, max: 30 }),
}

function clientIp(req) {
  return resolveClientIp(req.headers, req.socket.remoteAddress)
}

// ── HTTP ──
function send(res, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
    'Content-Length': Buffer.byteLength(payload),
  })
  res.end(payload)
}

/** 消耗一次限流额度；超限时直接回 429 并返回 true（调用方直接 return）。 */
function limited(req, res, key, limiter) {
  const verdict = limiter.consume(key)
  if (verdict.allowed) return false
  send(res, 429, {
    ok: false, code: 'rate_limited', error: `操作太频繁，请 ${verdict.retryAfterSec} 秒后再试`, retryAfter: verdict.retryAfterSec,
  }, { 'Retry-After': String(verdict.retryAfterSec) })
  return true
}

function withSession(result, username) {
  if (!result.body?.ok || !username) return result
  const token = createSession(username)
  return { status: result.status, body: { ...result.body, token } }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('payload too large'), { status: 413, code: 'too_large' }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', (error) => reject(Object.assign(error, { status: 400, code: 'invalid' })))
  })
}

async function parseJsonBody(req) {
  const raw = await readBody(req)
  if (!raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('not an object')
    }
    return parsed
  } catch {
    throw Object.assign(new Error('bad json'), { status: 400, code: 'invalid' })
  }
}

function bearerToken(req) {
  const header = req.headers.authorization || ''
  const match = /^Bearer\s+([a-f0-9]{32,96})$/i.exec(header.trim())
  return match ? match[1].toLowerCase() : ''
}

function authed(req) {
  const token = bearerToken(req)
  const session = getSession(token)
  if (!session) return { token, username: null }
  return { token, username: session.username }
}

const UNAUTHORIZED = { status: 401, body: { ok: false, code: 'unauthorized', error: '登录状态已失效，请重新登录' } }
// handler 已经自己写回响应（429 等）时的返回值
const RESPONDED = null

const routes = {
  'GET /api/account/health': async () => ({
    status: 200,
    body: { ok: true, accounts: accounts.size, version: STORE_VERSION, encrypted: true, time: Date.now() },
  }),

  // 公开排行榜（无需登录）：总玩家数 / 近 7 天活跃人数 / 榜单；不含余额、底注等隐私
  'GET /api/account/leaderboard': async (req, res) => {
    if (limited(req, res, `read:${clientIp(req)}`, limiters.read)) return RESPONDED
    return service.getLeaderboard()
  },

  // AI 策略配置（公开读，客户端启动/定时刷新用；不含任何隐私）
  'GET /api/account/ai-strategy': async (req, res) => {
    if (limited(req, res, `strategy-read:${clientIp(req)}`, limiters.strategyRead)) return RESPONDED
    return { status: 200, body: currentAiStrategyResponse() }
  },

  // 后台登录：用部署时生成的管理密钥换 12 小时有效的后台令牌
  'POST /api/account/ai-strategy/admin/login': async (req, res) => {
    const ip = clientIp(req)
    if (limited(req, res, `admin-login:${ip}`, limiters.adminLogin)) return RESPONDED
    if (!adminKey) {
      return {
        status: 503,
        body: { ok: false, code: 'admin_disabled', error: '后台管理密钥未配置，请先在 NAS 上启动/重启账号服务生成密钥' },
      }
    }
    const body = await parseJsonBody(req)
    if (!adminKeyMatches(body.key)) {
      return { status: 401, body: { ok: false, code: 'wrong_key', error: '管理密钥不正确' } }
    }
    limiters.adminLogin.reset(`admin-login:${ip}`)
    const session = createAdminSession()
    return { status: 200, body: { ok: true, ...session } }
  },

  'POST /api/account/ai-strategy/admin/logout': async (req) => {
    const session = adminSessionOf(req)
    if (session) adminSessions.delete(session.token)
    return { status: 200, body: { ok: true } }
  },

  'GET /api/account/ai-strategy/admin/session': async (req, res) => {
    if (limited(req, res, `strategy-read:${clientIp(req)}`, limiters.strategyRead)) return RESPONDED
    const session = adminSessionOf(req)
    if (!session) return ADMIN_UNAUTHORIZED
    return { status: 200, body: { ok: true, expiresAt: session.expiresAt } }
  },

  // 保存 AI 策略配置（需要后台登录令牌）；严格校验后加密落盘，客户端最多 30 秒内拉到
  'POST /api/account/ai-strategy': async (req, res) => {
    const session = adminSessionOf(req)
    if (!session) return ADMIN_UNAUTHORIZED
    if (limited(req, res, `admin-write:${clientIp(req)}`, limiters.adminWrite)) return RESPONDED
    const body = await parseJsonBody(req)
    const checked = validateAiStrategyConfig(body.config)
    if (!checked.ok) return { status: 400, body: { ok: false, code: 'invalid', error: checked.error } }
    const snapshot = {
      version: 1,
      config: checked.config,
      updatedAt: new Date().toISOString(),
    }
    aiStrategyStored = { config: snapshot.config, updatedAt: snapshot.updatedAt }
    await queueAiStrategyPersist(snapshot)
    return { status: 200, body: currentAiStrategyResponse() }
  },

  'POST /api/account/register': async (req, res) => {
    if (limited(req, res, `register:${clientIp(req)}`, limiters.register)) return RESPONDED
    const body = await parseJsonBody(req)
    const result = await service.register(body)
    return withSession(result, result.body?.profile?.username)
  },

  'POST /api/account/login': async (req, res) => {
    const ip = clientIp(req)
    if (limited(req, res, `login-ip:${ip}`, limiters.login)) return RESPONDED
    const body = await parseJsonBody(req)
    const rawUsername = typeof body.username === 'string' ? body.username.trim() : ''
    if (rawUsername && limited(req, res, `login-user:${rawUsername}`, limiters.login)) return RESPONDED
    const result = await service.login(body)
    if (result.body?.ok) {
      limiters.login.reset(`login-ip:${ip}`)
      if (rawUsername) limiters.login.reset(`login-user:${rawUsername}`)
    }
    return withSession(result, result.body?.profile?.username)
  },

  'POST /api/account/import': async (req, res) => {
    if (limited(req, res, `import:${clientIp(req)}`, limiters.importAccount)) return RESPONDED
    const body = await parseJsonBody(req)
    if (!isClientSchemaSupported(body)) return CLIENT_OUTDATED_RESPONSE
    const account = body.account ?? body
    const result = await service.importAccount(account)
    return withSession(result, result.body?.profile?.username)
  },

  'POST /api/account/logout': async (req) => {
    const { token } = authed(req)
    deleteSession(token)
    return { status: 200, body: { ok: true } }
  },

  'GET /api/account/me': async (req, res) => {
    if (limited(req, res, `read:${clientIp(req)}`, limiters.read)) return RESPONDED
    const { username } = authed(req)
    if (!username) return UNAUTHORIZED
    return service.getProfile(username)
  },

  'POST /api/account/save': async (req, res) => {
    if (limited(req, res, `write:${clientIp(req)}`, limiters.write)) return RESPONDED
    const { username } = authed(req)
    if (!username) return UNAUTHORIZED
    const body = await parseJsonBody(req)
    if (!isClientSchemaSupported(body)) return CLIENT_OUTDATED_RESPONSE
    return service.saveProfile(username, body.baseRev, body.profile ?? body.snapshot)
  },

  'POST /api/account/character': async (req, res) => {
    if (limited(req, res, `write:${clientIp(req)}`, limiters.write)) return RESPONDED
    const { username } = authed(req)
    if (!username) return UNAUTHORIZED
    const body = await parseJsonBody(req)
    if (!isClientSchemaSupported(body)) return CLIENT_OUTDATED_RESPONSE
    return service.setCharacter(username, body.characterId)
  },

  'POST /api/account/round-outcome': async (req, res) => {
    if (limited(req, res, `write:${clientIp(req)}`, limiters.write)) return RESPONDED
    const { username } = authed(req)
    if (!username) return UNAUTHORIZED
    const body = await parseJsonBody(req)
    if (!isClientSchemaSupported(body)) return CLIENT_OUTDATED_RESPONSE
    return service.applyRoundOutcome(username, body)
  },

  'POST /api/account/saved-match': async (req, res) => {
    if (limited(req, res, `write:${clientIp(req)}`, limiters.write)) return RESPONDED
    const { username } = authed(req)
    if (!username) return UNAUTHORIZED
    const body = await parseJsonBody(req)
    if (!isClientSchemaSupported(body)) return CLIENT_OUTDATED_RESPONSE
    return service.saveMatch(username, body.snapshot ?? body)
  },

  'POST /api/account/clear-match': async (req, res) => {
    if (limited(req, res, `write:${clientIp(req)}`, limiters.write)) return RESPONDED
    const { username } = authed(req)
    if (!username) return UNAUTHORIZED
    const body = await parseJsonBody(req)
    if (!isClientSchemaSupported(body)) return CLIENT_OUTDATED_RESPONSE
    return service.clearMatch(username)
  },

  'POST /api/account/restart': async (req, res) => {
    if (limited(req, res, `write:${clientIp(req)}`, limiters.write)) return RESPONDED
    const { username } = authed(req)
    if (!username) return UNAUTHORIZED
    const body = await parseJsonBody(req)
    if (!isClientSchemaSupported(body)) return CLIENT_OUTDATED_RESPONSE
    return service.restart(username)
  },
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost')
  const key = `${req.method} ${url.pathname.replace(/\/+$/, '') || '/'}`
  const handler = routes[key]
  if (!handler) {
    send(res, 404, { ok: false, code: 'not_found', error: '接口不存在' })
    return
  }
  try {
    const result = await handler(req, res)
    if (result === RESPONDED || res.writableEnded) return
    // 账号/会话写入都在串行队列里：响应前等落盘，避免「客户端显示已保存、断电后丢失」
    await accountsWriteChain
    await sessionsWriteChain
    await aiStrategyWriteChain
    send(res, result.status, result.body)
  } catch (error) {
    if (res.writableEnded) return
    if (error?.status && error?.code) {
      send(res, error.status, { ok: false, code: error.code, error: error.code === 'too_large' ? '请求太大' : '请求格式不对' })
      return
    }
    console.error(`[account] ${key} 异常：`, error)
    send(res, 500, { ok: false, code: 'server', error: '账号服务器开小差了，请稍后再试' })
  }
})

server.listen(PORT, HOST, () => {
  console.log(`[account] listening on http://${HOST}:${PORT} data=${DATA_DIR} encrypted=true accounts=${accounts.size}${legacyPlaintext ? ' (migrated plaintext files)' : ''}`)
})
