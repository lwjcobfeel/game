import { describe, expect, it } from 'vitest'
import {
  CHARACTERS_BY_REGION,
  DEFAULT_CHARACTER,
  INITIAL_UNLOCKED_CHARACTER_IDS,
  LEGACY_CHARACTER_NAMES,
  RIVAL_CHARACTER_NAMES,
  TABLE_CHARACTERS,
  canonicalCharacterName,
  characterAvatarById,
  characterAvatarByName,
  characterById,
  characterByName,
  charactersByRegion,
  isRegionId,
  rivalCharactersForRegion,
} from './tableCharacters'

describe('四赛区 87 个角色', () => {
  it('吉安 13 + 江西 10 + 全国 34 + 世界 30，id/名字/头像都不重复', () => {
    expect(TABLE_CHARACTERS).toHaveLength(87)
    expect(charactersByRegion('jian')).toHaveLength(13)
    expect(charactersByRegion('jiangxi')).toHaveLength(10)
    expect(charactersByRegion('china')).toHaveLength(34)
    expect(charactersByRegion('world')).toHaveLength(30)
    expect(Object.keys(CHARACTERS_BY_REGION).sort()).toEqual(['china', 'jian', 'jiangxi', 'world'])
    expect(new Set(TABLE_CHARACTERS.map((c) => c.id)).size).toBe(87)
    expect(new Set(TABLE_CHARACTERS.map((c) => c.name)).size).toBe(87)
    expect(new Set(TABLE_CHARACTERS.map((c) => c.avatar)).size).toBe(87)
    expect(DEFAULT_CHARACTER.name).toBe('吉州薄酥')
    expect(DEFAULT_CHARACTER.avatar).toContain('avatars/jizhou.webp')
    expect(RIVAL_CHARACTER_NAMES).toEqual([
      '青原土鸡', '吉水腐竹', '永丰霉鱼', '峡江米粉', '新干蜜桔', '安福火腿',
      '永新狗肉', '井冈蜜柚', '泰和萝卜', '万安鱼头', '遂川板鸭', '横江葡萄',
    ])
    expect(INITIAL_UNLOCKED_CHARACTER_IDS).toHaveLength(13)
    for (const character of TABLE_CHARACTERS) {
      expect(character.avatar).toContain(`avatars/${character.id}.webp`)
      expect(character.tier).toBeGreaterThanOrEqual(1)
      expect(character.tier).toBeLessThanOrEqual(4)
      if (character.region === 'jian') expect(character.id.startsWith('jx-')).toBe(false)
      if (character.region === 'jiangxi') expect(character.id.startsWith('jx-')).toBe(true)
      if (character.region === 'china') expect(character.id.startsWith('cn-')).toBe(true)
      if (character.region === 'world') expect(character.id.startsWith('w-')).toBe(true)
    }
    // 市级对手 = 吉安 13 个里去掉本家默认角色
    expect(rivalCharactersForRegion('jian')).toHaveLength(12)
    expect(rivalCharactersForRegion('jiangxi')).toHaveLength(10)
    expect(rivalCharactersForRegion('china')).toHaveLength(34)
    expect(rivalCharactersForRegion('world')).toHaveLength(30)
    expect(isRegionId('jian')).toBe(true)
    expect(isRegionId('mars')).toBe(false)
  })

  it('按 id / 名字都能找到各赛区角色和头像，未知输入返回 undefined', () => {
    expect(characterById('qingyuan')?.name).toBe('青原土鸡')
    expect(characterByName('吉州薄酥')?.id).toBe('jizhou')
    expect(characterAvatarById('wanan')).toBe(characterAvatarByName('万安鱼头'))
    expect(characterAvatarByName('横江葡萄')).toContain('avatars/hengjiang.webp')
    expect(characterById('jx-nanchang')?.name).toBe('南昌拌粉')
    expect(characterById('jx-nanchang')?.region).toBe('jiangxi')
    expect(characterById('cn-beijing')?.region).toBe('china')
    expect(characterById('w-japan')?.region).toBe('world')
    expect(characterAvatarById('jx-nanchang')).toContain('avatars/jx-nanchang.webp')
    expect(characterById('nope')).toBeUndefined()
    expect(characterByName('')).toBeUndefined()
    expect(characterAvatarById('nope')).toBeUndefined()
    expect(characterAvatarByName('不存在')).toBeUndefined()
  })

  it('全国赛区 34 个角色名全部带省级行政区地名，补名前旧名按别名兼容', () => {
    expect(CHARACTERS_BY_REGION.china.map((character) => character.name)).toEqual([
      '北京烤鸭', '天津麻花', '河北驴肉火烧', '山西刀削面', '内蒙古烤全羊', '辽宁老边饺子',
      '吉林延边冷面', '黑龙江锅包肉', '上海生煎包', '江苏大闸蟹', '浙江西湖醋鱼', '安徽臭鳜鱼',
      '福建佛跳墙', '江西瓦罐汤', '山东煎饼卷大葱', '河南烩面', '湖北热干面', '湖南臭豆腐',
      '广东虾饺', '广西螺蛳粉', '海南文昌鸡', '重庆火锅', '四川麻婆豆腐', '贵州酸汤鱼',
      '云南过桥米线', '西藏酥油茶', '陕西肉夹馍', '甘肃兰州牛肉面', '青海酿皮', '宁夏手抓羊肉',
      '新疆大盘鸡', '香港鸡蛋仔', '澳门葡式蛋挞', '台湾凤梨酥',
    ])
    expect(canonicalCharacterName(' 驴肉火烧 ')).toBe('河北驴肉火烧')
    expect(canonicalCharacterName('港式鸡蛋仔')).toBe('香港鸡蛋仔')
    expect(canonicalCharacterName('北京烤鸭')).toBe('北京烤鸭')
    expect(Object.keys(LEGACY_CHARACTER_NAMES)).toHaveLength(31)
    for (const [oldName, newName] of Object.entries(LEGACY_CHARACTER_NAMES)) {
      expect(characterByName(oldName)?.name).toBe(newName)
      expect(characterByName(oldName)?.id).toBe(characterByName(newName)?.id)
      expect(characterAvatarByName(oldName)).toBe(characterAvatarByName(newName))
    }
  })
})
