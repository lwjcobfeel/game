import { describe, expect, it } from 'vitest'
import {
  buildSeasonFinalSnapshot,
  buildSeasonRivals,
  buyCharacterWithUnlockFunds,
  canSwitchRegion,
  carryToUnlockFunds,
  collectionProgress,
  defaultProgression,
  finishSeason,
  normalizeLastSeason,
  normalizeProgression,
  normalizeRegionFinals,
  resolveRelegation,
  seasonSettlementLeftover,
  switchRegion,
  unlockCharacters,
  unlockPriceFor,
  type RegionProgression,
} from './regionProgression'
import { CHARACTERS_BY_REGION, JIAN_CHARACTERS, characterById, characterByName, type RegionId } from './tableCharacters'

function seededRandom(seed = 42) {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }
}

function makeProgression(overrides: Partial<RegionProgression> = {}): RegionProgression {
  return { ...defaultProgression('jizhou', seededRandom(1)), ...overrides }
}

describe('四赛区对手池', () => {
  it('吉安：13 个吉安角色里去掉本家，取 12 位并按档位从温和到凶悍排序', () => {
    const rivals = buildSeasonRivals({ region: 'jian', humanCharacterId: 'jizhou' })
    expect(rivals).toHaveLength(12)
    expect(rivals).not.toContain('吉州薄酥')
    expect(new Set(rivals).size).toBe(12)
    const tiers = rivals.map((name) => characterByName(name)?.tier ?? 0)
    expect([...tiers].sort((a, b) => a - b)).toEqual(tiers)
    // 本家换成吉安其他角色时，吉州薄酥会补进对手池
    const other = buildSeasonRivals({ region: 'jian', humanCharacterId: 'qingyuan' })
    expect(other).toHaveLength(12)
    expect(other).not.toContain('青原土鸡')
    expect(other).toContain('吉州薄酥')
  })

  it('江西：10 个地市角色 + 随行种子（吉安角色），共 11 位', () => {
    const rivals = buildSeasonRivals({ region: 'jiangxi', humanCharacterId: 'jizhou', seedCharacterId: 'qingyuan' })
    expect(rivals).toHaveLength(11)
    expect(new Set(rivals).size).toBe(11)
    expect(rivals).toContain('青原土鸡')
    for (const character of CHARACTERS_BY_REGION.jiangxi) expect(rivals).toContain(character.name)
    expect(rivals).not.toContain('吉州薄酥')
    // 没有种子时从吉安角色补位，仍凑齐 11 位
    const noSeed = buildSeasonRivals({ region: 'jiangxi', humanCharacterId: 'jizhou', seedCharacterId: null })
    expect(noSeed).toHaveLength(11)
    expect(new Set(noSeed).size).toBe(11)
    // 种子与本家同名时自动忽略
    const sameSeed = buildSeasonRivals({ region: 'jiangxi', humanCharacterId: 'qingyuan', seedCharacterId: 'qingyuan' })
    expect(sameSeed).toHaveLength(11)
    expect(sameSeed).not.toContain('青原土鸡')
  })

  it('全国/世界：从 34/30 位里随机抽 10 位 + 上级种子，抽签固定后读档不重洗', () => {
    const china = buildSeasonRivals({ region: 'china', humanCharacterId: 'jizhou', seedCharacterId: 'jx-nanchang', random: seededRandom(7) })
    expect(china).toHaveLength(11)
    expect(new Set(china).size).toBe(11)
    expect(china).toContain('南昌拌粉')
    // 除种子外全是全国赛区角色
    const seeded = china.filter((name) => name !== '南昌拌粉')
    expect(seeded.every((name) => characterByName(name)?.region === 'china')).toBe(true)
    expect(buildSeasonRivals({ region: 'china', humanCharacterId: 'jizhou', seedCharacterId: 'jx-nanchang', random: seededRandom(7) })).toEqual(china)
    // 不同随机源抽出不同组合
    const other = buildSeasonRivals({ region: 'china', humanCharacterId: 'jizhou', seedCharacterId: 'jx-nanchang', random: seededRandom(99) })
    expect(other).toHaveLength(11)
    expect(other).not.toEqual(china)

    const world = buildSeasonRivals({ region: 'world', humanCharacterId: 'jizhou', seedCharacterId: 'cn-beijing', random: seededRandom(3) })
    expect(world).toHaveLength(11)
    expect(world).toContain('北京烤鸭')
    expect(world.filter((name) => name !== '北京烤鸭').every((name) => characterByName(name)?.region === 'world')).toBe(true)
  })
})

