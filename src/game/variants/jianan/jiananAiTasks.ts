// 吉安推精 AI 决策的「可序列化任务」定义。
// 同一份定义同时给主线程 fallback 与 Web Worker 用：Worker 里只有纯函数，不能传递
// RuleSet 实例、函数钩子等不可克隆对象，所以只传 rulesetId，由执行端还原规则集。
import type { Meld, TileType } from '../../core/contracts/types'
import type { RuleSet } from '../../core/rules/ruleset'
import type { ChiMeld } from './jiananRules'
import {
  decideClaim,
  decideTurn,
  type JiananClaimAction,
  type JiananClaimView,
  type JiananTurnDecision,
} from './jiananAi'
import { JIANAN_RULESET } from './jiananRules'
import type { OpponentView } from './aiRead'
import type { TableSituation } from './aiPlan'
import type { HandAiState } from './aiHandSession'
import type { AiStrategyParams } from './aiStrategyConfig'
import type { PlayStyleTuning } from '../../shared/ai/playStyle'

export interface JiananAiTurnTaskView {
  hand: TileType[]
  melds: Meld[]
  exposedMelds: number
  kongBloom: boolean
  jokers: TileType[]
  visibleTiles?: TileType[]
  publicTiles?: TileType[]
  upperLastDiscard?: TileType
  earlyRound?: boolean
  wallCount?: number
  jokerSubstitutes?: TileType[]
  /** 自己本局的牌河（推精博精判定用，普通数组可克隆）。 */
  selfDiscards?: TileType[]
  /** 推精带精自摸放行（回合层预计算，纯布尔可克隆）。 */
  jokerSelfDrawCap?: boolean
  /** 其余三家公开信息（牌河 + 副露），防守读牌用。 */
  opponents?: OpponentView[]
  /** 刚吃/碰完未摸牌：不能宣告自摸胡。 */
  skipDraw?: boolean
  /** 规则集 id（'jianan-legacy'）；Worker 端按 id 还原 RuleSet。 */
  rulesetId?: string
  /** 可选：打法风格调参（本机回放统计出的习惯卡换算，纯数据可克隆）。 */
  style?: PlayStyleTuning | null
  /** 可选：桌面金钱形势（本家与其余三家的余额/积分）。 */
  situation?: TableSituation | null
  /** 是否附带「为什么这么打」（停顿节奏/气泡用）；默认不附带。 */
  emitThought?: boolean
  /** 基础停顿（毫秒），用于把思考难度换算成停顿时长。 */
  baseDelay?: number
  /** 小型价值网络权重（>0 启用）。 */
  valueNet?: number | null
  /** 每手牌 AI 会话状态（纯 JSON 数据，可克隆）。 */
  aiState?: HandAiState | null
  /** 策略参数（探索/惯性/记忆权重/气泡节奏/原型开关，纯数据可克隆）。 */
  strategy?: Partial<AiStrategyParams> | null
}

export interface JiananAiClaimTaskView {
  hand: TileType[]
  exposedMelds: number
  melds?: Meld[]
  tile: TileType
  from: number
  canGang: boolean
  canPeng: boolean
  chiOptions: ChiMeld[]
  jokers: TileType[]
  visibleTiles?: TileType[]
  publicTiles?: TileType[]
  upperLastDiscard?: TileType
  earlyRound?: boolean
  wallCount?: number
  jokerSubstitutes?: TileType[]
  selfDiscards?: TileType[]
  opponents?: OpponentView[]
  /** 规则集 id（'jianan-legacy'）；Worker 端按 id 还原 RuleSet。 */
  rulesetId?: string
  /** 可选：打法风格调参（本机回放统计出的习惯卡换算，纯数据可克隆）。 */
  style?: PlayStyleTuning | null
  /** 可选：桌面金钱形势（本家与其余三家的余额/积分）。 */
  situation?: TableSituation | null
  /** 是否附带「为什么这么动」（停顿节奏/气泡用）；默认不附带。 */
  emitThought?: boolean
  /** 基础停顿（毫秒），用于把思考难度换算成停顿时长。 */
  baseDelay?: number
  /** 每手牌 AI 会话状态（纯 JSON 数据，可克隆）。 */
  aiState?: HandAiState | null
  /** 策略参数（探索/惯性/记忆权重/气泡节奏/原型开关，纯数据可克隆）。 */
  strategy?: Partial<AiStrategyParams> | null
}

export type JiananAiWorkerRequest =
  | { id: number; kind: 'turn'; view: JiananAiTurnTaskView }
  | { id: number; kind: 'claim'; view: JiananAiClaimTaskView }

export interface JiananAiWorkerResponse {
  id: number
  result?: JiananTurnDecision | JiananClaimAction
  error?: string
}

function rulesetById(_id: string | undefined): RuleSet {
  return JIANAN_RULESET
}

/** 主线程同步兜底：与 Worker 内执行的是同一组纯函数。 */
export function runJiananAiTurnLocally(view: JiananAiTurnTaskView, rulesetOverride?: RuleSet): JiananTurnDecision {
  const { rulesetId, ...rest } = view
  return decideTurn({
    ...rest,
    ruleset: rulesetOverride ?? rulesetById(rulesetId),
  })
}

export function runJiananAiClaimLocally(view: JiananAiClaimTaskView): JiananClaimAction {
  const { rulesetId, ...rest } = view
  return decideClaim({ ...rest, ruleset: rulesetById(rulesetId) } as JiananClaimView)
}
