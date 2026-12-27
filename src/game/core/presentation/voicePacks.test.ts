import { describe, expect, it } from 'vitest'
import {
  AI_VOICE_PACKS,
  CHARACTER_VOICE_OVERRIDES,
  DIALECT_VOICE_PACKS,
  CHARACTER_VOICE_PACKS,
  VOICE_PACK_AUDIO_FILES,
  seatVoiceSound,
  tableAiVoicePacks,
  tableVoiceSound,
  voicePackAudioFiles,
  voicePackForCharacter,
  voicePackForPlayer,
  voicePackForSeat,
  voicePackForTable,
  voicePacksForTable,
  voiceSoundFile,
} from './voicePacks'
import { TABLE_CHARACTERS } from '../local/tableCharacters'

describe('按座位分配语音包', () => {
  it('本家沿用默认男声，未收录名字回退到三个 AI 座位原先的女声、大叔、青年', () => {
    expect(voicePackForSeat(0)).toBe('default')
    expect(voicePackForSeat(1)).toBe('female')
    expect(voicePackForSeat(2)).toBe('uncle')
    expect(voicePackForSeat(3)).toBe('youth')
    expect(voicePackForSeat(-1)).toBe('default')
    expect(voicePackForSeat(4)).toBe('default')
    expect(voicePackForSeat(Number.NaN)).toBe('default')
  })

  it('牌名和吃碰杠胡自摸按声线走子目录，其余音效保持原路径', () => {
    expect(voiceSoundFile('1m.mp3', 'default')).toBe('1m.mp3')
    expect(voiceSoundFile('1m.mp3', 'female')).toBe('voices/female/1m.mp3')
    expect(voiceSoundFile('7z.mp3', 'uncle')).toBe('voices/uncle/7z.mp3')
    expect(voiceSoundFile('zimo.mp3', 'youth')).toBe('voices/youth/zimo.mp3')
    expect(voiceSoundFile('chi.mp3', 'aunt')).toBe('voices/aunt/chi.mp3')
    expect(voiceSoundFile('peng.mp3', 'boss')).toBe('voices/boss/peng.mp3')
    expect(voiceSoundFile('gang.mp3', 'girl')).toBe('voices/girl/gang.mp3')
    expect(voiceSoundFile('hu.mp3', 'grandma')).toBe('voices/grandma/hu.mp3')
    expect(voiceSoundFile('1s.mp3', 'grandpa')).toBe('voices/grandpa/1s.mp3')
    // 摸牌、出牌、骰子等非人声/非报牌音效不套语音包目录
    expect(voiceSoundFile('dapai.mp3', 'female')).toBe('dapai.mp3')
    expect(voiceSoundFile('give.mp3', 'uncle')).toBe('give.mp3')
    expect(voiceSoundFile('deal.mp3', 'youth')).toBe('deal.mp3')
    expect(voiceSoundFile(null, 'female')).toBeNull()
  })

  it('seatVoiceSound 按座位号直接给出实际路径', () => {
    expect(seatVoiceSound('hu.mp3', 0)).toBe('hu.mp3')
    expect(seatVoiceSound('hu.mp3', 1)).toBe('voices/female/hu.mp3')
    expect(seatVoiceSound('peng.mp3', 2)).toBe('voices/uncle/peng.mp3')
    expect(seatVoiceSound('1s.mp3', 3)).toBe('voices/youth/1s.mp3')
  })

  it('AI 声线按角色名固定：同一角色换座位用同一声线，本家仍是默认男声', () => {
    for (const name of ['青原土鸡', '吉水腐竹', '景德镇冷粉', '北京烤鸭']) {
      const pack = voicePackForPlayer(1, name)
      expect(AI_VOICE_PACKS).toContain(pack)
      expect(voicePackForPlayer(2, name)).toBe(pack)
      expect(voicePackForPlayer(3, name)).toBe(pack)
      expect(voicePackForPlayer(0, name)).toBe('default')
      expect(seatVoiceSound('hu.mp3', 1, name)).toBe(seatVoiceSound('hu.mp3', 3, name))
      expect(seatVoiceSound('hu.mp3', 1, name)).toContain(`voices/${pack}/hu.mp3`)
    }
    // 未收录的名字（测试占位名等）回退按座位分配，不改变旧行为
    expect(voicePackForPlayer(2, 'P2')).toBe('uncle')
    expect(voicePackForPlayer(2, '')).toBe('uncle')
    expect(voicePackForPlayer(2)).toBe('uncle')
    expect(CHARACTER_VOICE_OVERRIDES).toEqual({})
  })

  it('87 个角色全部有手工固定声线，十二套 AI 声线都被用到且分布合理', () => {
    const counts = new Map<string, number>()
    for (const character of TABLE_CHARACTERS) {
      expect(CHARACTER_VOICE_PACKS[character.name], character.name).toBeDefined()
      const pack = voicePackForCharacter(character.name)
      expect(pack).toBe(CHARACTER_VOICE_PACKS[character.name])
      counts.set(pack, (counts.get(pack) ?? 0) + 1)
    }
    expect(TABLE_CHARACTERS).toHaveLength(87)
    expect(Object.keys(CHARACTER_VOICE_PACKS)).toHaveLength(87)
    expect([...counts.keys()].sort()).toEqual([...AI_VOICE_PACKS].sort())
    // 人声每套 6–16 个角色，避免整套声线沦为兜底；方言声线只给对应地域的角色，1–8 个即可
    for (const pack of AI_VOICE_PACKS) {
      const count = counts.get(pack) ?? 0
      if (DIALECT_VOICE_PACKS.includes(pack)) {
        expect(count).toBeGreaterThanOrEqual(1)
        expect(count).toBeLessThanOrEqual(8)
      } else {
        expect(count).toBeGreaterThanOrEqual(6)
        expect(count).toBeLessThanOrEqual(16)
      }
    }
  })

  it('四套方言声线按地域分给对应角色', () => {
    // 东北：辽宁老边饺子（沈阳）、吉林延边冷面（吉林）、黑龙江锅包肉（哈尔滨）
    expect(voicePackForCharacter('辽宁老边饺子')).toBe('dongbei')
    expect(voicePackForCharacter('吉林延边冷面')).toBe('dongbei')
    expect(voicePackForCharacter('黑龙江锅包肉')).toBe('dongbei')
    // 天津：天津麻花、河北驴肉火烧（河北，邻近天津的冀鲁官话区）
    expect(voicePackForCharacter('天津麻花')).toBe('tianjin')
    expect(voicePackForCharacter('河北驴肉火烧')).toBe('tianjin')
    // 四川/西南：重庆火锅、四川麻婆豆腐、贵州酸汤鱼（贵州）、云南过桥米线（云南）
    expect(voicePackForCharacter('重庆火锅')).toBe('sichuan')
    expect(voicePackForCharacter('四川麻婆豆腐')).toBe('sichuan')
    expect(voicePackForCharacter('贵州酸汤鱼')).toBe('sichuan')
    expect(voicePackForCharacter('云南过桥米线')).toBe('sichuan')
    // 粤语：广东虾饺、香港鸡蛋仔、澳门葡式蛋挞
    expect(voicePackForCharacter('广东虾饺')).toBe('cantonese')
    expect(voicePackForCharacter('香港鸡蛋仔')).toBe('cantonese')
    expect(voicePackForCharacter('澳门葡式蛋挞')).toBe('cantonese')
    // 补地名前的旧名也按同一角色声线走（旧存档 / 回放兼容）
    expect(voicePackForCharacter('驴肉火烧')).toBe('tianjin')
    expect(voicePackForCharacter('港式鸡蛋仔')).toBe('cantonese')
    expect(voicePackForCharacter('瓦罐汤')).toBe('grandma')
    // 吉安/江西角色与其余角色保持普通话人声，不配方言
    for (const name of ['青原土鸡', '吉水腐竹', '南昌拌粉', '广西螺蛳粉', '北京烤鸭']) {
      expect(DIALECT_VOICE_PACKS).not.toContain(voicePackForCharacter(name))
    }
    expect(DIALECT_VOICE_PACKS).toHaveLength(4)
  })

  it('未收录角色名仍能按哈希拿到稳定声线', () => {
    const name = '测试路人角色'
    const pack = voicePackForCharacter(name)
    expect(AI_VOICE_PACKS).toContain(pack)
    expect(voicePackForCharacter(name)).toBe(pack)
  })
})

