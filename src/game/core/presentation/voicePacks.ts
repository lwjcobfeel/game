import { TILE_TYPES, tileAudioFile } from '../rules/tiles'
import { characterByName } from '../local/tableCharacters'

/** 语音包标识：default 是原来的一套男声（本家），其余十二套是给 AI 座位准备的独立声线（八套人声 + 四套方言）。 */
export const VOICE_PACK_IDS = [
  'default',
  'female',
  'uncle',
  'youth',
  'aunt',
  'boss',
  'girl',
  'grandma',
  'grandpa',
  'dongbei',
  'sichuan',
  'tianjin',
  'cantonese',
] as const
export type VoicePackId = (typeof VOICE_PACK_IDS)[number]
/** 十二套 AI 声线（八套人声 + 四套方言；默认男声留给本家，不参与角色分配）。 */
export type AiVoicePackId = Exclude<VoicePackId, 'default'>

/** 按座位分配语音包（未收录角色名时的兜底）：本家（0）沿用默认男声，三个 AI 座位各用一套。 */
const SEAT_VOICE_PACKS: readonly VoicePackId[] = ['default', 'female', 'uncle', 'youth']

/** 十二套 AI 声线：顺序即「撞声让位」时的候选顺序（人声在前，方言在后）。 */
export const AI_VOICE_PACKS: readonly AiVoicePackId[] = [
  'female',
  'uncle',
  'youth',
  'aunt',
  'boss',
  'girl',
  'grandma',
  'grandpa',
  'dongbei',
  'sichuan',
  'tianjin',
  'cantonese',
]

/** 四套方言声线：只分给对应地域的角色，数量少、不参与撞声让位（让位只在普通话人声里找）。 */
export const DIALECT_VOICE_PACKS: readonly AiVoicePackId[] = ['dongbei', 'sichuan', 'tianjin', 'cantonese']

/** 八套普通话人声：同桌撞声时的让位候选池。 */
const HUMAN_VOICE_PACKS: readonly AiVoicePackId[] = AI_VOICE_PACKS.filter(
  (pack) => !DIALECT_VOICE_PACKS.includes(pack),
)

/**
 * 87 个角色 → 十二套 AI 声线的固定映射（按食材类型、文案气质、角色名与方言地域手工配置）。
 * 未收录角色名按角色名稳定哈希兜底，保证任何名字都能在同桌分到一条可用声线。
 */
export const CHARACTER_VOICE_PACKS: Readonly<Record<string, AiVoicePackId>> = {
  // 吉安赛区（13）
  吉州薄酥: 'grandma',
  青原土鸡: 'aunt',
  吉水腐竹: 'female',
  永丰霉鱼: 'grandpa',
  峡江米粉: 'youth',
  新干蜜桔: 'girl',
  安福火腿: 'boss',
  永新狗肉: 'uncle',
  井冈蜜柚: 'female',
  泰和萝卜: 'girl',
  万安鱼头: 'boss',
  遂川板鸭: 'grandpa',
  横江葡萄: 'girl',
  // 江西赛区（10）
  南昌拌粉: 'aunt',
  九江茶饼: 'grandma',
  景德镇冷粉: 'female',
  萍乡莲花血鸭: 'uncle',
  新余麻辣鸭三件: 'aunt',
  鹰潭天师板栗: 'grandpa',
  赣南脐橙: 'girl',
  宜春松花皮蛋: 'youth',
  抚州南丰蜜桔: 'female',
  上饶弋阳年糕: 'aunt',
  // 全国赛区（34）
  北京烤鸭: 'boss',
  天津麻花: 'tianjin',
  河北驴肉火烧: 'tianjin',
  山西刀削面: 'uncle',
  内蒙古烤全羊: 'boss',
  辽宁老边饺子: 'dongbei',
  吉林延边冷面: 'dongbei',
  黑龙江锅包肉: 'dongbei',
  上海生煎包: 'uncle',
  江苏大闸蟹: 'boss',
  浙江西湖醋鱼: 'female',
  安徽臭鳜鱼: 'grandpa',
  福建佛跳墙: 'boss',
  江西瓦罐汤: 'grandma',
  山东煎饼卷大葱: 'youth',
  河南烩面: 'uncle',
  湖北热干面: 'aunt',
  湖南臭豆腐: 'uncle',
  广东虾饺: 'cantonese',
  广西螺蛳粉: 'girl',
  海南文昌鸡: 'female',
  重庆火锅: 'sichuan',
  四川麻婆豆腐: 'sichuan',
  贵州酸汤鱼: 'sichuan',
  云南过桥米线: 'sichuan',
  西藏酥油茶: 'grandpa',
  陕西肉夹馍: 'youth',
  甘肃兰州牛肉面: 'boss',
  青海酿皮: 'girl',
  宁夏手抓羊肉: 'uncle',
  新疆大盘鸡: 'boss',
  香港鸡蛋仔: 'cantonese',
  澳门葡式蛋挞: 'cantonese',
  台湾凤梨酥: 'girl',
  // 世界赛区（30）
  日本寿司: 'boss',
  韩国泡菜: 'aunt',
  泰国冬阴功: 'uncle',
  越南河粉: 'female',
  印度飞饼: 'youth',
  土耳其烤肉: 'uncle',
  新加坡辣椒蟹: 'aunt',
  马来西亚椰浆饭: 'grandma',
  印尼炒饭: 'uncle',
  意大利披萨: 'youth',
  法国可颂: 'female',
  德国香肠: 'boss',
  西班牙海鲜饭: 'youth',
  英国炸鱼薯条: 'uncle',
  希腊酸奶: 'female',
  俄罗斯红菜汤: 'grandpa',
  瑞士奶酪火锅: 'aunt',
  美国汉堡: 'youth',
  加拿大肉汁薯条: 'boss',
  墨西哥塔可: 'girl',
  巴西烤肉: 'uncle',
  阿根廷馅饼: 'youth',
  秘鲁腌鱼生: 'female',
  古巴三明治: 'boss',
  澳大利亚肉派: 'grandpa',
  新西兰奇异果: 'girl',
  埃及库沙利: 'grandma',
  摩洛哥塔吉锅: 'grandma',
  南非烤肉: 'uncle',
  埃塞俄比亚英吉拉: 'aunt',
}

