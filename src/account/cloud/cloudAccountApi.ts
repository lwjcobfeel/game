// 云端账号接口客户端：与站点同源的 /api/account/*（nginx 反代到 NAS 上的账号服务容器）。
// 账号、密码哈希、余额、战绩、存档都存服务器，电脑浏览器 / 安卓 App / 手机浏览器登录同一账号即同一份数据。
// 保存采用「整档快照 + baseRev 版本校验」：云端已被别的设备改过时返回 409 conflict 和云端档案，
// 由用户自己选保留哪一份，不会静默覆盖。
import type { LocalAccountProfile, SavedLocalMatch } from '../local/localAccountStore'
import type { RegionProgression } from '../../game/core/local/regionProgression'
import type { RegionId } from '../../game/core/local/tableCharacters'

/** 保存协议版本：与服务端 accountCore.mjs 的 CLIENT_SCHEMA_VERSION 保持一致；旧页面缺少该字段会被拒收。 */
export const CLIENT_SCHEMA_VERSION = 5

export interface CloudAccountResult {
  ok: boolean
  /** 错误分类：network / bad_response / unauthorized / rate_limited / invalid / locked / exists / conflict / no_account / wrong_password / client_outdated / server ... */
  code?: string
  error?: string
  token?: string
  profile?: LocalAccountProfile
  /** 429 时服务器建议的等待秒数 */
  retryAfter?: number
}

/** 整档保存时提交的档案字段（username/时间戳/rev 由服务端维护）。 */
export interface CloudSaveSnapshot {
  balance: number
  characterId: string
  baseAmount: number
  stats: LocalAccountProfile['stats']
  savedMatch: SavedLocalMatch | null
  progression: RegionProgression
}

export interface CloudAccountApi {
  register(username: string, password: string): Promise<CloudAccountResult>
  login(username: string, password: string): Promise<CloudAccountResult>
  importAccount(account: unknown): Promise<CloudAccountResult>
  logout(token: string): Promise<CloudAccountResult>
  me(token: string): Promise<CloudAccountResult>
  /** baseRev 必须是上次从云端拿到的 rev；不一致时服务端返回 code=conflict 及云端当前 profile。 */
  save(token: string, baseRev: number, profile: CloudSaveSnapshot): Promise<CloudAccountResult>
}

const NETWORK_ERROR = '连不上账号服务器，请检查网络后重试'
const BAD_RESPONSE_ERROR = '账号服务器返回异常，请稍后再试'

function resolveApiBase(): string {
  try {
    const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '')
    return `${base}/api/account`
  } catch {
    return '/api/account'
  }
}

export function createCloudAccountApi(fetchImpl?: typeof fetch): CloudAccountApi {
  const doFetch: typeof fetch = fetchImpl ?? ((input, init) => fetch(input, init))
  const base = resolveApiBase()

  async function call(
    path: string,
    options: { method?: 'GET' | 'POST'; token?: string; body?: unknown } = {},
  ): Promise<CloudAccountResult> {
    try {
      const headers: Record<string, string> = {}
      if (options.body !== undefined) headers['Content-Type'] = 'application/json'
      if (options.token) headers.Authorization = `Bearer ${options.token}`
      const payload = options.body !== undefined && typeof options.body === 'object' && options.body !== null
        ? { ...(options.body as Record<string, unknown>), clientSchema: CLIENT_SCHEMA_VERSION }
        : options.body
      const response = await doFetch(`${base}/${path}`, {
        method: options.method ?? 'POST',
        headers,
        body: payload === undefined ? undefined : JSON.stringify(payload),
        cache: 'no-store',
        credentials: 'omit',
      })
      let data: unknown = null
      try {
        data = await response.json()
      } catch {
        data = null
      }
      if (!data || typeof data !== 'object' || typeof (data as { ok?: unknown }).ok !== 'boolean') {
        return { ok: false, code: 'bad_response', error: BAD_RESPONSE_ERROR }
      }
      return data as CloudAccountResult
    } catch {
      return { ok: false, code: 'network', error: NETWORK_ERROR }
    }
  }

  return {
    register: (username, password) => call('register', { body: { username, password } }),
    login: (username, password) => call('login', { body: { username, password } }),
    importAccount: (account) => call('import', { body: { account } }),
    logout: (token) => call('logout', { token, body: {} }),
    me: (token) => call('me', { method: 'GET', token }),
    save: (token, baseRev, profile) => call('save', { token, body: { baseRev, profile } }),
  }
}

export const cloudAccountApi = createCloudAccountApi()

/** 公开排行榜条目（只读，不含余额/底注等隐私）。 */
export interface LeaderboardEntry {
  rank: number
  username: string
  characterId: string
  highestRegion: RegionId
  championships: number
  wins: number
  rounds: number
}

export interface LeaderboardResult {
  ok: boolean
  code?: string
  error?: string
  totalPlayers?: number
  activePlayers?: number
  rankedPlayers?: number
  entries?: LeaderboardEntry[]
  generatedAt?: number
}

const LEADERBOARD_ERROR = '排行榜暂时拉不到，稍后再试'

/** 拉取公开排行榜（无需登录）：总玩家数、近 7 天活跃人数与榜单。 */
export async function fetchAccountLeaderboard(fetchImpl?: typeof fetch): Promise<LeaderboardResult> {
  const doFetch: typeof fetch = fetchImpl ?? ((input, init) => fetch(input, init))
  try {
    const response = await doFetch(`${resolveApiBase()}/leaderboard`, { method: 'GET', cache: 'no-store', credentials: 'omit' })
    let data: unknown = null
    try {
      data = await response.json()
    } catch {
      data = null
    }
    if (!data || typeof data !== 'object' || typeof (data as { ok?: unknown }).ok !== 'boolean') {
      return { ok: false, code: 'bad_response', error: LEADERBOARD_ERROR }
    }
    return data as LeaderboardResult
  } catch {
    return { ok: false, code: 'network', error: '连不上账号服务器，请检查网络后重试' }
  }
}