describe('同桌防撞声', () => {
  it('三家基础声线各不相同时原样使用', () => {
    // 吉水腐竹=female、永新狗肉=uncle、峡江米粉=youth
    const names = ['吉州薄酥', '吉水腐竹', '永新狗肉', '峡江米粉']
    expect(voicePacksForTable(names)).toEqual(['default', 'female', 'uncle', 'youth'])
    expect(tableVoiceSound('peng.mp3', 1, names)).toBe('voices/female/peng.mp3')
    expect(tableVoiceSound('1s.mp3', 3, names)).toBe('voices/youth/1s.mp3')
  })

  it('同桌撞声时座位靠后的角色按固定顺序让位到空闲声线，三家互不相同', () => {
    // 三位都是 female 基础声线：seat1 保留 female，seat2 让到 uncle，seat3 再让到 youth
    const names = ['吉州薄酥', '吉水腐竹', '井冈蜜柚', '景德镇冷粉']
    expect(voicePacksForTable(names)).toEqual(['default', 'female', 'uncle', 'youth'])
    expect(voicePackForTable(1, names)).toBe('female')
    expect(voicePackForTable(2, names)).toBe('uncle')
    expect(voicePackForTable(3, names)).toBe('youth')
    expect(tableVoiceSound('hu.mp3', 2, names)).toBe('voices/uncle/hu.mp3')
    // 同一桌结果稳定，重复调用不变
    expect(voicePacksForTable(names)).toEqual(voicePacksForTable(names))
  })

  it('本家固定默认男声，换任一个对手只重算 AI 三家且依然互不相同', () => {
    // aunt、boss、girl 同桌
    const names = ['吉州薄酥', '青原土鸡', '安福火腿', '新干蜜桔']
    const packs = voicePacksForTable(names)
    expect(packs[0]).toBe('default')
    expect(new Set(packs.slice(1)).size).toBe(3)
    expect(packs).toEqual(['default', 'aunt', 'boss', 'girl'])
    // 名单不足 4 人或空位按座位兜底
    const short = voicePacksForTable(['吉州薄酥'])
    expect(short).toEqual(['default', 'female', 'uncle', 'youth'])
    expect(voicePackForTable(0, names)).toBe('default')
    expect(voicePackForTable(-1, names)).toBe('default')
  })

  it('撞声让位只在普通话人声里挑，不会让普通角色改说方言', () => {
    // 三位 base=female 的 AI：依次 female、uncle、youth，不会轮到最后面的方言
    const names = ['吉州薄酥', '吉水腐竹', '井冈蜜柚', '景德镇冷粉']
    expect(voicePacksForTable(names)).toEqual(['default', 'female', 'uncle', 'youth'])
    // 两个天津角色同桌撞声（天津麻花、河北驴肉火烧都是 tianjin）：seat1 保留 tianjin，seat2 让到空闲人声 female
    const tianjin = ['吉州薄酥', '天津麻花', '河北驴肉火烧', '吉水腐竹']
    expect(voicePacksForTable(tianjin)).toEqual(['default', 'tianjin', 'female', 'uncle'])
    expect(tableAiVoicePacks(tianjin)).toEqual(['tianjin', 'female', 'uncle'])
  })

  it('三名相同基础声线的 AI 依次让位后仍使用不同的 AI 声线目录', () => {
    // 九江茶饼、马来西亚椰浆饭、江西瓦罐汤 都是 grandma
    const names = ['吉州薄酥', '九江茶饼', '马来西亚椰浆饭', '江西瓦罐汤']
    const packs = voicePacksForTable(names)
    expect(packs[0]).toBe('default')
    expect(new Set(packs.slice(1)).size).toBe(3)
    // 按候选顺序顺位：seat1 保留 grandma，seat2 取 grandma 后一位 grandpa，seat3 再取 female
    expect(packs[1]).toBe('grandma')
    expect(packs[2]).toBe('grandpa')
    expect(packs[3]).toBe('female')
  })
})

