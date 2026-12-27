// 四个赛区的全部 87 个角色（87 张专属头像 public/avatars/<id>.webp）：
// - 吉安（jian）：本家默认「吉州薄酥」+ 12 位吉安各地特产对手（新档 13 个全部解锁可选）
// - 江西（jiangxi）：10 个地市代表特产（每季 + 吉安晋级种子组成 11 位 AI 对手）
// - 全国（china）：34 个省级行政区代表特产（角色名均带省级行政区地名；每季随机抽 10 位 + 江西种子）
// - 世界（world）：30 个国家/地区美食代表（每季随机抽 10 位 + 全国种子）
// 每个角色同时可以是玩家可选角色与 AI 对手；tier（1 最温和 → 4 最难缠）决定对手出场顺序与牌风。

export const REGION_IDS = ['jian', 'jiangxi', 'china', 'world'] as const
export type RegionId = (typeof REGION_IDS)[number]

export interface RegionMeta {
  id: RegionId
  /** 大厅/结算显示名 */
  name: string
  /** 一句话定位 */
  blurb: string
  /** 该赛区可上场对手数（不含本家）：市 12 位、其余 11 位 */
  rivalCount: number
  /** 角色收集时每区展示的地区名 */
  label: string
}

export const REGIONS: Record<RegionId, RegionMeta> = {
  jian: { id: 'jian', name: '吉安赛区', label: '吉安', blurb: '吉安 12 味特产，前 2 名晋级江西', rivalCount: 12 },
  jiangxi: { id: 'jiangxi', name: '江西赛区', label: '江西', blurb: '江西 10 地市 + 吉安种子，前 2 名晋级全国', rivalCount: 11 },
  china: { id: 'china', name: '全国赛区', label: '全国', blurb: '每季随机 10 省 + 江西种子，前 2 名晋级世界', rivalCount: 11 },
  world: { id: 'world', name: '世界赛区', label: '世界', blurb: '每季随机 10 国 + 全国种子，前 2 名卫冕世界', rivalCount: 11 },
}

export function isRegionId(value: unknown): value is RegionId {
  return typeof value === 'string' && (REGION_IDS as readonly string[]).includes(value)
}

/** 赛区等级：0 市 / 1 省 / 2 国 / 3 世界；越大越高。 */
export function regionRank(region: RegionId): number {
  return REGION_IDS.indexOf(region)
}

export interface TableCharacter {
  id: string
  name: string
  region: RegionId
  /** 对手档位：1 最温和 → 4 最难缠 */
  tier: 1 | 2 | 3 | 4
  /** 头像地址（按角色名画的食物卡通头像） */
  avatar: string
  /** 纯文字/图标兜底（头像加载失败、文案里也可能用到） */
  emoji: string
  tagline: string
}

const AVATAR_BASE = `${import.meta.env.BASE_URL}avatars/`
const characterAvatar = (id: string) => `${AVATAR_BASE}${id}.webp`

type CharacterSeed = [id: string, name: string, tier: 1 | 2 | 3 | 4, emoji: string, tagline: string]

function buildRegion(region: RegionId, seeds: readonly CharacterSeed[]): TableCharacter[] {
  return seeds.map(([id, name, tier, emoji, tagline]) => ({
    id,
    name,
    region,
    tier,
    avatar: characterAvatar(id),
    emoji,
    tagline,
  }))
}

const JIAN_SEEDS: readonly CharacterSeed[] = [
  ['jizhou', '吉州薄酥', 1, '🥮', '吉安老味道，坐庄气场最足'],
  ['qingyuan', '青原土鸡', 1, '🐓', '山头放养的鸡，嘴硬手更硬'],
  ['jishui', '吉水腐竹', 1, '🥢', '外冷内柔，牌风绵长'],
  ['yongfeng', '永丰霉鱼', 1, '🐟', '闻着怪吃着香，胡牌出其不意'],
  ['xiajiang', '峡江米粉', 2, '🍜', '顺滑一条线，出牌不拐弯'],
  ['xingan', '新干蜜桔', 2, '🍊', '又甜又圆，运气也圆'],
  ['anfu', '安福火腿', 2, '🍖', '咸香够劲，久坐不慌'],
  ['yongxin', '永新狗肉', 3, '🐕', '热辣直接，敢打敢冲'],
  ['jinggang', '井冈蜜柚', 3, '🍐', '清甜多汁，稳中带皮'],
  ['taihe', '泰和萝卜', 3, '🥕', '脆生生，清爽不含糊'],
  ['wanan', '万安鱼头', 4, '🐠', '一锅好汤，越到后头越有味'],
  ['suichuan', '遂川板鸭', 4, '🦆', '晒得够香，耐得住等'],
  ['hengjiang', '横江葡萄', 4, '🍇', '一串一串，好事成双'],
]

