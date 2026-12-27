import type {
  GamePlayer,
  MatchType,
  ScoreFlowEvent,
  TableActionEvent,
  TileType,
  WinPresentation,
} from './types'

export interface RefLike<T> {
  value: T
}

export interface LastDiscard {
  tile: TileType
  from: number
  id: number
}

/** 公告中的一行：可带文字标签与麻将牌面（如「正精」+ 九筒牌）。 */
export interface AnnouncementRow {
  label?: string
  tile?: TileType
}

export interface Announcement {
  text: string
  tone: string
  id: number
  /** 可选：结构化行；有值时界面按行渲染真牌面，不再显示 text。 */
  rows?: AnnouncementRow[]
}

/** 吃（chi）候选项：一组可吃的具体面子（含被弃的牌）。 */
export interface ChiOption {
  tiles: TileType[]
  kind: 'sequence' | 'wind' | 'dragon'
}

/** UI prompt shared by local and remote player-action controllers. */
export interface ActionPrompt {
  type: string
  tile: TileType
  from: number
  canGang?: boolean
  canPeng?: boolean
  canHu?: boolean
  remainingClaims?: Array<{ playerIndex: number; canGang: boolean }>
  /** 吉安麻将「吃」候选项（弃牌的下家可吃）。 */
  chiOptions?: ChiOption[]
}

export type GamePhase =
  | 'lobby' | 'dealing' | 'opening' | 'playing'
  | 'drawing' | 'thinking' | 'checking' | 'discard' | 'prompt' | 'kong'
  | 'win-effect' | 'revealing' | 'settled' | 'finished'

export type OpeningStage = 'start' | 'dice' | 'flip' | 'deal'

export interface DealAnimation {
  playerIndex: number
  count: number
  serial: number
}

export interface RoundScoreDetail {
  label: string
  multiplier?: number
  points?: number
}

export interface RoundScoreChange {
  playerIndex: number
  name: string
  avatar: string
  fallbackAvatar?: string
  score: number
  delta: number
  rank?: number
}

/** 吉安推精：某家精牌持有与应付明细（“分”为精分，1 精分 = 1 个底分）。 */
export interface RoundJingBreakdown {
  mainCount: number
  viceCount: number
  /** 精分 = 正精 ×2 + 副精 ×1。 */
  jingScore: number
  /** 每家应付精分（含冲关与霸王 ×2，不含杠精）；无精无杠为 0。 */
  perPayer: number
  chongGuan: boolean
  soleHolder: boolean
  gangJingPerPayer: number
  gangJingLabels: string[]
}

/** 单家本局输赢拆分：牌（胡牌及德国加计）与精分各自净额，与 RoundScoreChange.delta 同单位。 */
export interface RoundScoreBreakdown {
  playerIndex: number
  cardDelta: number
  jingDelta: number
  jing: RoundJingBreakdown
}

export interface RoundResult {
  /** 结算表现去重与早到 continue 绑定键；旧服务端可省略。 */
  presentationKey?: string
  draw?: boolean
  winnerIndex?: number
  winner?: string
  roundLabel?: string
  honba?: number
  horses?: TileType[]
  hits?: number
  multiplier?: number
  totalMultiplier?: number
  horsePoints?: number
  /** 红中加成分（经典广麻：每张已亮红中 × 底分）。 */
  redPoints?: number
  points?: number
  totalWon?: number
  details?: RoundScoreDetail[]
  scoreChanges?: RoundScoreChange[]
  /** 吉安推精：各家「牌 / 精」拆分，供结算面板逐家注明精出多少、牌出多少。 */
  scoreBreakdown?: RoundScoreBreakdown[]
  /** 吉安推精：胡牌项被封顶（另一家/每家最多出 300 元，被打爆）的输家座位；结算面板给这些角色标「爆」。 */
  winCappedPlayerIndexes?: number[]
  tenpai?: number[]
  dealerTenpai?: boolean
  fourRed?: boolean
  kongBloom?: boolean
  robbedKong?: boolean
  robbedKongPlayerIndex?: number
  winTile?: TileType
  /** 吉安麻将胡牌类型（自摸/点炮/抢杠/天胡/地胡），供结算标题展示。 */
  winType?: 'self-draw' | 'discard' | 'robbed-kong' | 'tianhu' | 'dihu'
  /** 点炮胡的弃牌来源座位（相对本家索引）；自摸/抢杠/流局不设置。 */
  sourceFrom?: number
}

