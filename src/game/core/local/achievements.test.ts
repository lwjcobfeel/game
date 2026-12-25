import { describe, expect, it } from 'vitest'
import {
  ACHIEVEMENTS,
  achievementById,
  deriveAchievementIds,
  deriveRoundAchievementIds,
  mergeAchievementRecords,
} from './achievements'
import {
  buyCharacterWithSurplus,
  defaultProgression,
  finishSeason,
  type RegionProgression,
} from './regionProgression'
import { CHARACTERS_BY_REGION } from './tableCharacters'

function prog(overrides: Partial<RegionProgression> = {}): RegionProgression {
  return { ...defaultProgression('jizhou'), ...overrides }
}

describe('成就判定', () => {
  it('成就目录 id 不重复、分组齐全', () => {
    expect(new Set(ACHIEVEMENTS.map((item) => item.id)).size).toBe(ACHIEVEMENTS.length)
    expect(ACHIEVEMENTS).toHaveLength(18)
    for (const group of ['赛区', '牌局', '图鉴', '历程']) {
      expect(ACHIEVEMENTS.some((item) => item.group === group)).toBe(true)
    }
    expect(achievementById('champion-jian')?.name).toBe('吉安状元')
    expect(achievementById('nope')).toBeUndefined()
  })

  it('按战绩与赛区进度推导：胡牌、局数、晋级、冠军、卫冕、大满贯、王者归来', () => {
    expect(deriveAchievementIds({ rounds: 0, wins: 0 }, prog())).toEqual([])
    expect(deriveAchievementIds({ rounds: 99, wins: 1 }, prog())).toContain('first-win')
    expect(deriveAchievementIds({ rounds: 100, wins: 0 }, prog())).toContain('rounds-100')
    expect(deriveAchievementIds({ rounds: 500, wins: 0 }, prog())).toContain('rounds-500')

    const advanced = deriveAchievementIds({ rounds: 0, wins: 0 }, prog({ highestRegion: 'jiangxi', championships: { jian: 1, jiangxi: 0, china: 0, world: 0 } }))
    expect(advanced).toEqual(expect.arrayContaining(['first-promotion', 'champion-jian']))
    expect(advanced).not.toContain('champion-jiangxi')

    const defending = deriveAchievementIds({}, prog({
      highestRegion: 'world', returnedAfterRelegation: true,
      championships: { jian: 1, jiangxi: 1, china: 1, world: 2 },
    }))
    expect(defending).toEqual(expect.arrayContaining([
      'first-promotion', 'champion-jian', 'champion-jiangxi', 'champion-china', 'champion-world',
      'world-defend', 'all-regions', 'climb-back',
    ]))
  })

  it('集齐赛区角色解锁图鉴成就（全 87 位解锁「万物图鉴」）', () => {
    const jiangxiIds = CHARACTERS_BY_REGION.jiangxi.map((c) => c.id)
    const chinaIds = CHARACTERS_BY_REGION.china.map((c) => c.id)
    const worldIds = CHARACTERS_BY_REGION.world.map((c) => c.id)
    const base = prog().unlockedCharacters
    expect(deriveAchievementIds({}, prog({ unlockedCharacters: [...base, ...jiangxiIds] }))).toContain('collect-jiangxi')
    expect(deriveAchievementIds({}, prog({ unlockedCharacters: [...base, ...jiangxiIds] }))).not.toContain('collect-china')
    const all = deriveAchievementIds({}, prog({ unlockedCharacters: [...base, ...jiangxiIds, ...chinaIds, ...worldIds] }))
    expect(all).toEqual(expect.arrayContaining(['collect-jiangxi', 'collect-china', 'collect-world', 'collect-all']))
  })

  it('单局精牌成就：杠精、冲关、霸王精', () => {
    expect(deriveRoundAchievementIds(null)).toEqual([])
    expect(deriveRoundAchievementIds({ scoreBreakdown: [{ playerIndex: 1, jing: { gangJingPerPayer: 1, jingScore: 9, soleHolder: true } }] })).toEqual([])
    expect(deriveRoundAchievementIds({
      scoreBreakdown: [{ playerIndex: 0, jing: { gangJingPerPayer: 2, jingScore: 3, soleHolder: false } }],
    })).toEqual(['jing-gang'])
    expect(deriveRoundAchievementIds({
      scoreBreakdown: [{ playerIndex: 0, jing: { jingScore: 5 } }],
    })).toEqual(['chong-guan'])
    expect(deriveRoundAchievementIds({
      scoreBreakdown: [{ playerIndex: 0, jing: { chongGuan: true, soleHolder: true, jingScore: 1 } }],
    })).toEqual(['chong-guan', 'ba-wang'])
  })

  it('成就记录只增不减、时间取更早、未知 id 丢弃', () => {
    const merged = mergeAchievementRecords({ 'first-win': 200, nope: 1 }, { 'first-win': 100, 'champion-jian': 300, 'bad id': 5 })
    expect(merged).toEqual({ 'first-win': 100, 'champion-jian': 300 })
    expect(mergeAchievementRecords(null, undefined)).toEqual({})
  })

  it('赛季结算后可以直接推导出对应赛区冠军与晋级成就', () => {
    const start = defaultProgression('jizhou')
    const outcome = finishSeason({
      progression: start,
      humanCharacterId: 'jizhou',
      standings: [
        { name: '吉州薄酥', isHuman: true, rank: 1 },
        { name: '青原土鸡', isHuman: false, rank: 2 },
        { name: '吉水腐竹', isHuman: false, rank: 3 },
      ],
      humanRank: 1,
    })
    const ids = deriveAchievementIds({ rounds: 1, wins: 1 }, outcome.progression)
    expect(ids).toEqual(expect.arrayContaining(['champion-jian', 'first-promotion', 'first-win']))
  })

  it('用余钱买光一个赛区也会触发对应图鉴成就', () => {
    const world = prog({ region: 'world', highestRegion: 'world', unlockedRegions: ['jian', 'jiangxi', 'china', 'world'] })
    const jiangxi = CHARACTERS_BY_REGION.jiangxi
    let current = world
    let balance = 50000
    for (const character of jiangxi) {
      const result = buyCharacterWithSurplus({ progression: current, characterId: character.id, balance, banked: 0 })
      expect(result.ok).toBe(true)
      current = result.progression!
      balance = result.balance!
    }
    expect(deriveAchievementIds({}, current)).toContain('collect-jiangxi')
  })
})
