// 「吉安推精」AI 的局内路线评估层（纯函数、无 IO、可序列化输入）。
//
// 一局牌不是只有「快 / 大 / 守」三档硬切：
// 同样是没听牌，手牌牌型、副露、精牌、博精倍数、桌面分差不同，适合走的路线也不同。
// 这里在逐张评分之上同时给几条路线打分，供手牌会话层做带惯性的路线选择；
// 路线只决定策略倾向，不直接改牌，也不读取任何暗手信息。
import type { Meld, TileType } from '../../core/contracts/types'
import type { PlayStyleTuning } from '../../shared/ai/playStyle'
import type { TableSituation } from './aiPlan'
import { traitsFromTuning } from './aiPlan'
import type { OpponentView } from './aiRead'
import type { SuitKey } from './aiOpponentProfile'
import { archetypeFromStyle, type AiArchetype } from './aiArchetype'

export type HandRouteId = 'fast' | 'special' | 'flush' | 'value' | 'bojing' | 'defend'

export const HAND_ROUTE_IDS: readonly HandRouteId[] = ['fast', 'special', 'flush', 'value', 'bojing', 'defend']

export const HAND_ROUTE_LABELS: Record<HandRouteId, string> = {
  fast: '抢听快攻',
  special: '特殊牌型',
  flush: '染手清一色',
  value: '做大牌',
  bojing: '博精',
  defend: '防守保本',
}

export interface HandRouteInput {
  hand: readonly TileType[]
  melds?: readonly Meld[]
  exposedMelds: number
  jokers: readonly TileType[]
  ready: boolean
  shanten: number
  wallCount?: number
  /** 读牌层给出的最大威胁（0~1）。 */
  threat?: number
  /** 门清特殊牌型潜力分（七对/十三烂/七星）。 */
  specialScore?: number
  /** 自己牌河的博精倍数（1 表示尚未博精）。 */
  boJingMultiplier?: number
  style?: PlayStyleTuning | null
  situation?: TableSituation | null
  opponents?: readonly OpponentView[]
  /** 对手手牌内记忆（可选）：用于避开与对手争同一门花色、防范已博精对手。 */
  memory?: RouteMemoryInput | null
  /** 是否叠加角色原型偏好；默认 true，策略关闭/评测对照时可传 false。 */
  useArchetype?: boolean
}

export interface RouteMemorySeat {
  focusSuit: SuitKey | null
  focusConfidence: number
  boJing: number
}

export interface RouteMemoryInput {
  seats: readonly RouteMemorySeat[]
}

const ARCHETYPE_ROUTE_BIAS: Record<AiArchetype, Partial<Record<HandRouteId, number>>> = {
  speed: { fast: 0.03, value: -0.01 },
  builder: { special: 0.02, flush: 0.01, value: 0.02, fast: -0.01 },
  defender: { defend: 0.03, fast: -0.01 },
  caller: { fast: 0.02, special: 0.02, flush: 0.01, defend: -0.01 },
  gambler: { bojing: 0.05, value: 0.01, fast: -0.01 },
  balanced: {},
}

export interface HandRouteEvaluation {
  scores: Record<HandRouteId, number>
  top: HandRouteId
  second: HandRouteId
  margin: number
  /** 手牌里最集中的花色与占比（染手路线用）。 */
  focusSuit: SuitKey | null
  focusShare: number
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1, value))
}

function suitOf(tile: string): SuitKey | null {
  const head = tile[0]
  return head === 'm' || head === 'p' || head === 's' ? head : null
}

function scoreMoodOf(situation: TableSituation | null | undefined): number {
  const others = situation?.opponentScores ?? []
  if (!others.length) return 0
  const avg = others.reduce((sum, value) => sum + value, 0) / others.length
  return Math.max(-1, Math.min(1, ((situation?.myScore ?? 0) - avg) / 260))
}

function dominantSuitOf(
  hand: readonly TileType[],
  melds: readonly Meld[],
  jokers: readonly TileType[],
): { suit: SuitKey | null; share: number } {
  const counts: Record<SuitKey, number> = { m: 0, p: 0, s: 0 }
  for (const tile of hand) {
    if (jokers.includes(tile)) continue
    const suit = suitOf(tile)
    if (suit) counts[suit] += 1
  }
  for (const meld of melds) {
    for (const tile of meld.tiles ?? [meld.tile]) {
      const suit = suitOf(tile)
      if (suit) counts[suit] += 1
    }
  }
  const total = counts.m + counts.p + counts.s
  if (total < 4) return { suit: null, share: 0 }
  let suit: SuitKey = 'm'
  if (counts.p > counts[suit]) suit = 'p'
  if (counts.s > counts[suit]) suit = 's'
  return { suit, share: counts[suit] / total }
}

function safeTileShare(hand: readonly TileType[], opponents: readonly OpponentView[] | undefined): number {
  if (!hand.length || !opponents?.length) return 0
  const seen = new Set<TileType>()
  for (const opponent of opponents) {
    for (const tile of opponent.discards ?? []) seen.add(tile)
  }
  if (!seen.size) return 0
  let safe = 0
  for (const tile of hand) if (seen.has(tile)) safe += 1
  return safe / hand.length
}

/**
 * 对当前手牌与桌面同时评估 6 条路线。返回值都是相对分（越高越值得走），
 * 不要求归一化；会话层负责惯性、路由阈值和转成策略倍率。
 */
