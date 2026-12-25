// 成就定义与判定（只增不减；多设备取并集）。
import { CHARACTERS_BY_REGION, REGION_IDS, type RegionId } from './tableCharacters'
import type { RegionProgression } from './regionProgression'

export interface AchievementDef {
  id: string
  name: string
  desc: string
  icon: string
  group: '赛区' | '牌局' | '图鉴' | '历程'
  /** 图鉴类成就：展示该赛区收集进度 */
  collectionRegion?: RegionId
}

export const ACHIEVEMENTS: readonly AchievementDef[] = [
  { id: 'first-win', name: '首战告捷', desc: '第一次在牌桌上胡牌', icon: '🀄', group: '牌局' },
  { id: 'rounds-100', name: '百局老手', desc: '累计打完 100 局', icon: '💯', group: '历程' },
  { id: 'rounds-500', name: '千锤百炼', desc: '累计打完 500 局', icon: '🏋️', group: '历程' },
  { id: 'first-promotion', name: '更上一层楼', desc: '首次从吉安赛区晋级到江西或更高赛区', icon: '🚀', group: '历程' },
  { id: 'champion-jian', name: '吉安状元', desc: '夺得吉安赛区决赛冠军', icon: '🥇', group: '赛区' },
  { id: 'champion-jiangxi', name: '赣鄱魁首', desc: '夺得江西赛区决赛冠军', icon: '🏆', group: '赛区' },
  { id: 'champion-china', name: '华夏食神', desc: '夺得全国赛区决赛冠军', icon: '👑', group: '赛区' },
  { id: 'champion-world', name: '世界之味', desc: '夺得世界赛区决赛冠军', icon: '🌍', group: '赛区' },
  { id: 'world-defend', name: '卫冕之王', desc: '两次夺得世界赛区冠军', icon: '🛡️', group: '赛区' },
  { id: 'all-regions', name: '大满贯', desc: '吉安、江西、全国、世界四个赛区都拿过冠军', icon: '🎖️', group: '赛区' },
  { id: 'climb-back', name: '王者归来', desc: '经历降级后重新打回世界赛区', icon: '🔥', group: '历程' },
  { id: 'jing-gang', name: '杠精本精', desc: '单局集齐 4 张同种精做出杠精', icon: '🀄', group: '牌局' },
  { id: 'chong-guan', name: '冲关达人', desc: '单局精分达到 5 分触发冲关', icon: '⚡', group: '牌局' },
  { id: 'ba-wang', name: '霸王精', desc: '单局全场只有你一家有精，触发霸王精', icon: '🦁', group: '牌局' },
  { id: 'collect-jiangxi', name: '赣味图鉴', desc: '集齐江西赛区 10 位角色', icon: '📗', group: '图鉴', collectionRegion: 'jiangxi' },
  { id: 'collect-china', name: '全国图鉴', desc: '集齐全国赛区 34 位角色', icon: '📘', group: '图鉴', collectionRegion: 'china' },
  { id: 'collect-world', name: '世界图鉴', desc: '集齐世界赛区 30 位角色', icon: '📙', group: '图鉴', collectionRegion: 'world' },
  { id: 'collect-all', name: '万物图鉴', desc: '集齐全部 87 位角色', icon: '🌟', group: '图鉴' },
]

const ACHIEVEMENT_IDS = new Set(ACHIEVEMENTS.map((item) => item.id))

export function achievementById(id: string): AchievementDef | undefined {
  return ACHIEVEMENTS.find((item) => item.id === id)
}

/** 把任意来源的成就表合并进来（只增不减；未知 id 丢弃）。 */
export function mergeAchievementRecords(base: unknown, incoming: unknown): Record<string, number> {
  const result: Record<string, number> = {}
  const absorb = (source: unknown) => {
    if (!source || typeof source !== 'object') return
    for (const [id, value] of Object.entries(source as Record<string, unknown>)) {
      if (!ACHIEVEMENT_IDS.has(id)) continue
      const numeric = Number(value)
      const ts = Number.isFinite(numeric) && numeric > 0 ? Math.min(9e12, Math.round(numeric)) : Date.now()
      if (!(id in result) || ts < result[id]) result[id] = ts
    }
  }
  absorb(base)
  absorb(incoming)
  return result
}

export interface AchievementStatsLike {
  rounds?: number
  wins?: number
}

/** 根据当前档案可直接推导出的成就 id（用于回填旧存档与新解锁检查）。 */
export function deriveAchievementIds(stats: AchievementStatsLike | null | undefined, progression: RegionProgression): string[] {
  const ids = new Set<string>()
  const rounds = Math.max(0, Math.floor(Number(stats?.rounds) || 0))
  const wins = Math.max(0, Math.floor(Number(stats?.wins) || 0))
  if (wins >= 1) ids.add('first-win')
  if (rounds >= 100) ids.add('rounds-100')
  if (rounds >= 500) ids.add('rounds-500')
  if (progression.highestRegion !== 'jian') ids.add('first-promotion')
  for (const region of REGION_IDS) {
    if ((progression.championships?.[region] ?? 0) >= 1) ids.add(`champion-${region}`)
  }
  if ((progression.championships?.world ?? 0) >= 2) ids.add('world-defend')
  if (REGION_IDS.every((region) => (progression.championships?.[region] ?? 0) >= 1)) ids.add('all-regions')
  if (progression.returnedAfterRelegation) ids.add('climb-back')
  const owned = new Set(progression.unlockedCharacters)
  const allOwned = (region: RegionId) => {
    const list = CHARACTERS_BY_REGION[region]
    return list.length > 0 && list.every((character) => owned.has(character.id))
  }
  if (allOwned('jiangxi')) ids.add('collect-jiangxi')
  if (allOwned('china')) ids.add('collect-china')
  if (allOwned('world')) ids.add('collect-world')
  if (REGION_IDS.every(allOwned)) ids.add('collect-all')
  return Array.from(ids)
}

/** 单局牌面触发的成就（杠精 / 冲关 / 霸王精）：只看本家（playerIndex 0）的精牌明细。 */
export interface RoundJingInfo {
  gangJingPerPayer?: number
  jingScore?: number
  soleHolder?: boolean
  chongGuan?: boolean
}

export interface RoundJingFlagsLike {
  scoreBreakdown?: readonly { playerIndex: number; jing?: RoundJingInfo | null }[] | null
}

export function deriveRoundAchievementIds(result: RoundJingFlagsLike | null | undefined): string[] {
  const ids: string[] = []
  const breakdown = result?.scoreBreakdown
  if (!Array.isArray(breakdown)) return ids
  const jing = breakdown.find((item) => item.playerIndex === 0)?.jing
  if (!jing) return ids
  if ((Number(jing.gangJingPerPayer) || 0) > 0) ids.push('jing-gang')
  if (jing.chongGuan === true || (Number(jing.jingScore) || 0) >= 5) ids.push('chong-guan')
  if (jing.soleHolder === true) ids.push('ba-wang')
  return ids
}