/**
 * 可选覆盖表：想单独调整某个角色的声线，在这里加一条即可压过 CHARACTER_VOICE_PACKS。
 * 键为角色名（tableCharacters.ts 里的中文名），值为十二套 AI 声线之一。
 */
export const CHARACTER_VOICE_OVERRIDES: Readonly<Record<string, AiVoicePackId>> = {}

/** 角色名稳定哈希到十二套 AI 声线之一（仅用于未收录名字兜底）。 */
function hashedVoicePack(name: string): AiVoicePackId {
  // FNV-1a 32 位哈希：稳定、对中文名分布均匀，不依赖运行环境。
  let hash = 0x811c9dc5
  for (const char of name) {
    hash ^= char.codePointAt(0) ?? 0
    hash = Math.imul(hash, 0x01000193)
  }
  return AI_VOICE_PACKS[(hash >>> 0) % AI_VOICE_PACKS.length]
}

/** 角色固定声线：覆盖表优先，其次手工映射，未收录角色名走稳定哈希（旧名先按别名归到现用名）。 */
export function voicePackForCharacter(name: string): AiVoicePackId {
  const raw = name.trim()
  const key = characterByName(raw)?.name ?? raw
  return CHARACTER_VOICE_OVERRIDES[key] ?? CHARACTER_VOICE_PACKS[key] ?? hashedVoicePack(key)
}

/** 会按座位声线播放的语音文件：34 个牌名报牌 + 5 个动作喊话（吃/碰/杠/胡/自摸）。 */
const ACTION_VOICE_FILES = ['chi.mp3', 'peng.mp3', 'gang.mp3', 'hu.mp3', 'zimo.mp3'] as const
const VOICE_SOUND_FILES = new Set<string>([
  ...TILE_TYPES.map((tile) => tileAudioFile(tile)).filter((file): file is string => Boolean(file)),
  ...ACTION_VOICE_FILES,
])

export function voicePackForSeat(seat: number): VoicePackId {
  return Number.isInteger(seat) ? (SEAT_VOICE_PACKS[seat] ?? 'default') : 'default'
}

/**
 * 某座位某个角色的基础声线（不考虑同桌撞声）：本家（座位 0）沿用默认男声；
 * AI 座位优先按已收录角色名绑定固定声线，名字缺失或不在角色表里时回退按座位分配。
 */
export function voicePackForPlayer(seat: number, playerName?: string | null): VoicePackId {
  if (!Number.isInteger(seat) || seat <= 0 || seat >= SEAT_VOICE_PACKS.length) return 'default'
  const name = playerName?.trim()
  if (name && characterByName(name)) return voicePackForCharacter(name)
  return voicePackForSeat(seat)
}

