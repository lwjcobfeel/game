import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_AI_STRATEGY_CONFIG, cloneAiStrategyConfig, sanitizeStoredAiStrategyConfig, validateAiStrategyConfig,
} from './aiStrategyRules.mjs'

function validConfig() {
  return cloneAiStrategyConfig(DEFAULT_AI_STRATEGY_CONFIG)
}

test('default AI strategy config matches production defaults', () => {
  const config = validConfig()
  assert.equal(config.strategyV2, true)
  assert.deepEqual(config.params, {
    inertia: 0.55, exploration: 0.3, memoryWeight: 0.65, bubbleMode: 'key', archetype: true,
  })
  assert.deepEqual(config.rollout, { regions: [], minTier: null, maxTier: null, percent: 100 })
  const checked = validateAiStrategyConfig(config)
  assert.equal(checked.ok, true)
  assert.deepEqual(checked.config, config)
})

test('validateAiStrategyConfig accepts full edits and deduplicates regions', () => {
  const config = {
    strategyV2: false,
    params: { inertia: 0.8, exploration: 0.1234, memoryWeight: 0, bubbleMode: 'full', archetype: false },
    rollout: { regions: ['world', 'jian', 'world'], minTier: 2, maxTier: 4, percent: 35 },
  }
  const checked = validateAiStrategyConfig(config)
  assert.equal(checked.ok, true)
  assert.equal(checked.config.strategyV2, false)
  assert.equal(checked.config.params.exploration, 0.123)
  assert.deepEqual(checked.config.rollout, {
    regions: ['world', 'jian'], minTier: 2, maxTier: 4, percent: 35,
  })
})

test('validateAiStrategyConfig rejects missing fields, unknown keys, bad ranges and bad tiers', () => {
  const cases = [
    [null, '配置必须是一个对象'],
    [{ ...validConfig(), extra: 1 }, '不支持的字段：extra'],
    [{ ...validConfig(), strategyV2: 'yes' }, 'strategyV2 必须是布尔值'],
  ]
  for (const [raw, message] of cases) {
    const checked = validateAiStrategyConfig(raw)
    assert.equal(checked.ok, false)
    assert.match(checked.error, new RegExp(message))
  }

  const withParams = (patch) => {
    const config = validConfig()
    Object.assign(config.params, patch)
    return config
  }
  const withRollout = (patch) => {
    const config = validConfig()
    Object.assign(config.rollout, patch)
    return config
  }
  const bad = [
    [withParams({ inertia: 1.2 }), 'inertia 必须在 0~1 之间'],
    [withParams({ memoryWeight: Number.NaN }), 'memoryWeight 必须是数字'],
    [withParams({ bubbleMode: 'loud' }), 'bubbleMode 只能是 full、key 或 off'],
    [withParams({ archetype: 0 }), 'archetype 必须是布尔值'],
    [withParams({ typo: 1 }), 'params 含有不支持的字段：typo'],
    [withRollout({ regions: ['moon'] }), '未知赛区：moon'],
    [withRollout({ regions: 'jian' }), 'rollout.regions 必须是数组'],
    [withRollout({ minTier: 0 }), 'minTier 只能是 null 或 1~4 的整数'],
    [withRollout({ maxTier: 2.5 }), 'maxTier 只能是 null 或 1~4 的整数'],
    [withRollout({ minTier: 4, maxTier: 2 }), '最低档位不能高于最高档位'],
    [withRollout({ percent: 101 }), 'percent 必须是 0~100 的整数'],
    [withRollout({ percent: 33.5 }), 'percent 必须是 0~100 的整数'],
    [withRollout({ extra: true }), 'rollout 含有不支持的字段：extra'],
  ]
  for (const [raw, message] of bad) {
    const checked = validateAiStrategyConfig(raw)
    assert.equal(checked.ok, false, `expected rejection: ${message}`)
    assert.match(checked.error, new RegExp(message))
  }
})

test('sanitizeStoredAiStrategyConfig falls back to defaults for corrupted storage', () => {
  assert.deepEqual(sanitizeStoredAiStrategyConfig(null), DEFAULT_AI_STRATEGY_CONFIG)
  assert.deepEqual(sanitizeStoredAiStrategyConfig({ strategyV2: 'bad' }), DEFAULT_AI_STRATEGY_CONFIG)
  const edited = validConfig()
  edited.params.exploration = 0
  edited.rollout.percent = 50
  const sanitized = sanitizeStoredAiStrategyConfig(edited)
  assert.notEqual(sanitized, edited)
  assert.equal(sanitized.params.exploration, 0)
  assert.equal(sanitized.rollout.percent, 50)
  // 返回副本：外部修改不会污染默认常量
  sanitized.rollout.regions.push('jian')
  assert.deepEqual(DEFAULT_AI_STRATEGY_CONFIG.rollout.regions, [])
})
