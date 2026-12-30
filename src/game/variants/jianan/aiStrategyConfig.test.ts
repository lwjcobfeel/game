import { describe, expect, it } from 'vitest'
import {
  AI_STRATEGY_ROLLOUT,
  DEFAULT_AI_STRATEGY_PARAMS,
  isStrategyEnabledFor,
  productionAiExperiment,
  resolveStrategyParams,
  settingsOfExperiment,
  stableRolloutBucket,
} from './aiStrategyConfig'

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
})
