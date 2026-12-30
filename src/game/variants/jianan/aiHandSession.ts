// 每手牌一个 AI 会话状态：连续意图 + 路线惯性 + 对手读牌记忆。
//
// 与旧版「每回合从零选 quick/big/guard」的区别：
// 1. 同一局内状态跨回合保留（由控制器持有，经 Worker 传入/返回）；
// 2. 意图不是三档硬切，而是 speed/value/defense/openness/patience 连续权重；
// 3. 路线切换有惯性/承诺，只有证据足够大或突发危险/听牌才变；
// 4. 对手读牌用 EMA 记住本局已看到的牌河/副露信号，而不是每一回合重新看一遍。
// 全部只依赖公开信息，状态可 JSON 序列化，无 IO、无隐藏手牌。
import type { Meld, TileType } from '../../core/contracts/types'
import type { PlayStyleTuning } from '../../shared/ai/playStyle'
import type { AiPlan, TableSituation } from './aiPlan'
import { traitsFromTuning } from './aiPlan'
import type { OpponentView } from './aiRead'
import { boJingMultiplierFromRiver, opponentThreat } from './aiRead'
import { buildOpponentProfile, type SuitKey } from './aiOpponentProfile'
import {
  evaluateHandRoutes,
  type HandRouteEvaluation,
  type HandRouteId,
} from './aiRoutePlan'

export interface HandIntent {
  /** 牌效/听牌速度权重，1 为中性。 */
  speed: number
  /** 牌值/番型/收益权重。 */
  value: number
  /** 放炮危险/安全权重。 */
  defense: number
  /** 开副露/进攻意愿。 */
  openness: number
  /** 愿意为高番多绕几手的耐心。 */
  patience: number
}

export interface OpponentMemoryNote {
  /** 已看到该对手的牌河张数（用于识别换局/回退）。 */
  discardsSeen: number
  meldsSeen: number
  threat: number
  tenpaiTell: number
  focusSuit: SuitKey | null
  focusConfidence: number
  boJing: number
}

export interface OpponentMemoryState {
  seats: OpponentMemoryNote[]
}

export interface HandAiState {
  version: 1
  /** 本局已经过的决策次数（弃牌/吃碰共用）。 */
  turns: number
  route: HandRouteId
  /** 对当前路线的承诺度（0~1）。 */
  routeConfidence: number
  /** 最近一次首选路线相对当前路线的分差；正=当前路线就是首选，负=保留惯性未切。 */
  routeMargin: number
  intent: HandIntent
  /** 染手路线锁定的花色；其他路线为 null。 */
  focusSuit: SuitKey | null
  memory: OpponentMemoryState
}

export interface HandAdvanceInput {
  hand: readonly TileType[]
  melds?: readonly Meld[]
  exposedMelds: number
  jokers: readonly TileType[]
  selfDiscards?: readonly TileType[]
  opponents?: readonly OpponentView[]
  wallCount?: number
  ready: boolean
  shanten: number
  specialScore?: number
  style?: PlayStyleTuning | null
  situation?: TableSituation | null
}

export interface HandAdvanceResult {
  state: HandAiState
  plan: AiPlan
  routes: HandRouteEvaluation
  threat: number
}

const NEUTRAL_INTENT: HandIntent = {
  speed: 1,
  value: 1,
  defense: 1,
  openness: 1,
  patience: 1,
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return (min + max) / 2
  return Math.max(min, Math.min(max, value))
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

function clampIntent(intent: HandIntent): HandIntent {
  return {
    speed: round3(clamp(intent.speed, 0.55, 1.5)),
    value: round3(clamp(intent.value, 0.55, 1.5)),
    defense: round3(clamp(intent.defense, 0.55, 1.5)),
    openness: round3(clamp(intent.openness, 0.55, 1.5)),
    patience: round3(clamp(intent.patience, 0.55, 1.5)),
  }
}

function emptyOpponentMemory(): OpponentMemoryState {
  return { seats: [] }
}

function blankNote(): OpponentMemoryNote {
  return {
    discardsSeen: 0,
    meldsSeen: 0,
    threat: 0,
    tenpaiTell: 0,
    focusSuit: null,
    focusConfidence: 0,
    boJing: 1,
  }
}

function noteThreat(note: OpponentMemoryNote): number {
  return clamp01(note.threat + note.tenpaiTell + (note.boJing > 1 ? 0.04 : 0))
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1, value))
}