describe('进度规范化与旧存档迁移', () => {
  it('默认进度：吉安赛区、初始解锁吉安 13 个角色、对手 12 位', () => {
    const p = defaultProgression('qingyuan')
    expect(p.region).toBe('jian')
    expect(p.season).toBe(1)
    expect(p.unlockedCharacters).toEqual(JIAN_CHARACTERS.map((c) => c.id))
    expect(p.unlockedRegions).toEqual(['jian'])
    expect(p.championships).toEqual({ jian: 0, jiangxi: 0, china: 0, world: 0 })
    expect(p.rivalPool).toHaveLength(12)
    expect(p.rivalPool).not.toContain('青原土鸡')
    expect(p.leaderboardOptOut).toBe(false)
  })

  it('没有 progression 的旧存档按吉安赛区补齐，旧 clears 记入吉安冠军数', () => {
    const p = normalizeProgression(undefined, { characterId: 'wanan', clears: 3 })
    expect(p.region).toBe('jian')
    expect(p.championships.jian).toBe(3)
    expect(p.unlockedCharacters).toContain('wanan')
    expect(p.rivalPool).toHaveLength(12)
  })

  it('非法字段被夹紧，缺失/损坏的对手池按当前赛区重建', () => {
    const p = normalizeProgression({
      region: 'china',
      season: -2,
      seeds: { china: '不存在', jiangxi: 'qingyuan' },
      rivalPool: ['北京烤鸭', 'nope'],
      highestRegion: 'jiangxi',
      unlockedRegions: ['jiangxi', 'mars'],
      championships: { jian: -1, china: 2.9, world: 1e9 },
      unlockedCharacters: ['nope', 'jx-nanchang', 'jx-nanchang'],
      achievements: { 'first-win': 100, 'bad id': 1 },
      leaderboardOptOut: true,
      relegatedEver: 'yes',
    }, { characterId: '', clears: 0 })
    expect(p.region).toBe('china')
    // 最高赛区不能低于当前赛区
    expect(p.highestRegion).toBe('china')
    expect(p.unlockedRegions).toEqual(['jian', 'jiangxi', 'china'])
    expect(p.season).toBe(1)
    expect(p.seeds.jiangxi).toBe('qingyuan')
    expect(p.seeds.china).toBeTruthy()
    expect(p.rivalPool).toHaveLength(11)
    expect(p.rivalPool.every((name) => Boolean(characterByName(name)))).toBe(true)
    expect(p.championships).toEqual({ jian: 0, jiangxi: 0, china: 2, world: 100000 })
    expect(p.unlockedCharacters).toContain('jx-nanchang')
    expect(p.unlockedCharacters).not.toContain('nope')
    expect(p.unlockedCharacters).toHaveLength(14)
    expect(Object.keys(p.achievements)).toEqual(['first-win'])
    expect(p.leaderboardOptOut).toBe(true)
    expect(p.relegatedEver).toBe(false)
  })

  it('读档不重洗：合法的 rivalPool 原样保留（全国/世界抽签结果固定）', () => {
    const pool = ['北京烤鸭', '天津麻花', '河北驴肉火烧', '山西刀削面', '内蒙古烤全羊', '辽宁老边饺子', '吉林延边冷面', '黑龙江锅包肉', '上海生煎包', '江苏大闸蟹', '青原土鸡']
    const p = normalizeProgression({
      region: 'china', rivalPool: pool, seeds: { china: 'qingyuan' },
      highestRegion: 'china', unlockedRegions: ['jian', 'jiangxi', 'china'], unlockedCharacters: [],
    })
    expect(p.rivalPool).toEqual(pool)
  })

  it('全国旧角色名读档时自动补全地名：对手池与最终排名快照都迁移成带地名的新名', () => {
    const oldPool = [
      '驴肉火烧', '刀削面', '烤全羊', '老边饺子', '延边冷面', '锅包肉',
      '生煎包', '大闸蟹', '西湖醋鱼', '臭鳜鱼', '佛跳墙',
    ]
    const p = normalizeProgression({
      region: 'china',
      rivalPool: oldPool,
      seeds: { china: 'jx-nanchang' },
      highestRegion: 'china',
      unlockedRegions: ['jian', 'jiangxi', 'china'],
      unlockedCharacters: [],
    }, { characterId: 'jizhou', random: seededRandom(7) })
    expect(p.rivalPool).toEqual([
      '河北驴肉火烧', '山西刀削面', '内蒙古烤全羊', '辽宁老边饺子', '吉林延边冷面', '黑龙江锅包肉',
      '上海生煎包', '江苏大闸蟹', '浙江西湖醋鱼', '安徽臭鳜鱼', '福建佛跳墙',
    ])
    const snap = normalizeLastSeason({
      region: 'china',
      season: 1,
      nextRegion: 'world',
      transition: 'promoted',
      humanRank: 1,
      champion: true,
      at: 10,
      standings: [
        { rank: 1, name: '吉州薄酥', isHuman: true, state: 'finalist', balance: 1200, banked: 0, total: 1200, rounds: 10, averageNet: 20, inPromotionZone: true },
        { rank: 2, name: '老边饺子', isHuman: false, state: 'finalist', balance: 1000, banked: 100, total: 1100, rounds: 10, averageNet: 10, inPromotionZone: true },
        { rank: 3, name: '港式鸡蛋仔', isHuman: false, state: 'defeated', balance: 900, banked: 0, total: 900, rounds: 9, averageNet: -11.11, inPromotionZone: false },
      ],
    })
    expect(snap?.standings.map((row) => row.name)).toEqual(['吉州薄酥', '辽宁老边饺子', '香港鸡蛋仔'])
  })
})

