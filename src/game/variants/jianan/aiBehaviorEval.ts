// AI 行为离线评测底座（阶段 0）：固定种子生成合法手牌与公开桌面，批量跑决策会话，
// 输出路线/计划分布、意图均值、策略切换率与耗时分位数。
//
// 用途：
//   - 给后续 AI 调参/策略改动做可复现的 A/B 对照（同一 seed 结果完全可复现）；
//   - 衡量「不死板」：路线是否多样、同一手牌内是否因新信息而切换、切换是否受控。
// 只跑纯决策函数，不依赖 Vue / 定时器，可在 Vitest 或脚本里直接调用。
import type { Meld, TileType } from '../../core/contracts/types'
import { TILE_TYPES } from '../../core/rules/tiles'
import type { PlayStyleTuning } from '../../shared/ai/playStyle'
import { decideTurn, type JiananTurnView } from './jiananAi'
import { createHandAiState, type HandIntent } from './aiHandSession'
import { HAND_ROUTE_IDS, type HandRouteId } from './aiRoutePlan'
import type { OpponentView } from './aiRead'
import type { TableSituation } from './aiPlan'
import type { AiStrategyParams } from './aiStrategyConfig'
import type { AiArchetype } from './aiArchetype'

export interface AiBehaviorBenchmarkOptions {
  seed?: number
  hands?: number
  turnsPerHand?: number
  /** 策略参数覆盖：用于新旧策略 A/B（不传走默认参数）。 */
  strategy?: Partial<AiStrategyParams> | null
}

export interface AiBehaviorBenchmarkReport {
  seed: number
  hands: number
  turnsPerHand: number
  decisions: number
  routeCounts: Record<HandRouteId, number>
  planCounts: Record<string, number>
  avgIntent: HandIntent
  avgRouteConfidence: number
  routeSwitches: number
  routeTransitions: number
  routeSwitchRate: number
  /** 同一手牌内实际出现过的不同路线数均值。 */
  avgRoutesPerHand: number
  /** 本批样本中各行为原型出现的次数（观察角色原型分布）。 */
  archetypeCounts: Record<AiArchetype, number>
  avgDecisionMs: number
  p95DecisionMs: number
}

/** 小型确定性伪随机数发生器（mulberry32）。 */
export function mulberry32(seed: number): () => number {
  let value = seed >>> 0
  return () => {
    value = (value + 0x6D2B79F5) >>> 0
    let t = value
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function pick<T>(items: readonly T[], rng: () => number): T {
  return items[Math.min(items.length - 1, Math.floor(rng() * items.length))] ?? items[0]
}

function dealHand(rng: () => number, count = 14): TileType[] {
  const pool: TileType[] = []
  for (const tile of TILE_TYPES) for (let copy = 0; copy < 4; copy += 1) pool.push(tile)
  // 只洗前 count 个所需位置，减少批量评测开销
  for (let i = 0; i < count; i += 1) {
    const j = i + Math.floor(rng() * (pool.length - i))
    const swap = pool[i]
    pool[i] = pool[j]
    pool[j] = swap
  }
  return pool.slice(0, count)
}

const STYLES: readonly PlayStyleTuning[] = [
  { floatScale: 1, dangerScale: 1, efficiencyScale: 1, valueScale: 1, claimBias: 0 },
  { floatScale: 1.15, dangerScale: 1, efficiencyScale: 0.9, valueScale: 1.25, claimBias: 2 },
  { floatScale: 0.9, dangerScale: 1.18, efficiencyScale: 0.96, valueScale: 1, claimBias: 8 },
  { floatScale: 1, dangerScale: 0.9, efficiencyScale: 1.16, valueScale: 0.98, claimBias: -10 },
]

function makePeng(tile: TileType): Meld {
  return { type: 'peng', tile, tiles: [tile, tile, tile] }
}

function makeOpponents(rng: () => number, jokers: readonly TileType[], baseTurns: number): OpponentView[] {
  const highThreat = rng() < 0.45
  return Array.from({ length: 3 }, (_, seat) => {
    const meldCount = highThreat ? (seat === 0 ? 2 + Math.floor(rng() * 2) : Math.floor(rng() * 2)) : Math.floor(rng() * 2)
    const melds = Array.from({ length: meldCount }, () => makePeng(pick(TILE_TYPES, rng)))
    const discardCount = Math.max(0, baseTurns + Math.floor(rng() * 3) - seat)
    const discards = Array.from({ length: discardCount }, () => pick(TILE_TYPES, rng))
    if (jokers.length && rng() < 0.35) discards.push(pick(jokers, rng))
    return { discards, melds }
  })
}

function makeSituation(rng: () => number): TableSituation {
  const myScore = 600 + Math.floor(rng() * 900)
  const others = [0, 1, 2].map(() => 600 + Math.floor(rng() * 900))
  return { myScore, opponentScores: others }
}

function percentile(values: readonly number[], p: number): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))
  return sorted[index] ?? 0
}

