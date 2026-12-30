// 全赛区对手的牌风数值：
// - 吉安 12 位保留原有的精细数值（出场顺序按 RIVAL_SEED_NAMES，由温和到凶悍分四档）；
// - 江西 / 全国 / 世界的角色按自身档位套用档位模板，再乘赛区难度系数（省 < 国 < 世界）；
// 牌风只以代码内的 AI 打分权重倍率体现（不提供玩家侧开关，也不在界面展示牌风名）。
import type { PlayStyleTuning } from '../../shared/ai/playStyle'
import { RIVAL_SEED_NAMES } from './localGameConfig'
import { characterAvatarByName, characterByName, type RegionId, type TableCharacter } from './tableCharacters'

export type RivalTier = 1 | 2 | 3 | 4

export interface RivalProfile {
  name: string
  /** 难度档位：1 最温和，4 最难缠。 */
  tier: RivalTier
  tuning: PlayStyleTuning
}

const profiles: Record<string, Omit<RivalProfile, 'name'>> = {
  // 第 1 档：偏保守，不抢副露，适合热身
  青原土鸡: { tier: 1, tuning: { floatScale: 0.9, dangerScale: 1.12, efficiencyScale: 0.98, valueScale: 0.98, claimBias: 6 } },
  吉水腐竹: { tier: 1, tuning: { floatScale: 0.9, dangerScale: 1.08, efficiencyScale: 1.02, valueScale: 1, claimBias: 4 } },
  永丰霉鱼: { tier: 1, tuning: { floatScale: 1.05, dangerScale: 1, efficiencyScale: 1, valueScale: 1.05, claimBias: 0 } },
  // 第 2 档：各有侧重，开始有压力
  峡江米粉: { tier: 2, tuning: { floatScale: 1, dangerScale: 0.98, efficiencyScale: 1.1, valueScale: 0.95, claimBias: -8 } },
  新干蜜桔: { tier: 2, tuning: { floatScale: 1.1, dangerScale: 0.95, efficiencyScale: 1.05, valueScale: 1.02, claimBias: -4 } },
  安福火腿: { tier: 2, tuning: { floatScale: 0.85, dangerScale: 1.18, efficiencyScale: 0.96, valueScale: 1.02, claimBias: 8 } },
  // 第 3 档：进攻凶狠
  永新狗肉: { tier: 3, tuning: { floatScale: 1.12, dangerScale: 0.82, efficiencyScale: 1.08, valueScale: 1.04, claimBias: -12 } },
  井冈蜜柚: { tier: 3, tuning: { floatScale: 1.05, dangerScale: 0.92, efficiencyScale: 1.12, valueScale: 1.08, claimBias: -6 } },
  泰和萝卜: { tier: 3, tuning: { floatScale: 1, dangerScale: 0.9, efficiencyScale: 1.16, valueScale: 0.98, claimBias: -10 } },
  // 第 4 档：做大牌、难缠
  万安鱼头: { tier: 4, tuning: { floatScale: 1.18, dangerScale: 1.02, efficiencyScale: 0.9, valueScale: 1.22, claimBias: 2 } },
  遂川板鸭: { tier: 4, tuning: { floatScale: 1.1, dangerScale: 1.1, efficiencyScale: 0.92, valueScale: 1.25, claimBias: 4 } },
  横江葡萄: { tier: 4, tuning: { floatScale: 1.22, dangerScale: 0.88, efficiencyScale: 1.05, valueScale: 1.18, claimBias: -8 } },
}

/** 新角色的档位模板（字段含义同 PlayStyleTuning）。 */
const TIER_TEMPLATES: Record<RivalTier, PlayStyleTuning> = {
  1: { floatScale: 0.93, dangerScale: 1.07, efficiencyScale: 1, valueScale: 1.01, claimBias: 3 },
  2: { floatScale: 1.03, dangerScale: 0.96, efficiencyScale: 1.04, valueScale: 1.02, claimBias: -3 },
  3: { floatScale: 1.06, dangerScale: 0.88, efficiencyScale: 1.12, valueScale: 1.06, claimBias: -9 },
  4: { floatScale: 1.17, dangerScale: 1, efficiencyScale: 0.96, valueScale: 1.24, claimBias: -1 },
}

/** 赛区整体难度系数：省 / 国 / 世界逐级提高（不靠看牌作弊，靠更少失误与更稳的攻防）。 */
export const REGION_DIFFICULTY_SCALE: Record<RegionId, number> = {
  jian: 1,
  jiangxi: 1.05,
  china: 1.1,
  world: 1.16,
}

/**
 * 各档位的基础失误率：1 档最容易看漏，4 档几乎不失误。
 * 低赛区、低档位才会偶尔在差不多的候选里选次优；到了高赛区只保留很小的失误概率。
 */
const TIER_MISTAKE_CHANCE: Record<RivalTier, number> = {
  1: 0.06,
  2: 0.04,
  3: 0.025,
  4: 0.012,
}