describe('赛季结算与升降级', () => {
  const top4 = (humanRank: number) => {
    const order = ['吉州薄酥', '青原土鸡', '吉水腐竹', '永丰霉鱼']
    const winner = order[0]
    if (humanRank === 1) return order.map((name, index) => ({ name, isHuman: index === 0, rank: index + 1 }))
    // 让本家排在第 humanRank 位，其余按顺序补
    const others = ['青原土鸡', '吉水腐竹', '永丰霉鱼']
    const names = [...others]
    names.splice(humanRank - 1, 0, '吉州薄酥')
    return names.map((name, index) => ({ name, isHuman: name === '吉州薄酥', rank: index + 1 }))
  }

  it('吉安前 2 名晋级江西，另一位前 2 名当随行种子，同时记录冠军与击败角色', () => {
    const jian = makeProgression({ region: 'jian', rivalPool: buildSeasonRivals({ region: 'jian', humanCharacterId: 'jizhou' }) })
    const first = finishSeason({ progression: jian, humanCharacterId: 'jizhou', standings: top4(1), humanRank: 1, random: seededRandom(5) })
    expect(first.transition).toBe('promoted')
    expect(first.region).toBe('jiangxi')
    expect(first.champion).toBe(true)
    expect(first.progression.region).toBe('jiangxi')
    expect(first.progression.highestRegion).toBe('jiangxi')
    expect(first.progression.unlockedRegions).toEqual(['jian', 'jiangxi'])
    expect(first.progression.championships.jian).toBe(1)
    expect(first.progression.season).toBe(2)
    expect(first.progression.seeds.jiangxi).toBe(characterByName('青原土鸡')?.id)
    expect(first.progression.rivalPool).toHaveLength(11)
    expect(first.progression.rivalPool).toContain('青原土鸡')
    expect(first.defeatedNames.sort()).toEqual(['青原土鸡', '吉水腐竹', '永丰霉鱼'].sort())

    const second = finishSeason({ progression: jian, humanCharacterId: 'jizhou', standings: top4(2), humanRank: 2, random: seededRandom(5) })
    expect(second.transition).toBe('promoted')
    expect(second.champion).toBe(false)
    expect(second.progression.seeds.jiangxi).toBe(characterByName('青原土鸡')?.id)
    expect(second.progression.championships.jian).toBe(0)
    expect(second.defeatedNames.sort()).toEqual(['吉水腐竹', '永丰霉鱼'].sort())

    const third = finishSeason({ progression: jian, humanCharacterId: 'jizhou', standings: top4(3), humanRank: 3, random: seededRandom(5) })
    expect(third.transition).toBe('stayed')
    expect(third.region).toBe('jian')
    expect(third.progression.region).toBe('jian')
    expect(third.progression.season).toBe(2)
    expect(third.defeatedNames).toEqual(['永丰霉鱼'])
  })

  it('江西/全国前 2 名继续晋级；世界赛前 2 名卫冕（保留前 2、重抽 10 国），3/4 名降回全国', () => {
    const jx = makeProgression({ region: 'jiangxi', highestRegion: 'jiangxi', unlockedRegions: ['jian', 'jiangxi'], rivalPool: buildSeasonRivals({ region: 'jiangxi', humanCharacterId: 'jizhou', seedCharacterId: 'qingyuan' }) })
    const toChina = finishSeason({
      progression: jx, humanCharacterId: 'jizhou',
      standings: [
        { name: '吉州薄酥', isHuman: true, rank: 1 },
        { name: '南昌拌粉', isHuman: false, rank: 2 },
        { name: '九江茶饼', isHuman: false, rank: 3 },
      ],
      humanRank: 1, random: seededRandom(11),
    })
    expect(toChina.transition).toBe('promoted')
    expect(toChina.region).toBe('china')
    expect(toChina.progression.seeds.china).toBe(characterById('jx-nanchang')?.id)
    expect(toChina.progression.championships.jiangxi).toBe(1)

    const cn = { ...toChina.progression }
    const toWorld = finishSeason({
      progression: cn, humanCharacterId: 'jizhou',
      standings: [
        { name: '北京烤鸭', isHuman: false, rank: 1 },
        { name: '吉州薄酥', isHuman: true, rank: 2 },
        { name: '天津麻花', isHuman: false, rank: 3 },
      ],
      humanRank: 2, random: seededRandom(12),
    })
    expect(toWorld.transition).toBe('promoted')
    expect(toWorld.region).toBe('world')
    expect(toWorld.champion).toBe(false)
    expect(toWorld.progression.seeds.world).toBe(characterById('cn-beijing')?.id)
    expect(toWorld.progression.highestRegion).toBe('world')

    const worldProg = toWorld.progression
    const defend = finishSeason({
      progression: worldProg, humanCharacterId: 'jizhou',
      standings: [
        { name: '吉州薄酥', isHuman: true, rank: 1 },
        { name: '日本寿司', isHuman: false, rank: 2 },
        { name: '韩国泡菜', isHuman: false, rank: 3 },
      ],
      humanRank: 1, random: seededRandom(13),
    })
    expect(defend.transition).toBe('world-champion')
    expect(defend.region).toBe('world')
    expect(defend.progression.championships.world).toBe(1)
    expect(defend.progression.seeds.world).toBe(characterById('w-japan')?.id)
    expect(defend.progression.rivalPool).toHaveLength(11)
    expect(defend.progression.rivalPool).toContain('日本寿司')

    const defendSecond = finishSeason({
      progression: worldProg, humanCharacterId: 'jizhou',
      standings: [
        { name: '日本寿司', isHuman: false, rank: 1 },
        { name: '吉州薄酥', isHuman: true, rank: 2 },
        { name: '韩国泡菜', isHuman: false, rank: 3 },
      ],
      humanRank: 2, random: seededRandom(14),
    })
    expect(defendSecond.transition).toBe('world-defended')
    expect(defendSecond.progression.championships.world).toBe(0)

    const relegated = finishSeason({
      progression: worldProg, humanCharacterId: 'jizhou',
      standings: [
        { name: '日本寿司', isHuman: false, rank: 1 },
        { name: '韩国泡菜', isHuman: false, rank: 2 },
        { name: '吉州薄酥', isHuman: true, rank: 3 },
      ],
      humanRank: 3, random: seededRandom(15),
    })
    expect(relegated.transition).toBe('world-relegated')
    expect(relegated.region).toBe('china')
    expect(relegated.progression.region).toBe('china')
    expect(relegated.progression.relegatedEver).toBe(true)
    expect(relegated.progression.returnedAfterRelegation).toBe(false)
    expect(relegated.progression.highestRegion).toBe('world')
    // 降级后再打回世界：记录「王者归来」
    const backToWorld = finishSeason({
      progression: relegated.progression, humanCharacterId: 'jizhou',
      standings: [
        { name: '吉州薄酥', isHuman: true, rank: 1 },
        { name: '北京烤鸭', isHuman: false, rank: 2 },
        { name: '天津麻花', isHuman: false, rank: 3 },
      ],
      humanRank: 1, random: seededRandom(16),
    })
    expect(backToWorld.region).toBe('world')
    expect(backToWorld.progression.returnedAfterRelegation).toBe(true)

    const finalFourth = finishSeason({
      progression: makeProgression({ region: 'world', highestRegion: 'world', unlockedRegions: ['jian', 'jiangxi', 'china', 'world'] }), humanCharacterId: 'jizhou',
      standings: [
        { name: '日本寿司', isHuman: false, rank: 1 },
        { name: '韩国泡菜', isHuman: false, rank: 2 },
        { name: '泰国冬阴功', isHuman: false, rank: 3 },
        { name: '吉州薄酥', isHuman: true, rank: 4 },
      ],
      humanRank: 4, random: seededRandom(17),
    })
    expect(finalFourth.transition).toBe('world-relegated')
    expect(finalFourth.region).toBe('china')
    expect(finalFourth.progression.season).toBe(2)
  })

  it('中途破产：市级强制重开，省/国/世界各降一级并存下「曾降级」', () => {
    const expectations = [
      ['jian', 'jian', false],
      ['jiangxi', 'jian', true],
      ['china', 'jiangxi', true],
      ['world', 'china', true],
    ] as const
    for (const [from, target, demoted] of expectations) {
      const progression = makeProgression({
        region: from, highestRegion: from === 'jian' ? 'jian' : from,
        unlockedRegions: ['jian', 'jiangxi', 'china', 'world'].slice(0, ['jian', 'jiangxi', 'china', 'world'].indexOf(from) + 1) as RegionProgression['unlockedRegions'],
        rivalPool: from === 'jian' ? defaultProgression('jizhou').rivalPool : ['南昌拌粉', '九江茶饼', '景德镇冷粉', '萍乡莲花血鸭', '新余麻辣鸭三件', '鹰潭天师板栗', '赣南脐橙', '宜春松花皮蛋', '抚州南丰蜜桔', '上饶弋阳年糕', '青原土鸡'],
      })
      const result = resolveRelegation({ progression, humanCharacterId: 'jizhou', random: seededRandom(21) })
      expect(result.region).toBe(target)
      expect(result.demoted).toBe(demoted)
      expect(result.progression.region).toBe(target)
      expect(result.progression.season).toBe(2)
      expect(result.progression.relegatedEver).toBe(demoted || from === 'jian' ? demoted : true)
      expect(result.notice.length).toBeGreaterThan(0)
      if (from === 'jian') expect(result.progression.unlockedCharacters).toContain('jizhou')
    }
  })
})