export interface WinEffect {
  winnerIndex: number
  tile: TileType
  robbedKong: boolean
  robbedKongPlayerIndex: number
  robbedKongMeldIndex: number
  duration: number
  reducedMotion: boolean
  id: number
}

export interface WaitTileInfo {
  tile: TileType
  remaining: number
}

export interface WaitInfo {
  discard: TileType | null
  tiles: WaitTileInfo[]
  any: boolean
  remaining: number
}

export interface GameCapabilities {
  chi?: { choose(optionIndex: number): void }
  jiananTable?: {
    flipTile: TileType | null
    jokerTiles: TileType[]
    wildcardTiles: TileType[]
    wallBreakIndex: number
    flipStack: number | null
  }
}

export interface GamePort {
  phase: RefLike<GamePhase>
  players: GamePlayer[]
  wall: RefLike<TileType[]>
  wallHeadDrawn: RefLike<number>
  wallCount: RefLike<number>
  currentPlayer: RefLike<number>
  selectedIndex: RefLike<number>
  turnSeconds: RefLike<number>
  lastDiscard: RefLike<LastDiscard | null>
  actionPrompt: RefLike<ActionPrompt | null>
  announcement: RefLike<Announcement | null>
  tableActionEvent: RefLike<TableActionEvent | null>
  scoreFlowEvent: RefLike<ScoreFlowEvent | null>
  result: RefLike<RoundResult | null>
  winEffect: RefLike<WinEffect | null>
  winPresentation: RefLike<WinPresentation | null>
  revealHands: RefLike<boolean>
  winningPlayerIndex: RefLike<number>
  round: RefLike<number>
  dealer: RefLike<number>
  user: RefLike<GamePlayer | undefined>
  isUserTurn: RefLike<boolean>
  userCanHu: RefLike<boolean>
  matchType: RefLike<MatchType>
  matchName: RefLike<string>
  matchFinished: RefLike<boolean>
  honba: RefLike<number>
  roundLabel: RefLike<string>
  standings: RefLike<Array<GamePlayer & { playerIndex: number; rank: number }>>
  dealAnimation: RefLike<DealAnimation>
  openingStage: RefLike<OpeningStage | null>
  diceValues: RefLike<number[]>
  /** 当前开局骰子的投掷者。 */
  diceThrowerIndex: RefLike<number>
  userCurrentWaits: RefLike<WaitInfo | null>
  userTingOptions: RefLike<WaitInfo[]>
  userDiscardWaits: RefLike<WaitInfo | null>
  userKongs: RefLike<TileType[]>
  capabilities: RefLike<GameCapabilities>

  startGame(mode?: MatchType, options?: GameStartOptions): unknown
  selectTile(index: number): void
  clearUserSelection(): void
  userDiscard(index?: number): void
  userPass(): void
  userPeng(): void
  userGangFromDiscard(): void
  userGang(tile?: TileType): void
  userHu(): void
  /** 吉安麻将：从吃候选中选择第 chiIndex 组吃面子。 */
  nextRound(options?: GameStartOptions): void
  returnToLobby(): void
  tileName(tile: TileType): string
}