/** 无头批量评测：每个样本是一手牌连续决策 turnsPerHand 次，模拟同一局里信息逐步增加。 */
export function runAiBehaviorBenchmark(options: AiBehaviorBenchmarkOptions = {}): AiBehaviorBenchmarkReport {
  const seed = options.seed ?? 20261230
  const hands = Math.max(1, options.hands ?? 24)
  const turnsPerHand = Math.max(1, options.turnsPerHand ?? 4)
  const rng = mulberry32(seed)
  const routeCounts = Object.fromEntries(HAND_ROUTE_IDS.map((id) => [id, 0])) as Record<HandRouteId, number>
  const planCounts: Record<string, number> = {}
  const archetypeCounts: Record<AiArchetype, number> = {
    speed: 0, builder: 0, defender: 0, caller: 0, gambler: 0, balanced: 0,
  }
  const intentSums: HandIntent = { speed: 0, value: 0, defense: 0, openness: 0, patience: 0 }
  let decisions = 0
  let confidenceSum = 0
  let routeSwitches = 0
  let routeTransitions = 0
  let routesPerHandSum = 0
  const durations: number[] = []
  const now = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now())

  for (let handIndex = 0; handIndex < hands; handIndex += 1) {
    const hand = dealHand(rng)
    const jokers: TileType[] = rng() < 0.55
      ? [pick(TILE_TYPES, rng), pick(TILE_TYPES, rng)]
      : []
    const distinctJokers = [...new Set(jokers)]
    const style = pick(STYLES, rng)
    const situation = makeSituation(rng)
    let state = createHandAiState(style, rng, options.strategy)
    archetypeCounts[state.archetype] = (archetypeCounts[state.archetype] ?? 0) + 1
    const seenRoutes = new Set<HandRouteId>()
    for (let turn = 0; turn < turnsPerHand; turn += 1) {
      const turnIndex = Math.floor((turn / turnsPerHand) * 12)
      const wallCount = Math.max(4, 68 - turn * 16)
      const opponents = makeOpponents(rng, distinctJokers, turnIndex)
      const publicTiles = opponents.flatMap((opp) => [
        ...opp.discards,
        ...opp.melds.flatMap((meld) => meld.tiles),
      ])
      const view: JiananTurnView = {
        hand: [...hand],
        melds: [],
        exposedMelds: 0,
        kongBloom: false,
        jokers: distinctJokers,
        visibleTiles: [...hand, ...publicTiles],
        publicTiles,
        wallCount,
        jokerSubstitutes: [],
        selfDiscards: [],
        opponents,
        style,
        situation,
        aiState: state,
        strategy: options.strategy,
      }
      const startedAt = now()
      const decision = decideTurn(view, rng)
      durations.push(now() - startedAt)
      if (!decision.aiState || decision.aiState.turns === state.turns) continue
      const beforeRoute = seenRoutes.size ? state.route : null
      state = decision.aiState
      seenRoutes.add(state.route)
      routeCounts[state.route] += 1
      planCounts[decision.kind === 'discard' ? 'discard' : decision.kind] = (planCounts[decision.kind] ?? 0) + 1
      for (const key of Object.keys(intentSums) as Array<keyof HandIntent>) intentSums[key] += state.intent[key]
      confidenceSum += state.routeConfidence
      if (beforeRoute !== null) {
        routeTransitions += 1
        if (state.route !== beforeRoute) routeSwitches += 1
      }
      decisions += 1
      void turnIndex
    }
    routesPerHandSum += seenRoutes.size
  }

  return {
    seed,
    hands,
    turnsPerHand,
    decisions,
    routeCounts,
    planCounts,
    avgIntent: {
      speed: Number((intentSums.speed / Math.max(1, decisions)).toFixed(3)),
      value: Number((intentSums.value / Math.max(1, decisions)).toFixed(3)),
      defense: Number((intentSums.defense / Math.max(1, decisions)).toFixed(3)),
      openness: Number((intentSums.openness / Math.max(1, decisions)).toFixed(3)),
      patience: Number((intentSums.patience / Math.max(1, decisions)).toFixed(3)),
    },
    avgRouteConfidence: Number((confidenceSum / Math.max(1, decisions)).toFixed(3)),
    routeSwitches,
    routeTransitions,
    routeSwitchRate: Number((routeSwitches / Math.max(1, routeTransitions)).toFixed(3)),
    avgRoutesPerHand: Number((routesPerHandSum / hands).toFixed(3)),
    archetypeCounts,
    avgDecisionMs: Number((durations.reduce((sum, value) => sum + value, 0) / Math.max(1, durations.length)).toFixed(2)),
    p95DecisionMs: Number(percentile(durations, 0.95).toFixed(2)),
  }
}