/**
 * 把这一回合看到的公开信息并入对手记忆（对同一对手做 EMA 平滑）。
 * 返回的 threat 是三家记忆中的最大威胁（0~1），供路线层和计划层使用。
 */
export function updateOpponentMemory(
  previous: OpponentMemoryState | null | undefined,
  opponents: readonly OpponentView[] | undefined,
  jokers: readonly TileType[],
  wallCount: number,
): { state: OpponentMemoryState; threat: number } {
  const oldSeats = previous?.seats ?? []
  const seats: OpponentMemoryNote[] = []
  let worst = 0
  for (let seat = 0; seat < 3; seat += 1) {
    const opponent = opponents?.[seat]
    const prior = oldSeats[seat]
    if (!opponent) {
      const kept = prior ? { ...prior } : blankNote()
      seats.push(kept)
      worst = Math.max(worst, noteThreat(kept))
      continue
    }
    const profile = buildOpponentProfile(opponent.discards ?? [], opponent.melds ?? [])
    const baseThreat = opponentThreat(opponent, wallCount)
    const boJing = boJingMultiplierFromRiver(opponent.discards ?? [], jokers)
    // 牌河被吃碰杠拿走时张数会变少，不能当作换局；换局由控制器按 roundId 重置整份状态。
    const reset = !prior
    let note: OpponentMemoryNote
    if (reset) {
      note = {
        discardsSeen: opponent.discards.length,
        meldsSeen: opponent.melds.length,
        threat: baseThreat,
        tenpaiTell: profile.tenpaiTell,
        focusSuit: profile.focusSuit,
        focusConfidence: profile.focusConfidence,
        boJing,
      }
    } else {
      const nextTenpaiTell = prior.tenpaiTell * 0.55 + profile.tenpaiTell * 0.45
      let focusSuit = prior.focusSuit
      let focusConfidence = Math.max(0, prior.focusConfidence * 0.80)
      if (profile.focusSuit) {
        if (prior.focusSuit === profile.focusSuit) {
          focusConfidence = Math.max(0, Math.min(1, prior.focusConfidence * 0.6 + profile.focusConfidence * 0.45))
        } else {
          // 新出现的强信号（例如刚副露转花色）优先；弱信号不急着覆盖旧判断。
          if (profile.focusConfidence >= 0.5 || prior.focusConfidence < 0.25) {
            focusSuit = profile.focusSuit
            focusConfidence = profile.focusConfidence
          }
        }
      } else if (focusConfidence < 0.15) {
        focusSuit = null
      }
      // 记忆只让威胁衰减得比瞬时值慢，不凭空制造超过 1 的威胁。
      note = {
        discardsSeen: opponent.discards.length,
        meldsSeen: opponent.melds.length,
        threat: Math.max(baseThreat, prior.threat * 0.88),
        tenpaiTell: nextTenpaiTell,
        focusSuit,
        focusConfidence,
        boJing,
      }
    }
    seats.push(note)
    worst = Math.max(worst, noteThreat(note))
  }
  return { state: { seats }, threat: worst }
}

function initialIntent(style: PlayStyleTuning | null | undefined, swing: number): HandIntent {
  const traits = traitsFromTuning(style)
  const variation = 0.04 + traits.variation * 0.06
  return clampIntent({
    ...NEUTRAL_INTENT,
    speed: 1 + (traits.fast - 0.5) * 0.35,
    value: 1 + (traits.greedy - 0.5) * 0.40 + swing * variation,
    defense: 1 + (traits.cautious - 0.5) * 0.40 - swing * variation * 0.7,
    openness: 1 + (traits.aggressive - 0.5) * 0.35,
    patience: 1 + (traits.greedy - 0.5) * 0.30 - swing * variation * 0.4,
  })
}

/**
 * 新开一手牌：用角色性格生成初始意图，并给这手牌一个很小的个性摆动
 * （同一角色不同手牌也会略有主动/保守差异）。只消耗一次随机数。
 */
export function createHandAiState(
  style?: PlayStyleTuning | null,
  random: () => number = Math.random,
): HandAiState {
  const roll = Number.isFinite(random()) ? clamp01(random()) : 0.5
  const swing = roll * 2 - 1
  return {
    version: 1,
    turns: 0,
    route: 'fast',
    routeConfidence: 0.5,
    routeMargin: 0,
    intent: initialIntent(style, swing),
    focusSuit: null,
    memory: emptyOpponentMemory(),
  }
}