export function evaluateHandRoutes(input: HandRouteInput): HandRouteEvaluation {
  const traits = traitsFromTuning(input.style)
  const wall = input.wallCount ?? 60
  const threat = clamp01(input.threat ?? 0)
  const shanten = input.ready ? 0 : Math.max(1, input.shanten)
  const specialScore = Math.max(0, input.specialScore ?? 0)
  const boJing = Math.max(1, input.boJingMultiplier ?? 1)
  const exposed = Math.max(0, input.exposedMelds)
  const jokersInHand = input.hand.filter((tile) => input.jokers.includes(tile)).length
  const mood = scoreMoodOf(input.situation)
  // 前盘分差只轻微影响选择，中后盘才让领先守/落后搏真正生效。
  const lateMood = wall <= 48 ? mood : mood * 0.4
  const lateFactor = wall <= 32 ? 1.15 : wall <= 48 ? 1 : 0.85
  const pressure = threat * lateFactor
  const specialPotential = clamp01(specialScore / 14)
  const dominant = dominantSuitOf(input.hand, input.melds ?? [], input.jokers)
  const flushPotential = dominant.suit && (dominant.share >= 0.56 || (exposed > 0 && dominant.share >= 0.62))
    ? clamp01((dominant.share - 0.5) / 0.32)
    : 0
  const safeShare = safeTileShare(input.hand, input.opponents)
  // 对手记忆用来修正路线：别人也在做同一门花色时不硬争（剩余张更少），
  // 场上已有对手博精时防守路线更值钱。
  const memorySeats = input.memory?.seats ?? []
  const contestedFocus = dominant.suit
    ? Math.max(0, ...memorySeats.map((seat) => (seat.focusSuit === dominant.suit ? Math.max(0, Math.min(1, seat.focusConfidence)) : 0)))
    : 0
  const enemyBojing = memorySeats.reduce((max, seat) => Math.max(max, Number.isFinite(seat.boJing) ? seat.boJing : 1), 1)
  const memoryDefendBonus = Math.min(0.12, Math.log2(Math.max(1, enemyBojing)) * 0.05)

  const fast = 0.50
    + (traits.fast - 0.5) * 0.45
    + (input.ready ? 0.30 : shanten === 1 ? 0.16 : shanten >= 3 ? -0.12 : 0.04)
    + (wall <= 24 && !input.ready ? -0.16 : wall > 48 ? 0.05 : 0)
    - pressure * 0.10
    - lateMood * 0.04

  const defend = -0.12
    + pressure * 0.95
    + (shanten >= 2 ? 0.34 : shanten === 1 ? 0.12 : -0.65)
    + (input.ready ? -0.55 : 0)
    + (wall <= 24 && !input.ready ? 0.30 : wall <= 32 && !input.ready ? 0.14 : 0)
    + (traits.cautious - 0.5) * 0.45
    - (traits.aggressive - 0.5) * 0.15
    + lateMood * 0.42
    + (safeShare - 0.30) * 0.18
    + memoryDefendBonus

  const special = -0.10
    + specialPotential * 0.78
    + (exposed === 0 ? 0.10 : -0.20)
    + (traits.greedy - 0.5) * 0.55
    - pressure * 0.22
    - lateMood * 0.18
    - (wall <= 24 && shanten >= 2 ? 0.12 : 0)
    - (shanten >= 3 ? 0.12 : 0)

  const flush = 0.0
    + flushPotential * 0.95
    + (exposed > 0 ? 0.05 : 0)
    + (traits.greedy - 0.5) * 0.35
    + (traits.aggressive - 0.5) * 0.10
    - pressure * 0.20
    - lateMood * 0.15
    - (shanten >= 3 ? 0.10 : 0)
    - contestedFocus * 0.18

  const value = -0.05
    + (traits.greedy - 0.5) * 0.95
    + (jokersInHand >= 2 ? 0.06 : 0)
    + (shanten <= 2 ? 0.10 : -0.10)
    + (exposed === 0 ? 0.04 : -0.10)
    - pressure * 0.22
    - lateMood * 0.28
    - (input.ready ? 0.08 : 0)

  const boJingPotential = Math.log2(boJing) * 0.10
  const bojing = -0.18
    + (jokersInHand > 0 ? 0.26 : 0)
    + Math.min(0.38, boJingPotential)
    + (traits.greedy - 0.5) * 0.45
    - pressure * 0.18
    - lateMood * 0.20
    - (input.ready ? 0.10 : 0)

  const archetype = input.useArchetype === false ? 'balanced' : archetypeFromStyle(input.style)
  const bias = ARCHETYPE_ROUTE_BIAS[archetype]
  const scores: Record<HandRouteId, number> = {
    fast: Number((fast + (bias.fast ?? 0)).toFixed(4)),
    special: Number((special + (bias.special ?? 0)).toFixed(4)),
    flush: Number((flush + (bias.flush ?? 0)).toFixed(4)),
    value: Number((value + (bias.value ?? 0)).toFixed(4)),
    bojing: Number((bojing + (bias.bojing ?? 0)).toFixed(4)),
    defend: Number((defend + (bias.defend ?? 0)).toFixed(4)),
  }
  const ranked = [...HAND_ROUTE_IDS].sort((a, b) => scores[b] - scores[a] || HAND_ROUTE_IDS.indexOf(a) - HAND_ROUTE_IDS.indexOf(b))
  const top = ranked[0] ?? 'fast'
  const second = ranked[1] ?? 'fast'
  return {
    scores,
    top,
    second,
    margin: Number((scores[top] - scores[second]).toFixed(4)),
    focusSuit: dominant.suit,
    focusShare: Number(dominant.share.toFixed(4)),
  }
}