describe('角色解锁与角色解锁金购买', () => {
  it('unlockCharacters 按姓名或 id 解锁，去重且吉安初始角色不算新解锁', () => {
    const p = makeProgression()
    const result = unlockCharacters(p, ['青原土鸡', 'jx-nanchang', '南昌拌粉', '不存在'])
    expect(result.unlocked.map((c) => c.id)).toEqual(['jx-nanchang'])
    expect(result.progression.unlockedCharacters).toContain('jx-nanchang')
    expect(result.progression.unlockedCharacters).toHaveLength(14)
    const again = unlockCharacters(result.progression, ['jx-nanchang'])
    expect(again.unlocked).toEqual([])
    expect(again.progression).toBe(result.progression)
  })

  it('赛季结余 = 总资产（余额 + 存入）超过起始资金 1000 元的部分（负余额照扣）', () => {
    expect(seasonSettlementLeftover(1000, 0)).toBe(0)
    expect(seasonSettlementLeftover(1700, 0)).toBe(700)
    expect(seasonSettlementLeftover(1300, 400)).toBe(700)
    expect(seasonSettlementLeftover(100, 0)).toBe(0)
    expect(seasonSettlementLeftover(-10, 0)).toBe(0)
    expect(seasonSettlementLeftover(-200, 1300)).toBe(100)
  })

  it('carryToUnlockFunds 把本季结余累加进角色解锁金并保留其他进度字段', () => {
    const p = makeProgression({ unlockFunds: 30 })
    const first = carryToUnlockFunds(p, 1250, 300)
    expect(first.carried).toBe(550)
    expect(first.unlockFunds).toBe(580)
    expect(first.progression.unlockFunds).toBe(580)
    expect(first.progression.unlockedCharacters).toEqual(p.unlockedCharacters)
    const none = carryToUnlockFunds(first.progression, 900, 50)
    expect(none.carried).toBe(0)
    expect(none.unlockFunds).toBe(580)
  })

  it('normalizeProgression 清洗 unlockFunds：旧档缺省为 0，非法/负数/小数与超大值按规则处理', () => {
    expect(normalizeProgression(null).unlockFunds).toBe(0)
    expect(normalizeProgression({ unlockFunds: 128 }).unlockFunds).toBe(128)
    expect(normalizeProgression({ unlockFunds: -50 }).unlockFunds).toBe(0)
    expect(normalizeProgression({ unlockFunds: 'abc' }).unlockFunds).toBe(0)
    expect(normalizeProgression({ unlockFunds: 12.9 }).unlockFunds).toBe(12)
    expect(normalizeProgression({ unlockFunds: 1e12 }).unlockFunds).toBe(1e9)
  })

  it('只能用角色解锁金买已到达赛区（不含吉安）的未解锁角色，价格固定（省 25 / 国 40 / 世 60），不扣当前赛季余额/存入', () => {
    expect(unlockPriceFor('jx-nanchang')).toBe(25)
    expect(unlockPriceFor('cn-beijing')).toBe(40)
    expect(unlockPriceFor('w-japan')).toBe(60)
    expect(unlockPriceFor('jizhou')).toBe(0)
    expect(unlockPriceFor('nope')).toBe(0)

    const onlyJian = makeProgression({ unlockFunds: 999 })
    const unreachable = buyCharacterWithUnlockFunds({ progression: onlyJian, characterId: 'jx-nanchang' })
    expect(unreachable.ok).toBe(false)
    expect(unreachable.error).toContain('还没到达')

    const world = makeProgression({
      region: 'world', highestRegion: 'world', unlockedRegions: ['jian', 'jiangxi', 'china', 'world'],
      unlockedCharacters: [...JIAN_CHARACTERS.map((c) => c.id), 'w-japan'],
      unlockFunds: 100,
    })
    // 已解锁 / 吉安角色不能买
    expect(buyCharacterWithUnlockFunds({ progression: world, characterId: 'jizhou' }).ok).toBe(false)
    expect(buyCharacterWithUnlockFunds({ progression: world, characterId: 'w-japan' }).error).toContain('已经解锁')

    // 解锁金不足（省级 25 元，只有 20 解锁金）
    const poor = buyCharacterWithUnlockFunds({ progression: { ...world, unlockFunds: 20 }, characterId: 'jx-nanchang' })
    expect(poor.ok).toBe(false)
    expect(poor.error).toContain('角色解锁金不足')

    // 世界赛也能回头买省级图鉴；只扣解锁金
    const buyJx = buyCharacterWithUnlockFunds({ progression: world, characterId: 'jx-nanchang' })
    expect(buyJx.ok).toBe(true)
    expect(buyJx.price).toBe(25)
    expect(buyJx.unlockFunds).toBe(75)
    expect(buyJx.progression?.unlockFunds).toBe(75)
    expect(buyJx.progression?.unlockedCharacters).toContain('jx-nanchang')
    expect(collectionProgress(buyJx.progression!, 'jiangxi')).toEqual({ owned: 1, total: 10 })
    // 结果不再携带 balance / banked，当前赛季资金完全不受影响
    expect('balance' in (buyJx as object)).toBe(false)
    expect('banked' in (buyJx as object)).toBe(false)

    // 再买全国 40：解锁金 75 → 35
    const buyChina = buyCharacterWithUnlockFunds({ progression: buyJx.progression!, characterId: 'cn-beijing' })
    expect(buyChina.ok).toBe(true)
    expect(buyChina.price).toBe(40)
    expect(buyChina.unlockFunds).toBe(35)
  })
})