export interface GameStartOptions {
  /** 牌桌 3D 场景就绪前暂停开局时间线。 */
  waitForTableReady?: () => Promise<void>
  /** 开局动画结束后、第一手开始前暂停（单机联调/夹具用）。 */
  waitForOpeningReady?: () => Promise<void>
  /**
   * **固定牌墙**（单机）。给了就用它开局，不再随机洗牌。
   *
   * 两个用途，都不是"调试后门"：
   * 1. 赛后复现的重跑（分析区 P1 §6）：重跑必须喂**记录里的那一副**环状牌墙，
   *    否则每次重跑都是另一副牌，结束分数自然对不上；
   * 2. 硬护栏用例（"同一副牌在分析开/关两种设置下结果逐项相同"）需要两次开局用同一副牌。
   */
  initialWall?: TileType[]
  /** **固定开局骰子**（两粒）：定时器压缩 / 重跑复现用；不给则随机。 */
  openingDice?: [number, number]
  /** P2P 承诺洗牌产生的翻精第二次骰点。 */
  openingSecondDice?: [number, number]
  /**
   * **当局庄家**（分析区 P1 §6 的确定性子局重跑）：不给则沿用引擎当前状态（新的一场是 0）。
   *
   * 为什么重跑必须能给：庄家决定**发牌起点**与结算的庄闲关系。第 2 局以后沿用 0 会让手牌
   * 从一开始就是另一副牌（实测：记录里 13 张的那一家，重跑发到 14 张）。
   */
  dealer?: number
  /**
   * **当局开局分数**（四家，分析区 P1 §6）：不给则从 `resetLocalPlayers` 的缺省分起步。
   * 缺了它，第 2 局以后的结束分数永远与记录对不上 —— 而那不是"复现失败"，是"起点不同"。
   */
  scores?: readonly number[]
  /** 断点续玩（单机翻精引擎）：从第几局接着打；不给=新的一场第 1 局。 */
  round?: number
  /** 断点续玩（单机翻精引擎）：当前本庄数；不给=0。 */
  honba?: number
  /** 金额模式（单机翻精引擎）：指定三家 AI 名字（续玩沿用在座 AI）；不给=沿用上一手或随机抽。 */
  rivalNames?: readonly string[]
}

type FunctionKeys<T> = {
  [K in keyof T]-?: T[K] extends (...args: any[]) => any ? K : never
}[keyof T]

type GamePortActionKey = FunctionKeys<GamePort>
type GamePortStateKey = Exclude<keyof GamePort, GamePortActionKey>

export const GAME_PORT_STATE_KEYS = [
  'phase', 'players', 'wall', 'wallHeadDrawn', 'wallCount', 'currentPlayer', 'selectedIndex',
  'turnSeconds', 'lastDiscard', 'actionPrompt', 'announcement', 'tableActionEvent',
  'scoreFlowEvent', 'result', 'winEffect', 'winPresentation', 'revealHands',
  'winningPlayerIndex', 'round', 'dealer', 'user', 'isUserTurn', 'userCanHu', 'matchType',
  'matchName', 'matchFinished', 'honba', 'roundLabel', 'standings', 'dealAnimation',
  'openingStage', 'diceValues', 'diceThrowerIndex', 'userCurrentWaits', 'userTingOptions', 'userDiscardWaits',
  'userKongs', 'capabilities',
] as const satisfies ReadonlyArray<GamePortStateKey>

export const GAME_PORT_ACTION_KEYS = [
  'startGame', 'selectTile', 'clearUserSelection', 'userDiscard', 'userPass', 'userPeng',
  'userGangFromDiscard', 'userGang', 'userHu',
  'nextRound', 'returnToLobby', 'tileName',
] as const satisfies ReadonlyArray<GamePortActionKey>

type MissingStateKeys = Exclude<GamePortStateKey, typeof GAME_PORT_STATE_KEYS[number]>
type MissingActionKeys = Exclude<GamePortActionKey, typeof GAME_PORT_ACTION_KEYS[number]>

// 新增契约字段却忘记补测试清单时，这两个断言会让类型检查失败。
const allStateKeysCovered: MissingStateKeys extends never ? true : never = true
const allActionKeysCovered: MissingActionKeys extends never ? true : never = true
void allStateKeysCovered
void allActionKeysCovered

/**
 * 编译期契约检查，同时保留实现自身的精确返回类型和扩展能力。
 */
export function defineGamePort<T>(port: T & GamePort): T & GamePort {
  return port
}
