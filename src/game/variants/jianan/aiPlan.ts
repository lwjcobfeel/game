// 「吉安推精」本地 AI 的局内计划层（纯函数，无 IO，可序列化）。
//
// 以前的 AI 是「每张牌孤立打分」：同一手牌同一局面永远出同一张，87 个角色只是 5 个系数相差 10%~20%。
// 这里在逐张打分之上先定「这一局怎么打」：
//   - quick 抢听快攻：手牌正常/已听牌、或性格求快时，优先牌效与听牌速度；
//   - big   做大牌：贪大牌/博精/特殊牌型的性格，或落后想搏一把时，愿意牺牲一点速度换番值/倍率；
//   - guard 防守保本：手牌差、对手副露多/残局危险大、或领先想守住时，收手少点炮、不乱开副露。
// 计分阶段把计划倍率叠到角色牌风系数上（见 applyPlanToStyle），并让分差很小的候选按性格概率换牌
// （混合策略），避免「每局都像背答案」。未传对局上下文（旧调用/单测）时不启用计划，行为完全不变。
import type { PlayStyleTuning } from '../../shared/ai/playStyle'

export type AiPlanId = 'quick' | 'big' | 'guard'

export interface AiPlan {
  id: AiPlanId
  /** 放炮危险权重倍率（>1 更保守）。 */
  dangerScale: number
  /** 牌效权重倍率。 */
  efficiencyScale: number
  /** 牌值/番型权重倍率。 */
  valueScale: number
  /** 精牌飘出/博精权重倍率。 */
  floatScale: number
  /** 开副露门槛偏移（正数=更不愿吃碰）。 */
  claimBias: number
  /** 分数接近的候选间允许换牌的分差窗口（0 表示不多样）。 */
  mixWindow: number
  /** 分数接近时偏离最优候选的概率（0~1）。 */
  mixChance: number
}

/** 桌面金钱形势：本家与其余三家的当前桌面余额/积分（用于领先守、落后搏）。 */
export interface TableSituation {
  myScore: number
  opponentScores: readonly number[]
  /** 第几局（可选，当前只用于调试/扩展）。 */
  round?: number
}

/** 从 5 个牌风系数里读出的可感知性格（0~1）。 */
export interface AiTraits {
  /** 敢冲、爱开副露。 */
  aggressive: number
  /** 贪大牌、爱博精。 */
  greedy: number
  /** 保守、爱防守。 */
  cautious: number
  /** 求快听牌。 */
  fast: number
  /** 打法多变性（混合策略强度）。 */
  variation: number
}

const NEUTRAL_STYLE: PlayStyleTuning = {
  floatScale: 1,
  dangerScale: 1,
  efficiencyScale: 1,
  valueScale: 1,
  claimBias: 0,
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1, value))
}

/** 性格换算：只读现有牌风系数，不改 87 个角色的配置表。 */
export function traitsFromTuning(style?: PlayStyleTuning | null): AiTraits {
  const s = style ?? NEUTRAL_STYLE
  const aggressive = clamp01(
    0.5 + (1 - s.dangerScale) * 0.9 - s.claimBias / 36 + (s.floatScale - 1) * 0.6,
  )
  const greedy = clamp01(0.5 + (s.valueScale - 1) * 1.8 + (s.floatScale - 1) * 1.0)
  const cautious = clamp01(0.5 + (s.dangerScale - 1) * 1.6 + s.claimBias / 30)
  const fast = clamp01(0.5 + (s.efficiencyScale - 1) * 1.8 - s.claimBias / 50)
  const spread = Math.abs(s.dangerScale - 1)
    + Math.abs(s.valueScale - 1)
    + Math.abs(s.efficiencyScale - 1)
    + Math.abs(s.floatScale - 1)
    + Math.abs(s.claimBias) / 20
  const variation = clamp01(0.35 + spread * 0.6)
  return { aggressive, greedy, cautious, fast, variation }
}

export interface PlanInput {
  /** 当前手牌是否已听牌。 */
  ready: boolean
  /** 未听牌时的向听数（已听传 0）。 */
  shanten: number
  /** 门清特殊牌型潜力分（七对/十三烂/七星，来自 patternPotentialInfo）。 */
  specialScore?: number
  /** 自己的副露数（门清=0）。 */
  exposedMelds?: number
  /** 手里的精牌数。 */
  jokersInHand?: number
  /** 牌河博精倍率（1 表示还没飘精）。 */
  boJingMultiplier?: number
  /** 其余三家的最大威胁（0~1，来自读牌模块）。 */
  threat?: number
  /** 剩余牌墙张数。 */
  wallCount?: number
  style?: PlayStyleTuning | null
  situation?: TableSituation | null
}