const JIANGXI_SEEDS: readonly CharacterSeed[] = [
  ['jx-nanchang', '南昌拌粉', 2, '🍜', '一拌就上劲，早餐摊的扛把子'],
  ['jx-jiujiang', '九江茶饼', 1, '🍪', '酥得掉渣，小算盘打得精细'],
  ['jx-jingdezhen', '景德镇冷粉', 1, '🥣', '窑火淬出的冷劲，慢慢磨你'],
  ['jx-pingxiang', '萍乡莲花血鸭', 3, '🥘', '鲜辣上头，一言不合就开杠'],
  ['jx-xinyu', '新余麻辣鸭三件', 2, '🦆', '麻辣三连，缠得你没脾气'],
  ['jx-yingtan', '鹰潭天师板栗', 1, '🌰', '山上道观的栗子，稳扎稳打'],
  ['jx-ganzhou', '赣南脐橙', 2, '🍊', '甜里带酸，套路藏在每一瓣'],
  ['jx-yichun', '宜春松花皮蛋', 3, '🥚', '外表低调，切开全是花活'],
  ['jx-fuzhou', '抚州南丰蜜桔', 4, '🍊', '一口一个甜头，越吃越上头'],
  ['jx-shangrao', '上饶弋阳年糕', 4, '🍡', '软糯黏人，拖到你没脾气'],
]

const CHINA_SEEDS: readonly CharacterSeed[] = [
  ['cn-beijing', '北京烤鸭', 2, '🦆', '片得讲究，做牌也要体面'],
  ['cn-tianjin', '天津麻花', 1, '🥨', '拧得一手好花，牌路也拐弯'],
  ['cn-hebei', '河北驴肉火烧', 1, '🫓', '外脆里实，落地就开胡'],
  ['cn-shanxi', '山西刀削面', 1, '🍜', '刀刀利落，出牌不拖泥带水'],
  ['cn-neimenggu', '内蒙古烤全羊', 3, '🐑', '草原大胃王，专往大了做'],
  ['cn-liaoning', '辽宁老边饺子', 1, '🥟', '皮薄馅足，藏得住心思'],
  ['cn-jilin', '吉林延边冷面', 1, '🍜', '冰凉酸甜，冷静得可怕'],
  ['cn-heilongjiang', '黑龙江锅包肉', 3, '🍖', '外酥里嫩，甜口也带劲'],
  ['cn-shanghai', '上海生煎包', 2, '🥟', '底脆汁多，小算盘打得响'],
  ['cn-jiangsu', '江苏大闸蟹', 2, '🦀', '横着走，精打细算一绝'],
  ['cn-zhejiang', '浙江西湖醋鱼', 2, '🐟', '酸香勾人，后手最致命'],
  ['cn-anhui', '安徽臭鳜鱼', 1, '🐟', '闻着上头，胡起来要命'],
  ['cn-fujian', '福建佛跳墙', 2, '🍲', '一坛好料，慢火煨出大牌'],
  ['cn-jiangxi', '江西瓦罐汤', 3, '🍲', '小火慢煨，越焖越有味道'],
  ['cn-shandong', '山东煎饼卷大葱', 2, '🌯', '实在！卷起袖子就是干'],
  ['cn-henan', '河南烩面', 1, '🍜', '宽厚一碗，扛得住持久战'],
  ['cn-hubei', '湖北热干面', 3, '🍜', '拌得浓稠，抓起牌来不放手'],
  ['cn-hunan', '湖南臭豆腐', 3, '🍢', '闻着冲，打起牌来更冲'],
  ['cn-guangdong', '广东虾饺', 3, '🥟', '一盅两件，叹着茶把钱赢'],
  ['cn-guangxi', '广西螺蛳粉', 4, '🍜', '酸笋一开，全场让三分'],
  ['cn-hainan', '海南文昌鸡', 4, '🐔', '皮黄肉嫩，看着温顺下手准'],
  ['cn-chongqing', '重庆火锅', 4, '🍲', '红汤翻滚，越煮越猛'],
  ['cn-sichuan', '四川麻婆豆腐', 4, '🌶️', '麻辣鲜烫，一把牌全是爆点'],
  ['cn-guizhou', '贵州酸汤鱼', 3, '🐟', '酸辣开胃，越打越精神'],
  ['cn-yunnan', '云南过桥米线', 2, '🍜', '一碗过桥，套路一层又一层'],
  ['cn-xizang', '西藏酥油茶', 2, '🍵', '浓郁暖身，高原上的耐力王'],
  ['cn-shaanxi', '陕西肉夹馍', 3, '🥙', '馍脆肉烂，出手快准狠'],
  ['cn-gansu', '甘肃兰州牛肉面', 2, '🍜', '一清二白三红四绿，讲究人'],
  ['cn-qinghai', '青海酿皮', 1, '🥗', '凉凉爽爽，专治各种上头'],
  ['cn-ningxia', '宁夏手抓羊肉', 3, '🍖', '大口吃肉，大牌照抓不误'],
  ['cn-xinjiang', '新疆大盘鸡', 4, '🍗', '分量十足，一上桌就压场'],
  ['cn-hongkong', '香港鸡蛋仔', 4, '🧇', '外脆内软，格子都算得清清楚楚'],
  ['cn-macau', '澳门葡式蛋挞', 4, '🥧', '层层起酥，焦糖心思最难猜'],
  ['cn-taiwan', '台湾凤梨酥', 4, '🍍', '酥皮包酸甜，越品越有心机'],
]

