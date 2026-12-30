// AI 策略后台配置的默认值与严格校验（纯函数，无 IO）。
// 配置由 /api/account/ai-strategy 读写，落盘为加密的 ai-strategy.json；
// 客户端 aiStrategyConfig.ts 里有一份同口径的默认值与宽容归一化逻辑（用于远程下发）。
// 参数含义与前端 AiStrategyParams / AiStrategyGrayRule 完全一致。

export const AI_STRATEGY_REGION_IDS = ['jian', 'jiangxi', 'china', 'world']
export const AI_STRATEGY_BUBBLE_MODES = ['full', 'key', 'off']
export const AI_STRATEGY_TIERS = [1, 2, 3, 4]

/** 线上默认配置：新策略全开、关键节点气泡、全赛区全档位全角色生效。 */
export const DEFAULT_AI_STRATEGY_CONFIG = Object.freeze({
  strategyV2: true,
  params: Object.freeze({
    inertia: 0.55,
    exploration: 0.3,
    memoryWeight: 0.65,
    bubbleMode: 'key',
    archetype: true,
  }),
  rollout: Object.freeze({
    regions: Object.freeze([]),
    minTier: null,
    maxTier: null,
    percent: 100,
  }),
})

const ROOT_KEYS = ['strategyV2', 'params', 'rollout']
const PARAM_KEYS = ['inertia', 'exploration', 'memoryWeight', 'bubbleMode', 'archetype']
const ROLLOUT_KEYS = ['regions', 'minTier', 'maxTier', 'percent']
const UNIT_PARAM_KEYS = ['inertia', 'exploration', 'memoryWeight']

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function fail(error) {
  return { ok: false, error }
}

function checkKeys(object, allowed, label) {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) return `${label} 含有不支持的字段：${key}`
  }
  return null
}

function round3(value) {
  return Math.round(value * 1000) / 1000
}

export function cloneAiStrategyConfig(config = DEFAULT_AI_STRATEGY_CONFIG) {
  return {
    strategyV2: Boolean(config.strategyV2),
    params: { ...config.params },
    rollout: { ...config.rollout, regions: [...(config.rollout.regions || [])] },
  }
}

/** 严格校验后台提交的完整配置；任何字段缺失、越界或类型不对都拒绝并给出中文原因。 */
export function validateAiStrategyConfig(raw) {
  if (!isPlainObject(raw)) return fail('配置必须是一个对象')
  const rootKeyError = checkKeys(raw, ROOT_KEYS, '配置')
  if (rootKeyError) return fail(rootKeyError)
  if (typeof raw.strategyV2 !== 'boolean') return fail('strategyV2 必须是布尔值')
  if (!isPlainObject(raw.params)) return fail('缺少 params 参数对象')
  if (!isPlainObject(raw.rollout)) return fail('缺少 rollout 灰度对象')

  const paramKeyError = checkKeys(raw.params, PARAM_KEYS, 'params')
  if (paramKeyError) return fail(paramKeyError)
  const params = {}
  for (const key of UNIT_PARAM_KEYS) {
    const value = raw.params[key]
    if (typeof value !== 'number' || !Number.isFinite(value)) return fail(`${key} 必须是数字`)
    if (value < 0 || value > 1) return fail(`${key} 必须在 0~1 之间`)
    params[key] = round3(value)
  }
  if (!AI_STRATEGY_BUBBLE_MODES.includes(raw.params.bubbleMode)) {
    return fail('bubbleMode 只能是 full、key 或 off')
  }
  params.bubbleMode = raw.params.bubbleMode
  if (typeof raw.params.archetype !== 'boolean') return fail('archetype 必须是布尔值')
  params.archetype = raw.params.archetype

  const rolloutKeyError = checkKeys(raw.rollout, ROLLOUT_KEYS, 'rollout')
  if (rolloutKeyError) return fail(rolloutKeyError)

  if (!Array.isArray(raw.rollout.regions)) return fail('rollout.regions 必须是数组')
  const regions = []
  for (const region of raw.rollout.regions) {
    if (!AI_STRATEGY_REGION_IDS.includes(region)) return fail(`未知赛区：${region}`)
    if (!regions.includes(region)) regions.push(region)
  }

  for (const key of ['minTier', 'maxTier']) {
    const value = raw.rollout[key]
    if (value !== null && !(Number.isInteger(value) && AI_STRATEGY_TIERS.includes(value))) {
      return fail(`${key} 只能是 null 或 1~4 的整数`)
    }
  }
  const { minTier, maxTier } = raw.rollout
  if (minTier !== null && maxTier !== null && minTier > maxTier) {
    return fail('最低档位不能高于最高档位')
  }
  const percent = raw.rollout.percent
  if (!(Number.isInteger(percent) && percent >= 0 && percent <= 100)) {
    return fail('percent 必须是 0~100 的整数')
  }

  return {
    ok: true,
    config: {
      strategyV2: raw.strategyV2,
      params,
      rollout: { regions, minTier, maxTier, percent },
    },
  }
}

/** 读取磁盘旧数据时用：不合法就整体回退线上默认，保证服务能正常启动。 */
export function sanitizeStoredAiStrategyConfig(raw) {
  const checked = validateAiStrategyConfig(raw)
  if (checked.ok) return checked.config
  return cloneAiStrategyConfig(DEFAULT_AI_STRATEGY_CONFIG)
}