describe('切回已通关赛区重打', () => {
  it('只允许切到已到达的非当前赛区；未到达 / 当前赛区 / 非法赛区都拒绝', () => {
    const fresh = makeProgression()
    expect(canSwitchRegion(fresh, 'jiangxi')).toBe(false)
    const unreached = switchRegion({ progression: fresh, humanCharacterId: 'jizhou', region: 'jiangxi' })
    expect(unreached.ok).toBe(false)
    expect(unreached.error).toContain('还没到达')
    const same = switchRegion({ progression: fresh, humanCharacterId: 'jizhou', region: 'jian' })
    expect(same.ok).toBe(false)
    expect(same.error).toContain('不用切换')
    const invalid = switchRegion({ progression: fresh, humanCharacterId: 'jizhou', region: 'mars' as RegionId })
    expect(invalid.ok).toBe(false)
  })

  it('到达世界后可切回吉安 / 全国重打：新开一季、重建对手池，最高赛区与历史记录保留', () => {
    const world = makeProgression({
      region: 'world',
      season: 4,
      highestRegion: 'world',
      unlockedRegions: ['jian', 'jiangxi', 'china', 'world'],
      seeds: { jiangxi: 'qingyuan', china: 'jx-nanchang', world: 'cn-beijing' },
      championships: { jian: 1, jiangxi: 1, china: 1, world: 0 },
      unlockedCharacters: [
        ...defaultProgression('jizhou').unlockedCharacters,
        'jx-nanchang',
        'cn-beijing',
        'w-japan',
      ],
    })
    expect(canSwitchRegion(world, 'jian')).toBe(true)
    expect(canSwitchRegion(world, 'world')).toBe(false)

    const back = switchRegion({ progression: world, humanCharacterId: 'jizhou', region: 'jian', random: seededRandom(7) })
    expect(back.ok).toBe(true)
    expect(back.region).toBe('jian')
    expect(back.notice).toContain('吉安赛区')
    expect(back.notice).toContain('世界赛区')
    const next = back.progression!
    expect(next.region).toBe('jian')
    expect(next.season).toBe(5)
    expect(next.rivalPool).toHaveLength(12)
    expect(next.rivalPool).not.toContain('吉州薄酥')
    expect(next.highestRegion).toBe('world')
    expect(next.unlockedRegions).toEqual(['jian', 'jiangxi', 'china', 'world'])
    expect(next.championships).toEqual({ jian: 1, jiangxi: 1, china: 1, world: 0 })
    expect(next.unlockedCharacters).toEqual(expect.arrayContaining(['jx-nanchang', 'cn-beijing', 'w-japan']))
    expect(next.returnedAfterRelegation).toBe(false)

    // 再切到全国：对手池 11 位（江西种子南昌拌粉随行），赛季继续 +1
    const china = switchRegion({ progression: next, humanCharacterId: 'jizhou', region: 'china', random: seededRandom(9) })
    expect(china.ok).toBe(true)
    expect(china.notice).toContain('全国赛区')
    expect(china.progression!.season).toBe(6)
    expect(china.progression!.rivalPool).toHaveLength(11)
    expect(china.progression!.rivalPool).toContain('南昌拌粉')
    expect(china.progression!.rivalPool).not.toContain('吉州薄酥')
  })

  it('手动切回世界赛不算降级后打回：不触发「王者归来」', () => {
    const relegated = makeProgression({
      region: 'china',
      season: 9,
      highestRegion: 'world',
      unlockedRegions: ['jian', 'jiangxi', 'china', 'world'],
      seeds: { world: 'cn-beijing' },
      relegatedEver: true,
      returnedAfterRelegation: false,
    })
    const back = switchRegion({ progression: relegated, humanCharacterId: 'jizhou', region: 'world', random: seededRandom(3) })
    expect(back.ok).toBe(true)
    expect(back.notice).toContain('切回世界赛区')
    expect(back.progression!.region).toBe('world')
    expect(back.progression!.unlockedRegions).toEqual(['jian', 'jiangxi', 'china', 'world'])
    expect(back.progression!.returnedAfterRelegation).toBe(false)
    expect(back.progression!.relegatedEver).toBe(true)
  })
})