function buildPlan(id: AiPlanId, traits: AiTraits): AiPlan {
  if (id === 'guard') {
    return {
      id,
      dangerScale: 1.45,
      efficiencyScale: 0.88,
      valueScale: 0.85,
      floatScale: 0.85,
      claimBias: 14,
      // 防守时几乎只打最安全的牌，偶尔在分差极小的安全牌间换一下。
      mixWindow: 2,
      mixChance: 0.05,
    }
  }
  if (id === 'big') {
    return {
      id,
      dangerScale: 0.98,
      efficiencyScale: 0.94,
      valueScale: 1.18,
      floatScale: 1.12,
      claimBias: 4,
      mixWindow: 5 + Math.round(traits.greedy * 4),
      mixChance: 0.14 + traits.variation * 0.18,
    }
  }
  return {
    id,
    dangerScale: 1,
    efficiencyScale: 1.08,
    valueScale: 0.96,
    floatScale: 1,
    claimBias: -3,
    mixWindow: 4 + Math.round(traits.fast * 4),
    mixChance: 0.12 + traits.variation * 0.16,
  }
}

/** 选择这一局当下的打法：先防守、再做牌、否则抢听。 */
export function choosePlan(input: PlanInput): AiPlan {
  const traits = traitsFromTuning(input.style)
  const wall = input.wallCount ?? 60
  const threat = clamp01(input.threat ?? 0)
  const shanten = input.ready ? 0 : Math.max(1, input.shanten)
  const special = input.specialScore ?? 0
  const exposed = input.exposedMelds ?? 0
  const jokers = input.jokersInHand ?? 0
  const boJing = input.boJingMultiplier ?? 1

  // 桌面分差归一：正数领先（想守住），负数落后（想搏一把）。
  let scoreMood = 0
  const others = input.situation?.opponentScores ?? []
  if (others.length) {
    const avg = others.reduce((sum, value) => sum + value, 0) / others.length
    scoreMood = Math.max(-1, Math.min(1, ((input.situation?.myScore ?? 0) - avg) / 260))
  }
  // 牌局前期先顾牌效，残局/中后盘分差才明显影响选择。
  const moodLate = wall <= 48 ? scoreMood : scoreMood * 0.4
  const lateFactor = wall <= 32 ? 1.15 : wall <= 48 ? 1 : 0.85
  const pressure = threat * lateFactor

  const guardScore = pressure * 0.9
    + (shanten >= 2 ? 0.32 : shanten === 1 ? 0.14 : -0.6)
    + (wall <= 24 && !input.ready ? 0.28 : 0)
    + (traits.cautious - 0.5) * 0.45
    + moodLate * 0.45
    - (traits.aggressive - 0.5) * 0.25

  const bigScore = (traits.greedy - 0.5) * 1.1
    + (special >= 8 ? 0.3 : special >= 4 ? 0.12 : 0)
    + (exposed === 0 ? 0.08 : -0.25)
    + (jokers >= 2 ? 0.12 : 0)
    + (boJing >= 4 ? 0.12 : 0)
    - (pressure > 0.6 && shanten >= 2 ? 0.35 : 0)
    - moodLate * 0.5
    + (shanten <= 2 ? 0.05 : -0.15)

  // 已听牌不弃胡：除非手牌本身还没听且压力够大，否则继续按抢听/做大牌推进。
  if (!input.ready && shanten >= 1 && guardScore >= 0.62) return buildPlan('guard', traits)
  if (bigScore >= 0.62 && shanten <= 2) return buildPlan('big', traits)
  return buildPlan('quick', traits)
}

/** 把计划倍率叠到角色牌风上；两者都没有时返回 null（原版行为）。 */
export function applyPlanToStyle(
  style: PlayStyleTuning | null | undefined,
  plan: AiPlan | null | undefined,
): PlayStyleTuning | null {
  if (!style && !plan) return null
  const base = style ?? NEUTRAL_STYLE
  if (!plan) return { ...base }
  return {
    floatScale: base.floatScale * plan.floatScale,
    dangerScale: base.dangerScale * plan.dangerScale,
    efficiencyScale: base.efficiencyScale * plan.efficiencyScale,
    valueScale: base.valueScale * plan.valueScale,
    claimBias: base.claimBias + plan.claimBias,
    ...(base.mistakeChance !== undefined ? { mistakeChance: base.mistakeChance } : {}),
  }
}