/** 赛区对失误率的折算：越往高级赛区，对手越少犯看漏的错。 */
const REGION_MISTAKE_FACTOR: Record<RegionId, number> = {
  jian: 1,
  jiangxi: 0.7,
  china: 0.45,
  world: 0.25,
}

function scaleTuning(tuning: PlayStyleTuning, scale: number): PlayStyleTuning {
  if (scale === 1) return { ...tuning }
  return {
    floatScale: Number((tuning.floatScale * scale).toFixed(3)),
    // 高难度更谨慎（多防一手），不再反向压低 dangerScale 变成「越难越莽」。
    dangerScale: Number((tuning.dangerScale * scale).toFixed(3)),
    efficiencyScale: Number((tuning.efficiencyScale * scale).toFixed(3)),
    valueScale: Number((tuning.valueScale * scale).toFixed(3)),
    // claimBias 属于牌风性格，不随赛区放大，避免高赛区反而变成「更爱乱开副露」。
    claimBias: tuning.claimBias,
  }
}

function computedProfile(character: TableCharacter): RivalProfile {
  const preset = profiles[character.name]
  if (preset) {
    return {
      name: character.name,
      ...preset,
      tuning: { ...preset.tuning, mistakeChance: TIER_MISTAKE_CHANCE[preset.tier] },
    }
  }
  const scaled = scaleTuning(TIER_TEMPLATES[character.tier], REGION_DIFFICULTY_SCALE[character.region])
  return {
    name: character.name,
    tier: character.tier,
    tuning: {
      ...scaled,
      mistakeChance: Number((TIER_MISTAKE_CHANCE[character.tier] * REGION_MISTAKE_FACTOR[character.region]).toFixed(3)),
    },
  }
}

/** 按出场顺序排列的 12 位吉安对手牌风（与 RIVAL_SEED_NAMES 顺序一致）。 */
export const RIVAL_PROFILES: readonly RivalProfile[] = RIVAL_SEED_NAMES.map((name) => {
  const character = characterByName(name)
  if (character) return computedProfile(character)
  return { name, tier: 1, tuning: { floatScale: 1, dangerScale: 1, efficiencyScale: 1, valueScale: 1, claimBias: 0, mistakeChance: TIER_MISTAKE_CHANCE[1] } }
})

const profileByAnyName = new Map<string, RivalProfile>(RIVAL_PROFILES.map((profile) => [profile.name, profile]))

/** 某位对手的牌风配置；不认识的对手名返回 null（按原版 AI 打）。 */
export function rivalProfileByName(name: unknown): RivalProfile | null {
  if (typeof name !== 'string') return null
  const cached = profileByAnyName.get(name)
  if (cached) return cached
  const character = characterByName(name)
  if (!character) return null
  const profile = computedProfile(character)
  profileByAnyName.set(name, profile)
  return profile
}

/** 某位对手自带的牌风调参；不认识的对手名返回 null（按原版 AI 打）。 */
export function rivalTuningByName(name: unknown): PlayStyleTuning | null {
  return rivalProfileByName(name)?.tuning ?? null
}

export type RivalWallState = 'active' | 'defeated' | 'waiting'

export interface RivalWallItem {
  name: string
  avatar: string
  tier: RivalTier
  /** active = 当前在座；defeated = 已被打破产；waiting = 还没上场 */
  state: RivalWallState
}

/**
 * 组装「对手头像墙」：按登场顺序列出本赛季可上场的对手（排除与玩家同名的角色），
 * 标出在座 / 已击败 / 未上场；已击败的对手统一排到最右侧待着（各自保持原相对顺序）。
 * rosterNames：本赛季对手名有序列表（缺省即吉安 12 位）。
 */
export function buildRivalWall(params: {
  humanName: string
  rivalNames?: readonly unknown[]
  usedRivalNames?: readonly unknown[]
  rosterNames?: readonly string[]
}): RivalWallItem[] {
  const seated = new Set<string>()
  for (const name of params.rivalNames ?? []) {
    if (typeof name === 'string' && name !== params.humanName) seated.add(name)
  }
  const used = new Set<string>()
  for (const name of params.usedRivalNames ?? []) {
    if (typeof name === 'string' && name !== params.humanName) used.add(name)
  }
  const roster = params.rosterNames ?? RIVAL_SEED_NAMES
  const seen = new Set<string>()
  const result: RivalWallItem[] = []
  for (const name of roster) {
    if (name === params.humanName || seen.has(name)) continue
    seen.add(name)
    const profile = rivalProfileByName(name)
    if (!profile) continue
    result.push({
      name,
      avatar: characterAvatarByName(name) ?? '',
      tier: profile.tier,
      state: seated.has(name) ? 'active' as const : used.has(name) ? 'defeated' as const : 'waiting' as const,
    })
  }
  // 已击败（被打破产换下）的对手落到最右边，其余（在座 / 未上场）保持登场顺序。
  return [
    ...result.filter((item) => item.state !== 'defeated'),
    ...result.filter((item) => item.state === 'defeated'),
  ]
}
