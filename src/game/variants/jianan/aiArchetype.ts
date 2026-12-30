// 角色行为原型：从现有 5 个牌风系数归纳出 6 类可感知打法，不改 87 个角色的配置表。
// 原型只影响初始意图与路线偏好，最终出牌仍由牌效/危险/牌值综合评分决定。
import type { PlayStyleTuning } from '../../shared/ai/playStyle'
import { traitsFromTuning } from './aiPlan'

export type AiArchetype = 'speed' | 'builder' | 'defender' | 'caller' | 'gambler' | 'balanced'

export const AI_ARCHETYPE_LABELS: Record<AiArchetype, string> = {
  speed: '快攻型',
  builder: '做牌型',
  defender: '防守型',
  caller: '副露型',
  gambler: '博精型',
  balanced: '均衡型',
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5
  return Math.max(0, Math.min(1, value))
}

/** 由牌风系数判定行为原型；均衡型是默认兜底。 */
export function archetypeFromStyle(style?: PlayStyleTuning | null): AiArchetype {
  if (!style) return 'balanced'
  const traits = traitsFromTuning(style)
  const floatTilt = clamp01(0.5 + (style.floatScale - 1) * 2.2)
  const callTilt = clamp01((-style.claimBias + 12) / 24)
  const scores: Record<Exclude<AiArchetype, 'balanced'>, number> = {
    speed: traits.fast * 1.10 + traits.variation * 0.05,
    builder: traits.greedy * 1.15 - traits.fast * 0.25,
    defender: traits.cautious * 1.10 - traits.aggressive * 0.15,
    caller: traits.aggressive * 0.75 + callTilt * 0.45 - traits.cautious * 0.20,
    gambler: floatTilt * 0.75 + traits.greedy * 0.30 - traits.cautious * 0.15,
  }
  const order: Array<Exclude<AiArchetype, 'balanced'>> = ['speed', 'builder', 'defender', 'caller', 'gambler']
  let top: Exclude<AiArchetype, 'balanced'> = 'speed'
  for (const key of order) {
    if (scores[key] > scores[top]) top = key
  }
  // 各维度都不突出时按均衡型打，避免把中性角色硬塞进某个极端原型。
  return scores[top] >= 0.58 ? top : 'balanced'
}

export interface ArchetypeIntentBias {
  speed: number
  value: number
  defense: number
  openness: number
  patience: number
}

const NEUTRAL_BIAS: ArchetypeIntentBias = { speed: 0, value: 0, defense: 0, openness: 0, patience: 0 }

const INTENT_BIASES: Record<AiArchetype, ArchetypeIntentBias> = {
  speed: { speed: 0.18, value: -0.08, defense: -0.02, openness: 0.04, patience: -0.12 },
  builder: { speed: -0.06, value: 0.18, defense: 0.02, openness: -0.06, patience: 0.14 },
  defender: { speed: -0.06, value: -0.04, defense: 0.20, openness: -0.15, patience: 0.04 },
  caller: { speed: 0.10, value: 0.02, defense: -0.08, openness: 0.20, patience: -0.04 },
  gambler: { speed: 0.02, value: 0.14, defense: -0.10, openness: 0.04, patience: 0.06 },
  balanced: NEUTRAL_BIAS,
}

/** 原型对连续意图的固定偏移（叠加在角色基础性格上）。 */
export function archetypeIntentBias(archetype: AiArchetype): ArchetypeIntentBias {
  return INTENT_BIASES[archetype] ?? NEUTRAL_BIAS
}