describe('最终赛区排名快照', () => {
  const progression = makeProgression({ region: 'jian', season: 3 })
  const outcome = {
    fromRegion: 'jian' as RegionId,
    region: 'jiangxi' as RegionId,
    transition: 'promoted' as const,
    champion: true,
    rank: 1,
  }
  const standings = [
    { name: '吉州薄酥', isHuman: true, rank: 1, balance: 1200, banked: 0, total: 1200, rounds: 10 },
    { name: '青原土鸡', isHuman: false, rank: 2, balance: 1000, banked: 100, total: 1100, rounds: 10 },
    { name: '吉水腐竹', isHuman: false, rank: 3, balance: 980, banked: 0, total: 980, rounds: 10 },
    { name: '永丰霉鱼', isHuman: false, rank: 4, balance: 900, banked: 0, total: 900, rounds: 10 },
  ]

  it('决赛四强按名次 1–4、已淘汰按场均净收益排 5 名起、未上场列末尾并可规范化', () => {
    const snap = buildSeasonFinalSnapshot({
      progression,
      outcome,
      standings,
      eliminated: [
        { name: '峡江米粉', total: -50, balance: -50, banked: 0, rounds: 4 },
        { name: '新干蜜桔', total: 1200, balance: 1000, banked: 200, rounds: 3 },
      ],
      at: 123,
    })
    expect(snap).toMatchObject({
      region: 'jian', season: 3, nextRegion: 'jiangxi', transition: 'promoted', humanRank: 1, champion: true, at: 123,
    })
    expect(snap.standings.slice(0, 4).map((row) => [row.rank, row.name, row.state, row.inPromotionZone, row.averageNet])).toEqual([
      [1, '吉州薄酥', 'finalist', true, 20],
      [2, '青原土鸡', 'finalist', true, 10],
      [3, '吉水腐竹', 'finalist', false, -2],
      [4, '永丰霉鱼', 'finalist', false, -10],
    ])
    expect(snap.standings.find((row) => row.name === '新干蜜桔')).toMatchObject({ rank: 5, state: 'defeated', averageNet: 66.67 })
    expect(snap.standings.find((row) => row.name === '峡江米粉')).toMatchObject({ rank: 6, state: 'defeated', averageNet: -262.5 })
    const unused = snap.standings.filter((row) => row.state === 'unused')
    expect(unused).toHaveLength(7)
    expect(unused.every((row) => row.rank === null && row.total === null && row.averageNet === null)).toBe(true)
    // 规范化后原样保留（用于服务端落档 / 读档 / 大厅回看）
    expect(normalizeLastSeason(snap)).toEqual(snap)
    // 随进度规范化时也会保留
    const normalized = normalizeProgression({ ...progression, lastSeason: snap }, { characterId: 'jizhou', random: seededRandom(7) })
    expect(normalized.lastSeason).toEqual(snap)
  })

  it('非法/脏快照被丢弃或夹紧，不影响旧档正常读入', () => {
    expect(normalizeLastSeason(null)).toBeNull()
    expect(normalizeLastSeason({ ...outcome })).toBeNull()
    const valid = buildSeasonFinalSnapshot({ progression, outcome, standings, at: 5 })
    expect(normalizeLastSeason({ ...valid, humanRank: 9 })).toBeNull()
    expect(normalizeLastSeason({ ...valid, transition: 'bogus' })).toBeNull()
    expect(normalizeLastSeason({ ...valid, standings: [] })).toBeNull()
    expect(normalizeLastSeason({ ...valid, standings: valid.standings.filter((row) => !row.isHuman) })).toBeNull()
    const cleaned = normalizeLastSeason({
      ...valid,
      at: 'oops',
      standings: [
        { ...valid.standings[0], averageNet: 'oops', extra: 'drop' },
        { ...valid.standings[1], rank: 9 }, // finalist 名次越界被丢弃
        ...valid.standings.slice(2),
      ],
    })
    expect(cleaned).not.toBeNull()
    expect(cleaned!.at).toBe(0)
    expect(cleaned!.standings[0].averageNet).toBeNull()
    expect('extra' in cleaned!.standings[0]).toBe(false)
    expect(cleaned!.standings.some((row) => row.name === '青原土鸡')).toBe(false)
    expect(normalizeProgression({ ...progression, lastSeason: { bad: true } }, { characterId: 'jizhou' }).lastSeason).toBeNull()
  })

  it('四赛区最终排名字典：按赛区保留，清洗键与快照不一致的数据，并从旧 lastSeason 迁移', () => {
    const jianSnap = buildSeasonFinalSnapshot({
      progression,
      outcome: { fromRegion: 'jian', region: 'jiangxi', transition: 'promoted', champion: true, rank: 1 },
      standings,
      at: 10,
    })
    const jxSnap = buildSeasonFinalSnapshot({
      progression: { ...progression, region: 'jiangxi' },
      outcome: { fromRegion: 'jiangxi', region: 'china', transition: 'promoted', champion: false, rank: 2 },
      standings: standings.map((row) => ({ ...row, isHuman: row.name === '青原土鸡', rank: row.name === '青原土鸡' ? 2 : row.name === '吉州薄酥' ? 1 : row.rank })),
      at: 20,
    })
    expect(defaultProgression('jizhou').regionFinals).toEqual({})
    const normalized = normalizeProgression({
      ...progression,
      regionFinals: {
        jian: jianSnap,
        jiangxi: { ...jianSnap, region: 'jian' }, // 键错位 → 丢弃
        world: { ...jianSnap, humanRank: 9 }, // 非法 → 丢弃
      },
      lastSeason: jianSnap,
    }, { characterId: 'jizhou', random: seededRandom(7) })
    expect(Object.keys(normalized.regionFinals)).toEqual(['jian'])
    expect(normalized.regionFinals.jian).toEqual(jianSnap)

    const both = normalizeRegionFinals({ jian: jianSnap, jiangxi: jxSnap }, jxSnap)
    expect(Object.keys(both)).toEqual(['jian', 'jiangxi'])
    expect(both.jiangxi).toEqual(jxSnap)

    // 旧档没有 regionFinals：从 lastSeason 补一份
    const migrated = normalizeProgression({ ...progression, lastSeason: jianSnap }, { characterId: 'jizhou', random: seededRandom(7) })
    expect(Object.keys(migrated.regionFinals)).toEqual(['jian'])
    expect(migrated.regionFinals.jian).toEqual(jianSnap)
  })
})
