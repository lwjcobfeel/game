// AI 策略实验开关与灰度配置。
//
// 把「拟人化策略」的开关和参数集中到一处，方便：
// 1. 离线 A/B：给 controller 传 experiment，不传则按默认参数（全开）；
// 2. 线上灰度：改 AI_STRATEGY_ROLLOUT 就能按赛区/档位/角色稳定抽样开关，不用改策略代码；
// 3. 一键回退：strategyV2=false 退回 797593e 之前的逐回合 plan 逻辑（不建会话、不传 aiState）。
// 这里只有配置与解析纯函数，不依赖牌局状态。
import { REGION_IDS, characterByName, type RegionId } from '../../core/local/tableCharacters'
import { rivalProfileByName, type RivalTier } from '../../core/local/rivalProfiles'

/** 气泡节奏：full 保留全部台词（含碎碎念）；key 只在关键节点说；off 完全不出声。 */
export type AiBubbleMode = 'full' | 'key' | 'off'

/** 拟人化策略参数（全部 0~1 或开关，便于灰度与调参）。 */
export interface AiStrategyParams {
  /** 路线惯性：越大越不轻易换路线（转路线所需分差越大、承诺涨得越快）。 */
  inertia: number
  /** 探索温度：弃牌候选分差接近时按 softmax 选次优的概率强度，0=永远选最优。 */
  exploration: number
  /** 对手记忆权重：0=只看当前快照，1=完全相信本局累积记忆。 */
  memoryWeight: number
  /** 气泡节奏。 */
  bubbleMode: AiBubbleMode
  /** 是否启用角色行为原型（影响初始意图与路线偏好）。 */
  archetype: boolean
}

/** 不指定时的默认参数：保留旧测试口径（full 气泡、柔和探索）。 */
export const DEFAULT_AI_STRATEGY_PARAMS: AiStrategyParams = {
  inertia: 0.55,
  exploration: 0.3,
  memoryWeight: 0.65,
  bubbleMode: 'full',
  archetype: true,
}

/** 线上生产默认参数：关键节点才冒气泡，其余同上。 */
export const PRODUCTION_AI_STRATEGY_PARAMS: AiStrategyParams = {
  ...DEFAULT_AI_STRATEGY_PARAMS,
  bubbleMode: 'key',
}

/** 按角色灰度的规则；各条件同时满足才启用策略（缺省条件不限制）。 */
export interface AiStrategyGrayRule {
  /** 启用的赛区；缺省全部。 */
  regions?: readonly RegionId[]
  /** 启用的最低档位（含）。 */
  minTier?: RivalTier
  /** 启用的最高档位（含）。 */
  maxTier?: RivalTier
  /** 按角色名稳定哈希抽样的百分比（0~100）。 */
  percent?: number
}

/**
 * 线上灰度策略：默认 {} 全量开启。
 * 想灰度时改这里即可，例如 `{ regions: ['jian'] }` 或 `{ percent: 30 }`；
 * 想全量回退旧策略，把 productionAiExperiment 的策略开关改 false（或此项配 regions 之外）。
 */
export const AI_STRATEGY_ROLLOUT: AiStrategyGrayRule = {}

export interface JiananAiExperiment {
  /**
   * 小型价值网络：true 用默认权重；数字为自定义权重（候选分/每单位价值）；false/未传关闭。
   * 只在弃牌候选分接近时生效，对吃碰/杠没有影响。
   */
  valueNet?: boolean | number
  /** 新策略（会话/路线/对手记忆/软选择/原型）总开关；缺省 true。false=退回逐回合旧逻辑。 */
  strategyV2?: boolean
  /** 策略参数覆盖（离线 A/B 与灰度调参用），未传项用默认值。 */
  strategy?: Partial<AiStrategyParams>
}

export interface StrategyExperimentSource {
  name?: string | null
  region?: RegionId
  tier?: RivalTier
}

export interface ResolvedAiStrategy {
  strategyV2: boolean
  params: AiStrategyParams
}

function clamp01(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback
  return Math.max(0, Math.min(1, value))
}

/** 角色名稳定抽样桶（0~99）：同名角色结果恒定，不会中途闪断灰度。 */
export function stableRolloutBucket(name: string | null | undefined, buckets = 100): number {
  const text = name ?? ''
  let hash = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return ((hash >>> 0) % buckets + buckets) % buckets
}

/** 某角色在当前灰度规则下是否启用新策略。 */
export function isStrategyEnabledFor(rule: AiStrategyGrayRule, target: StrategyExperimentSource): boolean {
  if (rule.regions && rule.regions.length) {
    if (!target.region || !rule.regions.includes(target.region)) return false
  }
  if (rule.minTier != null && (target.tier == null || target.tier < rule.minTier)) return false
  if (rule.maxTier != null && (target.tier == null || target.tier > rule.maxTier)) return false
  if (rule.percent != null && rule.percent < 100) {
    if (rule.percent <= 0) return false
    if (stableRolloutBucket(target.name) >= rule.percent) return false
  }
  return true
}

/** 合并默认参数与实验覆盖，数值夹在 0~1。 */
export function resolveStrategyParams(
  override?: Partial<AiStrategyParams> | null,
  base: AiStrategyParams = DEFAULT_AI_STRATEGY_PARAMS,
): AiStrategyParams {
  const bubbleMode = override?.bubbleMode === 'full' || override?.bubbleMode === 'key' || override?.bubbleMode === 'off'
    ? override.bubbleMode
    : base.bubbleMode
  return {
    inertia: clamp01(override?.inertia ?? base.inertia, base.inertia),
    exploration: clamp01(override?.exploration ?? base.exploration, base.exploration),
    memoryWeight: clamp01(override?.memoryWeight ?? base.memoryWeight, base.memoryWeight),
    bubbleMode,
    archetype: override?.archetype ?? base.archetype,
  }
}