const WORLD_SEEDS: readonly CharacterSeed[] = [
  ['w-japan', '日本寿司', 2, '🍣', '一口一握，精细到每一张牌'],
  ['w-korea', '韩国泡菜', 3, '🥬', '酸辣发酵，越到后面越带劲'],
  ['w-thailand', '泰国冬阴功', 2, '🍲', '酸辣带劲，出手又猛又急'],
  ['w-vietnam', '越南河粉', 1, '🍜', '清汤慢熬，看着清淡后劲足'],
  ['w-india', '印度飞饼', 1, '🫓', '甩得花里胡哨，路线猜不透'],
  ['w-turkey', '土耳其烤肉', 1, '🥙', '层层叠叠，转着圈地赚'],
  ['w-singapore', '新加坡辣椒蟹', 3, '🦀', '甜辣浓稠，霸道不讲理'],
  ['w-malaysia', '马来西亚椰浆饭', 1, '🍚', '椰香四溢，稳稳收米'],
  ['w-indonesia', '印尼炒饭', 3, '🍛', '大火爆炒，粒粒都不浪费'],
  ['w-italy', '意大利披萨', 2, '🍕', '摊得圆，什么都想往上放'],
  ['w-france', '法国可颂', 2, '🥐', '层层起酥，优雅地做大牌'],
  ['w-germany', '德国香肠', 2, '🌭', '实在管饱，硬桥硬马'],
  ['w-spain', '西班牙海鲜饭', 2, '🥘', '满锅鲜货，场面越大越嗨'],
  ['w-uk', '英国炸鱼薯条', 1, '🍟', '简单直接，稳中带莽'],
  ['w-greece', '希腊酸奶', 2, '🥣', '浓稠微酸，磨人的耐心'],
  ['w-russia', '俄罗斯红菜汤', 1, '🍲', '热乎一碗，冬天里的硬核'],
  ['w-switzerland', '瑞士奶酪火锅', 3, '🧀', '拉丝拉得长，缠到最后'],
  ['w-usa', '美国汉堡', 2, '🍔', '厚实多料，简单直接的快乐'],
  ['w-canada', '加拿大肉汁薯条', 3, '🍟', '扎实管饱，枫叶国的分量'],
  ['w-mexico', '墨西哥塔可', 3, '🌮', '卷什么都行，辛辣又热情'],
  ['w-brazil', '巴西烤肉', 4, '🍖', '大串大串地来，豪爽不藏着'],
  ['w-argentina', '阿根廷馅饼', 4, '🥟', '皮酥馅足，南美小钢炮'],
  ['w-peru', '秘鲁腌鱼生', 4, '🐟', '酸爽清口，出手又快又脆'],
  ['w-cuba', '古巴三明治', 4, '🥪', '厚切叠满，三明治界的硬汉'],
  ['w-australia', '澳大利亚肉派', 1, '🥧', '外皮扎实，肉馅实打实'],
  ['w-newzealand', '新西兰奇异果', 3, '🥝', '酸甜清新，一颗接一颗'],
  ['w-egypt', '埃及库沙利', 4, '🍚', '米面豆子一锅烩，稳扎稳打'],
  ['w-morocco', '摩洛哥塔吉锅', 4, '🍲', '慢炖细煨，慢慢收你'],
  ['w-southafrica', '南非烤肉', 4, '🍖', '炭火一旺，直接开冲'],
  ['w-ethiopia', '埃塞俄比亚英吉拉', 1, '🫓', '酸薄大饼，卷起手来一套又一套'],
]

export const JIAN_CHARACTERS: readonly TableCharacter[] = buildRegion('jian', JIAN_SEEDS)
export const JIANGXI_CHARACTERS: readonly TableCharacter[] = buildRegion('jiangxi', JIANGXI_SEEDS)
export const CHINA_CHARACTERS: readonly TableCharacter[] = buildRegion('china', CHINA_SEEDS)
export const WORLD_CHARACTERS: readonly TableCharacter[] = buildRegion('world', WORLD_SEEDS)

