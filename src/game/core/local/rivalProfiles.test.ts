import { describe, expect, it } from 'vitest'
import { RIVAL_SEED_NAMES } from './localGameConfig'
import { JIANGXI_CHARACTERS, WORLD_CHARACTERS } from './tableCharacters'
import {
  RIVAL_PROFILES,
  buildRivalWall,
  rivalProfileByName,
  rivalTuningByName,
} from './rivalProfiles'

describe('rivalProfiles 对手牌风', () => {
  it('12 位对手各有牌风调参，按出场顺序分四档（由温和到凶悍）', () => {
    expect(RIVAL_PROFILES).toHaveLength(12)
    expect(RIVAL_PROFILES.map((profile) => profile.name)).toEqual([...RIVAL_SEED_NAMES])
    expect(RIVAL_PROFILES.map((profile) => profile.tier)).toEqual([1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4])
    for (const profile of RIVAL_PROFILES) {
      const t = profile.tuning
      expect(t.floatScale).toBeGreaterThan(0)
      expect(t.dangerScale).toBeGreaterThan(0)
      expect(t.efficiencyScale).toBeGreaterThan(0)
      expect(t.valueScale).toBeGreaterThan(0)
      expect(Number.isFinite(t.claimBias)).toBe(true)
    }
    expect(rivalProfileByName('青原土鸡')?.tier).toBe(1)
    expect(rivalProfileByName('横江葡萄')?.tier).toBe(4)
    expect(rivalProfileByName('不存在')).toBeNull()
    expect(rivalTuningByName('不存在')).toBeNull()
    expect(rivalTuningByName('永新狗肉')).toEqual(rivalProfileByName('永新狗肉')?.tuning)
  })

  it('第四档牌风比第一档更敢冲、更爱博精、更偏做大牌', () => {
    const first = rivalTuningByName(RIVAL_SEED_NAMES[0])
    const last = rivalTuningByName(RIVAL_SEED_NAMES[RIVAL_SEED_NAMES.length - 1])
    expect(first).not.toBeNull()
    expect(last).not.toBeNull()
    expect(last!.dangerScale).toBeLessThan(first!.dangerScale)
    expect(last!.floatScale).toBeGreaterThan(first!.floatScale)
    expect(last!.valueScale).toBeGreaterThan(first!.valueScale)
  })

  it('失误率按档位递减；高赛区更少失误、更谨慎而不是更莽', () => {
    const chances = RIVAL_PROFILES.map((profile) => profile.tuning.mistakeChance ?? 0)
    // 12 位吉安对手: 1 档 > 2 档 > 3 档 > 4 档
    expect(chances[0]).toBeGreaterThan(chances[3])
    expect(chances[3]).toBeGreaterThan(chances[6])
    expect(chances[6]).toBeGreaterThan(chances[9])
    expect(chances[9]).toBeGreaterThanOrEqual(0)

    const jx = JIANGXI_CHARACTERS.find((character) => character.tier === 2 && !RIVAL_SEED_NAMES.includes(character.name))!
    const world = WORLD_CHARACTERS.find((character) => character.tier === 2)!
    const jxTuning = rivalTuningByName(jx.name)!
    const worldTuning = rivalTuningByName(world.name)!
    // 同档位下世界赛区失误率更低、防守权重更高（不再除以赛区系数变莽）
    expect(worldTuning.mistakeChance ?? 0).toBeLessThan(jxTuning.mistakeChance ?? 0)
    expect(worldTuning.dangerScale).toBeGreaterThan(jxTuning.dangerScale)
  })

  it('对手头像墙：标出在座 / 已击败 / 未上场，并排除本家同名角色', () => {
    const [a, b, c, d] = RIVAL_SEED_NAMES
    const wall = buildRivalWall({
      humanName: a,
      rivalNames: [d, b, c],
      usedRivalNames: [a, b, c, d],
    })
    expect(wall).toHaveLength(11)
    expect(wall.map((item) => item.name)).not.toContain(a)
    expect(wall.find((item) => item.name === b)?.state).toBe('active')
    expect(wall.find((item) => item.name === d)?.state).toBe('active')
    expect(wall.every((item) => item.avatar.length > 0)).toBe(true)

    const fresh = buildRivalWall({ humanName: a, rivalNames: [b, c, d], usedRivalNames: [b, c, d] })
    expect(fresh.filter((item) => item.state === 'active')).toHaveLength(3)
    expect(fresh.filter((item) => item.state === 'defeated')).toHaveLength(0)
    expect(fresh.filter((item) => item.state === 'waiting')).toHaveLength(8)
  })

  it('已击败的对手统一排到头像墙最右侧，其余保持登场顺序', () => {
    const pool = [...RIVAL_SEED_NAMES]
    const [a, b, c] = pool
    const wall = buildRivalWall({
      humanName: a,
      rivalNames: pool.slice(-3),
      usedRivalNames: pool,
    })
    // b、c 等早期对手已被击败：全部落到末尾，最后三位在座的排在前面
    const states = wall.map((item) => item.state)
    const firstDefeated = states.indexOf('defeated')
    expect(firstDefeated).toBeGreaterThan(0)
    expect(states.slice(firstDefeated).every((state) => state === 'defeated')).toBe(true)
    expect(wall.slice(-3).map((item) => item.state)).toEqual(['defeated', 'defeated', 'defeated'])
  })
})