describe('语音包预加载清单', () => {
  it('按桌只取实际用到的 AI 声线（去重、不含本家默认声线）', () => {
    expect(tableAiVoicePacks(['吉州薄酥', '吉水腐竹', '永新狗肉', '峡江米粉'])).toEqual(['female', 'uncle', 'youth'])
    // 同桌撞声让位后取让位结果：三位都是 grandma → 只预加载 grandma / grandpa / female
    expect(tableAiVoicePacks(['吉州薄酥', '九江茶饼', '马来西亚椰浆饭', '江西瓦罐汤'])).toEqual(['grandma', 'grandpa', 'female'])
    // 空名单 / 只有本家：按座位兜底三家，正好三套不重复
    expect(tableAiVoicePacks([])).toEqual(['female', 'uncle', 'youth'])
    expect(tableAiVoicePacks(['吉州薄酥'])).toEqual(['female', 'uncle', 'youth'])
    // 每桌最多 3 套，不会预加载全部 12 套
    expect(tableAiVoicePacks(['吉州薄酥', '吉水腐竹', '永新狗肉', '峡江米粉']).length).toBe(3)
  })

  it('覆盖十二套声线各 39 条语音，共 468 条且无重复', () => {
    expect(AI_VOICE_PACKS).toHaveLength(12)
    expect(VOICE_PACK_AUDIO_FILES).toHaveLength(468)
    expect(new Set(VOICE_PACK_AUDIO_FILES).size).toBe(468)
    for (const pack of AI_VOICE_PACKS) {
      expect(voicePackAudioFiles(pack)).toHaveLength(39)
      expect(VOICE_PACK_AUDIO_FILES).toContain(`voices/${pack}/1m.mp3`)
      expect(VOICE_PACK_AUDIO_FILES).toContain(`voices/${pack}/7z.mp3`)
      expect(VOICE_PACK_AUDIO_FILES).toContain(`voices/${pack}/zimo.mp3`)
    }
    expect(VOICE_PACK_AUDIO_FILES.some((file) => file.includes('dapai'))).toBe(false)
  })
})