function targetIntent(
  route: HandRouteId,
  style: PlayStyleTuning | null | undefined,
  input: HandAdvanceInput,
  threat: number,
): HandIntent {
  const traits = traitsFromTuning(style)
  const wall = input.wallCount ?? 60
  const mood = (() => {
    const others = input.situation?.opponentScores ?? []
    if (!others.length) return 0
    const avg = others.reduce((sum, value) => sum + value, 0) / others.length
    return clamp(((input.situation?.myScore ?? 0) - avg) / 260, -1, 1)
  })()
  const moodWeight = wall <= 48 ? 1 : 0.4
  const next: HandIntent = {
    speed: 1 + (traits.fast - 0.5) * 0.45 + (traits.aggressive - 0.5) * 0.10,
    value: 1 + (traits.greedy - 0.5) * 0.55,
    defense: 1 + (traits.cautious - 0.5) * 0.45 - (traits.aggressive - 0.5) * 0.15
      + mood * moodWeight * 0.22 + (threat - 0.35) * 0.12,
    openness: 1 + (traits.aggressive - 0.5) * 0.40 + (traits.fast - 0.5) * 0.12,
    patience: 1 + (traits.greedy - 0.5) * 0.35 - (traits.fast - 0.5) * 0.15 + (traits.cautious - 0.5) * 0.10,
  }
  next.value -= mood * moodWeight * 0.18
  if (route === 'fast') {
    next.speed += 0.26
    next.value -= 0.14
    next.patience -= 0.18
  } else if (route === 'special') {
    next.speed -= 0.18
    next.value += 0.18
    next.patience += 0.22
    next.openness -= 0.18
  } else if (route === 'flush') {
    next.speed -= 0.14
    next.value += 0.22
    next.patience += 0.16
    next.openness += 0.05
  } else if (route === 'value') {
    next.speed -= 0.08
    next.value += 0.26
    next.patience += 0.18
  } else if (route === 'bojing') {
    next.value += 0.18
    next.patience += 0.08
    next.openness -= 0.02
  } else {
    next.defense += 0.42
    next.speed -= 0.20
    next.value -= 0.12
    next.openness -= 0.36
  }
  return clampIntent(next)
}

interface RoutePlanBase {
  danger: number
  efficiency: number
  value: number
  float: number
  claimBias: number
  mixWindow: number
  mixChance: number
}

/** 将路线 + 连续意图合成为现有 AiPlan（供既有打分链路无缝消费）。 */
export function buildAdaptivePlan(
  route: HandRouteId,
  style: PlayStyleTuning | null | undefined,
  intent: HandIntent,
): AiPlan {
  const traits = traitsFromTuning(style)
  const bases: Record<HandRouteId, RoutePlanBase> = {
    fast: { danger: 1, efficiency: 1.08, value: 0.96, float: 1, claimBias: -3, mixWindow: 4 + Math.round(traits.fast * 4), mixChance: 0.12 + traits.variation * 0.16 },
    defend: { danger: 1.45, efficiency: 0.88, value: 0.85, float: 0.85, claimBias: 14, mixWindow: 2, mixChance: 0.05 },
    special: { danger: 1, efficiency: 0.88, value: 1.25, float: 1.05, claimBias: 10, mixWindow: 5 + Math.round(traits.greedy * 3), mixChance: 0.10 + traits.variation * 0.14 },
    flush: { danger: 1.02, efficiency: 0.94, value: 1.18, float: 1.05, claimBias: -4, mixWindow: 5 + Math.round(traits.aggressive * 3), mixChance: 0.11 + traits.variation * 0.14 },
    value: { danger: 0.98, efficiency: 0.92, value: 1.18, float: 1.08, claimBias: 2, mixWindow: 5 + Math.round(traits.greedy * 4), mixChance: 0.12 + traits.variation * 0.16 },
    bojing: { danger: 1, efficiency: 0.96, value: 1.05, float: 1.28, claimBias: 0, mixWindow: 4 + Math.round(traits.greedy * 3), mixChance: 0.12 + traits.variation * 0.14 },
  }
  const base = bases[route]
  const scale = (factor: number, min: number, max: number) => clamp(factor, min, max)
  const planId: AiPlan['id'] = route === 'defend' ? 'guard' : route === 'fast' ? 'quick' : 'big'
  return {
    id: planId,
    dangerScale: round3(base.danger * scale(0.75 + 0.25 * intent.defense, 0.70, 1.40)),
    efficiencyScale: round3(base.efficiency * scale(0.75 + 0.25 * intent.speed, 0.70, 1.40)),
    valueScale: round3(base.value * scale(0.75 + 0.25 * intent.value, 0.70, 1.40)),
    floatScale: round3(base.float * scale(0.75 + 0.25 * (intent.value + intent.patience) / 2, 0.70, 1.40)),
    claimBias: Math.round(base.claimBias + (1 - intent.openness) * 18),
    mixWindow: base.mixWindow,
    mixChance: round3(clamp(base.mixChance * (0.85 + 0.15 * intent.patience), 0, 0.32)),
  }
}

