import { afterEach, describe, expect, it } from 'vitest'
import { getRemoteAiStrategyConfig, setRemoteAiStrategyConfig, type AiStrategyRuntimeConfig } from './aiStrategyConfig'
import {
  AI_STRATEGY_CACHE_KEY,
  parseAiStrategyPayload,
  readCachedAiStrategy,
  refreshAiStrategyConfig,
  writeCachedAiStrategy,
} from './aiStrategySync'

afterEach(() => {
  setRemoteAiStrategyConfig(null)
})

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    map,
    storage: {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => { map.set(key, value) },
    },
  }
}

const remoteConfig: AiStrategyRuntimeConfig = {
  strategyV2: true,
  params: { inertia: 0.8, exploration: 0.15, memoryWeight: 0.5, bubbleMode: 'off', archetype: false },
  rollout: { regions: ['jian', 'jiangxi'], minTier: 2, maxTier: 3, percent: 50 },
}

describe('AI 策略远程配置同步', () => {
  it('解析接口响应：成功归一化，失败或坏配置返回 null', () => {
    const parsed = parseAiStrategyPayload({
      ok: true,
      config: {
        strategyV2: true,
        params: { inertia: 0.8, exploration: 0.15, memoryWeight: 0.5, bubbleMode: 'off', archetype: false },
        rollout: { regions: ['jian', 'jiangxi'], minTier: 2, maxTier: 3, percent: 50 },
      },
    })
    expect(parsed).toEqual(remoteConfig)
    expect(parseAiStrategyPayload({ ok: false, config: remoteConfig })).toBeNull()
    expect(parseAiStrategyPayload({ ok: true, config: 'bad' })).toBeNull()
    expect(parseAiStrategyPayload(null)).toBeNull()
  })

  it('缓存读写：按原样往返，坏 JSON 不会抛错', () => {
    const { map, storage } = memoryStorage()
    expect(readCachedAiStrategy(storage)).toBeNull()
    writeCachedAiStrategy(remoteConfig, storage)
    expect(map.has(AI_STRATEGY_CACHE_KEY)).toBe(true)
    expect(readCachedAiStrategy(storage)).toEqual(remoteConfig)
    storage.setItem(AI_STRATEGY_CACHE_KEY, '{broken')
    expect(readCachedAiStrategy(storage)).toBeNull()
  })

  it('刷新成功：应用远程配置并写入缓存；失败时保留原配置', async () => {
    const { map, storage } = memoryStorage()
    let requestedUrl = ''
    let requestedMethod = ''
    const fetchOk = (async (url: string, init?: RequestInit) => {
      requestedUrl = url
      requestedMethod = init?.method ?? ''
      return {
        ok: true,
        json: async () => ({ ok: true, config: remoteConfig }),
      }
    }) as unknown as typeof fetch

    const applied = await refreshAiStrategyConfig(fetchOk, storage)
    expect(applied).toEqual(remoteConfig)
    expect(requestedUrl).toMatch(/\/api\/account\/ai-strategy$/)
    expect(requestedMethod).toBe('GET')
    expect(getRemoteAiStrategyConfig()).toEqual(remoteConfig)
    expect(JSON.parse(map.get(AI_STRATEGY_CACHE_KEY) ?? '{}').config).toEqual(remoteConfig)

    // 网络失败：返回 null，运行中的配置和缓存都不变
    const fetchFail = (async () => { throw new Error('offline') }) as unknown as typeof fetch
    expect(await refreshAiStrategyConfig(fetchFail, storage)).toBeNull()
    expect(getRemoteAiStrategyConfig()).toEqual(remoteConfig)
    expect(readCachedAiStrategy(storage)).toEqual(remoteConfig)

    // HTTP 非 200：也视为失败
    const fetchBadStatus = (async () => ({ ok: false, status: 503, json: async () => ({}) })) as unknown as typeof fetch
    expect(await refreshAiStrategyConfig(fetchBadStatus, storage)).toBeNull()
    expect(getRemoteAiStrategyConfig()).toEqual(remoteConfig)
  })
})