export const CHARACTERS_BY_REGION: Record<RegionId, readonly TableCharacter[]> = {
  jian: JIAN_CHARACTERS,
  jiangxi: JIANGXI_CHARACTERS,
  china: CHINA_CHARACTERS,
  world: WORLD_CHARACTERS,
}

export const TABLE_CHARACTERS: readonly TableCharacter[] = [
  ...JIAN_CHARACTERS,
  ...JIANGXI_CHARACTERS,
  ...CHINA_CHARACTERS,
  ...WORLD_CHARACTERS,
]

/** 本家（默认角色 / 未登录兜底）的固定昵称。 */
export const DEFAULT_CHARACTER = TABLE_CHARACTERS[0]

/** 电脑牌友候选池：除本家默认角色外的 12 个吉安特产角色名（市级固定对手池）。 */
export const RIVAL_CHARACTER_NAMES: readonly string[] = JIAN_CHARACTERS.slice(1).map((character) => character.name)

/** 新档默认可选的吉安 13 个角色 id。 */
export const INITIAL_UNLOCKED_CHARACTER_IDS: readonly string[] = JIAN_CHARACTERS.map((character) => character.id)

export const ALL_CHARACTER_IDS: readonly string[] = TABLE_CHARACTERS.map((character) => character.id)
export const ALL_CHARACTER_NAMES: readonly string[] = TABLE_CHARACTERS.map((character) => character.name)

const byId = new Map(TABLE_CHARACTERS.map((character) => [character.id, character]))
const byName = new Map(TABLE_CHARACTERS.map((character) => [character.name, character]))

/** 全国赛区补地名前的旧角色名 → 现用名（旧存档、回放与排行榜兼容）。 */
export const LEGACY_CHARACTER_NAMES: Readonly<Record<string, string>> = {
  驴肉火烧: '河北驴肉火烧',
  刀削面: '山西刀削面',
  烤全羊: '内蒙古烤全羊',
  老边饺子: '辽宁老边饺子',
  延边冷面: '吉林延边冷面',
  锅包肉: '黑龙江锅包肉',
  生煎包: '上海生煎包',
  大闸蟹: '江苏大闸蟹',
  西湖醋鱼: '浙江西湖醋鱼',
  臭鳜鱼: '安徽臭鳜鱼',
  佛跳墙: '福建佛跳墙',
  瓦罐汤: '江西瓦罐汤',
  煎饼卷大葱: '山东煎饼卷大葱',
  烩面: '河南烩面',
  热干面: '湖北热干面',
  臭豆腐: '湖南臭豆腐',
  虾饺: '广东虾饺',
  螺蛳粉: '广西螺蛳粉',
  文昌鸡: '海南文昌鸡',
  麻婆豆腐: '四川麻婆豆腐',
  酸汤鱼: '贵州酸汤鱼',
  过桥米线: '云南过桥米线',
  酥油茶: '西藏酥油茶',
  肉夹馍: '陕西肉夹馍',
  兰州牛肉面: '甘肃兰州牛肉面',
  酿皮: '青海酿皮',
  手抓羊肉: '宁夏手抓羊肉',
  大盘鸡: '新疆大盘鸡',
  港式鸡蛋仔: '香港鸡蛋仔',
  葡式蛋挞: '澳门葡式蛋挞',
  台式凤梨酥: '台湾凤梨酥',
}

/** 把角色名规范成当前用名：去除首尾空白并把全国赛区旧名映射到带地名的新名。 */
export function canonicalCharacterName(name: string): string {
  const trimmed = name.trim()
  return LEGACY_CHARACTER_NAMES[trimmed] ?? trimmed
}

export function characterById(id: string | undefined | null): TableCharacter | undefined {
  if (!id) return undefined
  return byId.get(id)
}

export function characterByName(name: string | undefined | null): TableCharacter | undefined {
  if (!name) return undefined
  return byName.get(canonicalCharacterName(name))
}

/** 按角色名取头像；不认识的名字返回 undefined（调用方自行回退默认头像）。 */
export function characterAvatarByName(name: string | undefined | null): string | undefined {
  return characterByName(name)?.avatar
}

/** 按角色 id 取头像；未知 id 返回 undefined。 */
export function characterAvatarById(id: string | undefined | null): string | undefined {
  return characterById(id)?.avatar
}

/** 某赛区的角色列表，按档位从温和到凶悍排序（同档保持定义顺序）。 */
export function charactersByRegion(region: RegionId): TableCharacter[] {
  return [...CHARACTERS_BY_REGION[region]].sort((a, b) => a.tier - b.tier)
}

/** 该赛区的对手角色（市级排除本家默认角色「吉州薄酥」）。 */
export function rivalCharactersForRegion(region: RegionId): TableCharacter[] {
  const list = charactersByRegion(region)
  return region === 'jian' ? list.filter((character) => character.id !== DEFAULT_CHARACTER.id) : list
}