function routeThreshold(previous: HandRouteId, top: HandRouteId, topScore: number, ready: boolean): number {
  // 突发危险/刚听牌/从防守转攻允许更快切换；普通路线之间需要更高的证据。
  if (top === 'defend' && topScore >= 0.6 && !ready) return 0.03
  if (previous === 'defend' && (ready || top === 'fast')) return 0.03
  if (top === 'fast' && ready) return 0.03
  return 0.10
}

/**
 * 推进一整个回合的手牌会话：融合对手记忆 → 评估路线 → 带惯性切换 → 平滑意图 → 生成计划。
 */
export function advanceHandAiState(
  previous: HandAiState | null | undefined,
  input: HandAdvanceInput,
  random: () => number = Math.random,
): HandAdvanceResult {
  const state = previous ?? createHandAiState(input.style, random)
  const wallCount = input.wallCount ?? 60
  const memory = updateOpponentMemory(state.memory, input.opponents, input.jokers, wallCount)
  const threat = memory.threat
  const routes = evaluateHandRoutes({
    hand: input.hand,
    melds: input.melds,
    exposedMelds: input.exposedMelds,
    jokers: input.jokers,
    ready: input.ready,
    shanten: input.shanten,
    wallCount,
    threat,
    specialScore: input.specialScore,
    boJingMultiplier: boJingMultiplierFromRiver(input.selfDiscards ?? [], input.jokers),
    style: input.style,
    situation: input.situation,
    opponents: input.opponents,
  })

  let route = state.route
  let routeMargin = routes.margin
  let routeConfidence = state.routeConfidence
  if (state.turns === 0) {
    route = routes.top
    routeConfidence = clamp(0.55 + routes.margin * 0.8, 0.55, 0.95)
  } else if (routes.top !== state.route) {
    const currentScore = routes.scores[state.route]
    const margin = routes.scores[routes.top] - currentScore
    if (margin >= routeThreshold(state.route, routes.top, routes.scores[routes.top], input.ready)) {
      route = routes.top
      routeMargin = margin
      routeConfidence = clamp(0.5 + margin * 0.9, 0.5, 0.95)
    } else {
      route = state.route
      routeMargin = -margin
      routeConfidence = clamp(state.routeConfidence + 0.04, 0.35, 1)
    }
  } else {
    route = state.route
    routeMargin = routes.margin
    routeConfidence = clamp(state.routeConfidence + 0.06, 0.4, 1)
  }

  const target = targetIntent(route, input.style, input, threat)
  const alpha = state.turns === 0 ? 0.6 : 0.45
  const intent = clampIntent({
    speed: state.intent.speed * (1 - alpha) + target.speed * alpha,
    value: state.intent.value * (1 - alpha) + target.value * alpha,
    defense: state.intent.defense * (1 - alpha) + target.defense * alpha,
    openness: state.intent.openness * (1 - alpha) + target.openness * alpha,
    patience: state.intent.patience * (1 - alpha) + target.patience * alpha,
  })
  const focusSuit = route === 'flush' ? routes.focusSuit : null
  const nextState: HandAiState = {
    version: 1,
    turns: state.turns + 1,
    route,
    routeConfidence: round3(routeConfidence),
    routeMargin: round3(routeMargin),
    intent,
    focusSuit,
    memory: memory.state,
  }
  return {
    state: nextState,
    plan: buildAdaptivePlan(route, input.style, intent),
    routes,
    threat,
  }
}