/** 把实验配置解析成「是否启用新策略 + 最终参数」。缺省启用新策略。 */
export function settingsOfExperiment(
  experiment?: JiananAiExperiment | null,
  productionParams: AiStrategyParams = DEFAULT_AI_STRATEGY_PARAMS,
): ResolvedAiStrategy {
  return {
    strategyV2: experiment?.strategyV2 ?? true,
    params: resolveStrategyParams({ ...productionParams, ...(experiment?.strategy ?? {}) }),
  }
}

/** 线上策略运行时配置（服务端 /api/account/ai-strategy 下发）；缺省时回退代码内默认。 */
export interface AiStrategyRuntimeConfig {
  strategyV2: boolean
  params: AiStrategyParams
  rollout: AiStrategyGrayRule
}

export const BUILT_IN_AI_STRATEGY_CONFIG: AiStrategyRuntimeConfig = {
  strategyV2: true,
  params: { ...PRODUCTION_AI_STRATEGY_PARAMS },
  rollout: {},
}

let remoteAiStrategyConfig: AiStrategyRuntimeConfig | null = null

/** 应用服务端下发的线上配置；传 null 清除远程覆盖，回到代码内默认。 */
export function setRemoteAiStrategyConfig(config: AiStrategyRuntimeConfig | null): void {
  remoteAiStrategyConfig = config
}

export function getRemoteAiStrategyConfig(): AiStrategyRuntimeConfig | null {
  return remoteAiStrategyConfig
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function tierValue(value: unknown): RivalTier | undefined {
  return value === 1 || value === 2 || value === 3 || value === 4 ? value : undefined
}

/**
 * 宽容归一化远程配置：字段缺失/越界时用生产默认或夹取，不因单个坏字段丢弃整份配置。
 * 完全不是对象时返回 null（调用方保留现有配置）。
 */
export function normalizeAiStrategyRuntimeConfig(raw: unknown): AiStrategyRuntimeConfig | null {
  if (!isRecord(raw)) return null
  const paramsRaw = isRecord(raw.params) ? raw.params : {}
  const params = resolveStrategyParams({
    inertia: typeof paramsRaw.inertia === 'number' ? paramsRaw.inertia : undefined,
    exploration: typeof paramsRaw.exploration === 'number' ? paramsRaw.exploration : undefined,
    memoryWeight: typeof paramsRaw.memoryWeight === 'number' ? paramsRaw.memoryWeight : undefined,
    bubbleMode: paramsRaw.bubbleMode === 'full' || paramsRaw.bubbleMode === 'key' || paramsRaw.bubbleMode === 'off'
      ? paramsRaw.bubbleMode
      : undefined,
    archetype: typeof paramsRaw.archetype === 'boolean' ? paramsRaw.archetype : undefined,
  }, PRODUCTION_AI_STRATEGY_PARAMS)

  const rolloutRaw = isRecord(raw.rollout) ? raw.rollout : {}
  const rollout: AiStrategyGrayRule = {}
  if (Array.isArray(rolloutRaw.regions)) {
    const regions = Array.from(new Set(
      rolloutRaw.regions.filter((region): region is RegionId =>
        typeof region === 'string' && (REGION_IDS as readonly string[]).includes(region)),
    ))
    if (regions.length) rollout.regions = regions
  }
  const minTier = tierValue(rolloutRaw.minTier)
  const maxTier = tierValue(rolloutRaw.maxTier)
  if (minTier !== undefined && maxTier !== undefined && minTier > maxTier) {
    // 坏区间视为不限制档位，避免整份配置意外把全部角色关掉。
  } else {
    if (minTier !== undefined) rollout.minTier = minTier
    if (maxTier !== undefined) rollout.maxTier = maxTier
  }
  if (typeof rolloutRaw.percent === 'number' && Number.isFinite(rolloutRaw.percent)) {
    const percent = Math.max(0, Math.min(100, Math.round(rolloutRaw.percent)))
    if (percent < 100) rollout.percent = percent
  }

  return {
    strategyV2: typeof raw.strategyV2 === 'boolean' ? raw.strategyV2 : true,
    params,
    rollout,
  }
}

/** 线上默认实验：优先用后台下发配置；没有远程配置时按角色名套用代码内 AI_STRATEGY_ROLLOUT 与生产参数。 */
export function productionAiExperiment(source: StrategyExperimentSource): JiananAiExperiment {
  const character = characterByName(source.name ?? undefined)
  const profile = rivalProfileByName(source.name)
  const target = {
    name: source.name,
    region: source.region ?? character?.region,
    tier: source.tier ?? profile?.tier ?? character?.tier,
  }
  const runtime = remoteAiStrategyConfig
  if (runtime) {
    if (!runtime.strategyV2) return { strategyV2: false }
    if (!isStrategyEnabledFor(runtime.rollout, target)) return { strategyV2: false }
    return { strategyV2: true, strategy: { ...runtime.params } }
  }
  const enabled = isStrategyEnabledFor(AI_STRATEGY_ROLLOUT, target)
  if (!enabled) return { strategyV2: false }
  return {
    strategyV2: true,
    strategy: { ...PRODUCTION_AI_STRATEGY_PARAMS },
  }
}
