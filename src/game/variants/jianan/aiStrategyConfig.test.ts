import { afterEach, describe, expect, it } from 'vitest'
import {
  AI_STRATEGY_ROLLOUT,
  DEFAULT_AI_STRATEGY_PARAMS,
  isStrategyEnabledFor,
  normalizeAiStrategyRuntimeConfig,
  productionAiExperiment,
  resolveStrategyParams,
  setRemoteAiStrategyConfig,
  settingsOfExperiment,
  stableRolloutBucket,
} from './aiStrategyConfig'

afterEach(() => {
  setRemoteAiStrategyConfig(null)
})

describe('AI 策略实验开关与灰度', () => {
  it('缺省启用新策略；strategyV2=false 时退回旧逻辑；参数可覆盖并夹在 0~1', () => {
    const defaults = settingsOfExperiment()
    expect(defaults.strategyV2).toBe(true)
    expect(defaults.params).toEqual(DEFAULT_AI_STRATEGY_PARAMS)

    const off = settingsOfExperiment({ strategyV2: false })
    expect(off.strategyV2).toBe(false)

    const tuned = settingsOfExperiment({
      strategy: { inertia: 4, exploration: -1, memoryWeight: 0.2, bubbleMode: 'off', archetype: false },
    })
    expect(tuned.strategyV2).toBe(true)
    expect(tuned.params.inertia).toBe(1)
    expect(tuned.params.exploration).toBe(0)
    expect(tuned.params.memoryWeight).toBe(0.2)
    expect(tuned.params.bubbleMode).toBe('off')
    expect(tuned.params.archetype).toBe(false)
    expect(resolveStrategyParams({ memoryWeight: Number.NaN }).memoryWeight)
      .toBe(DEFAULT_AI_STRATEGY_PARAMS.memoryWeight)
  })

  it('灰度规则：赛区/档位/名字稳定抽样同时满足才启用', () => {
    expect(isStrategyEnabledFor({ regions: ['jian'] }, { name: '青原土鸡', region: 'jian', tier: 1 })).toBe(true)
    expect(isStrategyEnabledFor({ regions: ['jian'] }, { name: '青原土鸡', region: 'world', tier: 4 })).toBe(false)
    expect(isStrategyEnabledFor({ regions: ['jian'] }, { name: '未知' })).toBe(false)
    expect(isStrategyEnabledFor({ minTier: 2, maxTier: 3 }, { name: 'a', region: 'jian', tier: 2 })).toBe(true)
    expect(isStrategyEnabledFor({ minTier: 2, maxTier: 3 }, { name: 'a', region: 'jian', tier: 4 })).toBe(false)

    const bucket = stableRolloutBucket('青原土鸡')
    expect(stableRolloutBucket('青原土鸡')).toBe(bucket)
    expect(isStrategyEnabledFor({ percent: 0 }, { name: '青原土鸡' })).toBe(false)
    expect(isStrategyEnabledFor({ percent: 100 }, { name: '青原土鸡' })).toBe(true)
    expect(isStrategyEnabledFor({ percent: bucket + 1 }, { name: '青原土鸡' })).toBe(true)
    if (bucket > 0) {
      expect(isStrategyEnabledFor({ percent: bucket }, { name: '青原土鸡' })).toBe(false)
    }
  })

  it('线上默认：已知对手全量开启并启用关键节点气泡；关闭灰度时退回旧策略', () => {
    expect(AI_STRATEGY_ROLLOUT).toEqual({})
    const experiment = productionAiExperiment({ name: '青原土鸡' })
    expect(experiment.strategyV2).toBe(true)
    expect(experiment.strategy?.bubbleMode).toBe('key')
    const resolved = settingsOfExperiment(experiment)
    expect(resolved.strategyV2).toBe(true)
    expect(resolved.params.bubbleMode).toBe('key')

    // 未知角色也能在默认全量规则下开启（不因查不到角色表而丢策略）
    expect(productionAiExperiment({ name: '测试角色' }).strategyV2).toBe(true)
  })

  it('远程配置归一化：缺省用生产默认、越界夹取、无效赛区过滤、坏档位区间视为不限', () => {
    expect(normalizeAiStrategyRuntimeConfig(null)).toBeNull()
    expect(normalizeAiStrategyRuntimeConfig([])).toBeNull()
    expect(normalizeAiStrategyRuntimeConfig('x')).toBeNull()

    const empty = normalizeAiStrategyRuntimeConfig({})
    expect(empty).toEqual({
      strategyV2: true,
      params: { inertia: 0.55, exploration: 0.3, memoryWeight: 0.65, bubbleMode: 'key', archetype: true },
      rollout: {},
    })

    const messy = normalizeAiStrategyRuntimeConfig({
      strategyV2: false,
      params: { inertia: 4, exploration: -1, memoryWeight: 0.2, bubbleMode: 'loud', archetype: false },
      rollout: { regions: ['jian', 'moon', 'jian'], minTier: 4, maxTier: 2, percent: 250 },
    })
    expect(messy).toEqual({
      strategyV2: false,
      params: { inertia: 1, exploration: 0, memoryWeight: 0.2, bubbleMode: 'key', archetype: false },
      rollout: { regions: ['jian'] },
    })

    const clampedPercent = normalizeAiStrategyRuntimeConfig({ rollout: { percent: -5 } })
    expect(clampedPercent?.rollout).toEqual({ percent: 0 })
    const validRange = normalizeAiStrategyRuntimeConfig({ rollout: { minTier: 2, maxTier: 3, percent: 40 } })
    expect(validRange?.rollout).toEqual({ minTier: 2, maxTier: 3, percent: 40 })
  })

  it('远程配置优先于代码内默认：参数、总开关与灰度都生效，清除后回到默认', () => {
    setRemoteAiStrategyConfig({
      strategyV2: true,
      params: { inertia: 0.9, exploration: 0.1, memoryWeight: 0.4, bubbleMode: 'off', archetype: false },
      rollout: { regions: ['jian'], minTier: 1, maxTier: 2, percent: 100 },
    })
    const jian = productionAiExperiment({ name: '青原土鸡' })
    expect(jian).toEqual({
      strategyV2: true,
      strategy: { inertia: 0.9, exploration: 0.1, memoryWeight: 0.4, bubbleMode: 'off', archetype: false },
    })
    // 非吉安赛区或 3 档以上：按灰度关闭，退回旧逻辑
    expect(productionAiExperiment({ name: '永新狗肉', region: 'jian', tier: 3 }).strategyV2).toBe(false)
    expect(productionAiExperiment({ name: '南昌拌粉', region: 'jiangxi', tier: 1 }).strategyV2).toBe(false)
    expect(settingsOfExperiment(jian).params.bubbleMode).toBe('off')

    setRemoteAiStrategyConfig({
      strategyV2: false,
      params: { inertia: 0.9, exploration: 0.1, memoryWeight: 0.4, bubbleMode: 'off', archetype: false },
      rollout: {},
    })
    expect(productionAiExperiment({ name: '青原土鸡' }).strategyV2).toBe(false)

    // 百分比 0：所有角色关闭
    setRemoteAiStrategyConfig({
      strategyV2: true,
      params: { inertia: 0.55, exploration: 0.3, memoryWeight: 0.65, bubbleMode: 'key', archetype: true },
      rollout: { percent: 0 },
    })
    expect(productionAiExperiment({ name: '青原土鸡' }).strategyV2).toBe(false)

    setRemoteAiStrategyConfig(null)
    const fallback = productionAiExperiment({ name: '青原土鸡' })
    expect(fallback.strategyV2).toBe(true)
    expect(fallback.strategy?.bubbleMode).toBe('key')
  })
})