/**
 * 一桌四人的实际声线（按 playerNames 下标为座位号）：
 * - 本家（0）固定默认男声；
 * - AI 座位（1→3）依次取各自角色的基础声线，若与前面座位撞声，则从自己的基础声线起顺位找本桌还没被占用的
 *   一套空闲的普通话人声顶上（方言声线不参与让位），保证同一桌三家 AI 听感上互不相同；
 * - 结果只由「本桌角色 + 座位顺序」决定：同一桌整局/整季内稳定，换人后才重新计算。
 */
export function voicePacksForTable(playerNames: readonly (string | null | undefined)[] = []): VoicePackId[] {
  const seats = [0, 1, 2, 3]
  const used = new Set<VoicePackId>()
  return seats.map((seat) => {
    const own = voicePackForPlayer(seat, playerNames[seat])
    if (own === 'default') return own
    if (!used.has(own)) {
      used.add(own)
      return own
    }
    // 让位只从普通话人声里挑：方言声线绑定地域人设，不能因为同桌撞声就让普通角色改说方言；
    // 方言角色撞声时同样让给空闲人声。8 套人声对 3 个 AI 座位一定够用，最后再兜底扫一遍全部声线。
    const humanStart = HUMAN_VOICE_PACKS.indexOf(own)
    for (let step = 1; step <= HUMAN_VOICE_PACKS.length; step += 1) {
      const candidate = HUMAN_VOICE_PACKS[(humanStart + step + HUMAN_VOICE_PACKS.length) % HUMAN_VOICE_PACKS.length]
      if (!used.has(candidate)) {
        used.add(candidate)
        return candidate
      }
    }
    for (const candidate of AI_VOICE_PACKS) {
      if (!used.has(candidate)) {
        used.add(candidate)
        return candidate
      }
    }
    used.add(own)
    return own
  })
}

/** 某座位在实际四人名单下的声线（同桌撞声时顺位让位）。 */
export function voicePackForTable(seat: number, playerNames: readonly (string | null | undefined)[] = []): VoicePackId {
  return Number.isInteger(seat) ? (voicePacksForTable(playerNames)[seat] ?? 'default') : 'default'
}

/**
 * 一桌实际会用到的 AI 声线集合（去重、去掉本家默认声线，保持座位顺序）。
 * 供「按桌预加载」使用：只下载这一桌三家对手的 3 套语音，不再首屏后台全量拉 12 套。
 */
export function tableAiVoicePacks(playerNames: readonly (string | null | undefined)[] = []): AiVoicePackId[] {
  const packs: AiVoicePackId[] = []
  for (const pack of voicePacksForTable(playerNames)) {
    if (pack !== 'default' && !packs.includes(pack)) packs.push(pack)
  }
  return packs
}

/**
 * 语音文件在某套声线下的实际路径（相对 `audio/` 目录）。
 * 默认声线或非语音类音效（摸牌、出牌、骰子等）原样返回。
 */
export function voiceSoundFile(name: string | null | undefined, pack: VoicePackId = 'default'): string | null {
  if (!name) return null
  if (pack === 'default' || !VOICE_SOUND_FILES.has(name)) return name
  return `voices/${pack}/${name}`
}

/** 某座位的语音文件路径（按单角色固定声线，不考虑同桌撞声）：牌名报牌与吃/碰/杠/胡/自摸统一走这里。 */
export function seatVoiceSound(name: string, seat: number, playerName?: string | null): string {
  return voiceSoundFile(name, voicePackForPlayer(seat, playerName)) ?? name
}

/** 某座位在实际四人名单下的语音文件路径：同桌撞声时按 voicePacksForTable 让位，桌上三家听感不重复。 */
export function tableVoiceSound(
  name: string,
  seat: number,
  playerNames: readonly (string | null | undefined)[] = [],
): string {
  return voiceSoundFile(name, voicePackForTable(seat, playerNames)) ?? name
}

/** 某套 AI 声线需要预加载的 39 条语音（相对 `audio/` 目录）。 */
export function voicePackAudioFiles(pack: AiVoicePackId): string[] {
  return [...VOICE_SOUND_FILES].map((name) => `voices/${pack}/${name}`)
}

/** 需要预加载的全部非默认声线语音文件（十二套 × 39 条 = 468 条）。 */
export const VOICE_PACK_AUDIO_FILES: readonly string[] = AI_VOICE_PACKS.flatMap(voicePackAudioFiles)
