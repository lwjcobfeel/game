// 线上 AI 策略配置同步：启动先读本机缓存，再向 /api/account/ai-strategy 拉最新；
// 每 30 秒、回到前台、网络恢复时再拉一次。失败时保留当前配置（离线仍按上次配置或代码默认玩）。
import {
  normalizeAiStrategyRuntimeConfig,
  setRemoteAiStrategyConfig,
  type AiStrategyRuntimeConfig,
} from './aiStrategyConfig'

export const AI_STRATEGY_CACHE_KEY = 'jianan.aiStrategy.v1'
export const AI_STRATEGY_REFRESH_MS = 30_000

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

interface CachedEnvelope {
  savedAt: number
  config: unknown
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

function strategyEndpoint(): string {
  try {
    const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '')
    return `${base}/api/account/ai-strategy`
  } catch {
    return '/api/account/ai-strategy'
  }
}

/** 解析 GET /api/account/ai-strategy 响应；格式不对返回 null，调用方保留旧配置。 */
export function parseAiStrategyPayload(payload: unknown): AiStrategyRuntimeConfig | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  const record = payload as { ok?: unknown; config?: unknown }
  if (record.ok !== true) return null
  return normalizeAiStrategyRuntimeConfig(record.config)
}

export function readCachedAiStrategy(storage: StorageLike | null = defaultStorage()): AiStrategyRuntimeConfig | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(AI_STRATEGY_CACHE_KEY)
    if (!raw) return null
    const envelope = JSON.parse(raw) as CachedEnvelope
    if (!envelope || typeof envelope !== 'object') return null
    return normalizeAiStrategyRuntimeConfig(envelope.config)
  } catch {
    return null
  }
}

export function writeCachedAiStrategy(
  config: AiStrategyRuntimeConfig,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!storage) return
  try {
    const envelope: CachedEnvelope = { savedAt: Date.now(), config }
    storage.setItem(AI_STRATEGY_CACHE_KEY, JSON.stringify(envelope))
  } catch {
    // 隐私模式/存储已满时静默放弃缓存，不影响本次拉取到的配置生效。
  }
}

export async function fetchAiStrategyConfig(
  fetchImpl: typeof fetch = fetch,
): Promise<AiStrategyRuntimeConfig | null> {
  try {
    const response = await fetchImpl(strategyEndpoint(), {
      method: 'GET',
      cache: 'no-store',
      credentials: 'omit',
    })
    if (!response.ok) return null
    return parseAiStrategyPayload(await response.json())
  } catch {
    return null
  }
}

/** 拉一次最新配置并应用到运行时、写入缓存；失败返回 null 且不动现有配置。 */
export async function refreshAiStrategyConfig(
  fetchImpl: typeof fetch = fetch,
  storage: StorageLike | null = defaultStorage(),
): Promise<AiStrategyRuntimeConfig | null> {
  const config = await fetchAiStrategyConfig(fetchImpl)
  if (!config) return null
  setRemoteAiStrategyConfig(config)
  writeCachedAiStrategy(config, storage)
  return config
}

let syncStarted = false

/** 应用启动时调用一次：先用缓存立即生效，再异步拉最新并定时/回前台刷新。 */
export function startAiStrategySync(): void {
  if (syncStarted) return
  syncStarted = true
  const cached = readCachedAiStrategy()
  if (cached) setRemoteAiStrategyConfig(cached)
  void refreshAiStrategyConfig()
  if (typeof window !== 'undefined') {
    window.setInterval(() => { void refreshAiStrategyConfig() }, AI_STRATEGY_REFRESH_MS)
    window.addEventListener('focus', () => { void refreshAiStrategyConfig() })
    window.addEventListener('online', () => { void refreshAiStrategyConfig() })
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void refreshAiStrategyConfig()
    })
  }
}

/** 测试用：允许重复调用 startAiStrategySync。 */
export function resetAiStrategySyncForTests(): void {
  syncStarted = false
}
