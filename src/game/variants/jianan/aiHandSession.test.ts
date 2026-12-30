import { describe, expect, it } from 'vitest'
import type { TileType } from '../../core/contracts/types'
import type { PlayStyleTuning } from '../../shared/ai/playStyle'
import type { OpponentView } from './aiRead'
import {
  advanceHandAiState,
  buildAdaptivePlan,
  createHandAiState,
  updateOpponentMemory,
} from './aiHandSession'
import { evaluateHandRoutes } from './aiRoutePlan'

const HAND: TileType[] = [
  'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's6', 's7', 's8', 'east', 'south',
]

const GREEDY: PlayStyleTuning = { floatScale: 1.15, dangerScale: 1, efficiencyScale: 0.9, valueScale: 1.22, claimBias: 0 }

describe('aiHandSession 每手牌会话与连续意图', () => {
  it('同一角色不同手牌有轻微个性摆动，同种子结果可复现', () => {
    const cold = createHandAiState(GREEDY, () => 0.1)
    const hot = createHandAiState(GREEDY, () => 0.9)
    expect(cold.intent.value).not.toBe(hot.intent.value)
    expect(cold.intent.defense).not.toBe(hot.intent.defense)
    expect(cold.intent.value).toBeGreaterThanOrEqual(0.55)
    expect(cold.intent.value).toBeLessThanOrEqual(1.5)
    expect(createHandAiState(GREEDY, () => 0.1)).toEqual(cold)
    expect(cold.turns).toBe(0)
  })

  it('推进回合会更新次数、意图平滑、对手记忆与计划', () => {
    const initial = createHandAiState(GREEDY, () => 0.5)
    const first = advanceHandAiState(initial, {
      hand: HAND,
      exposedMelds: 0,
      jokers: [],
      ready: false,
      shanten: 2,
      wallCount: 60,
      style: GREEDY,
    }, () => 0.5)
    expect(first.state.turns).toBe(1)
    expect(first.state.route).toBe(first.routes.top)
    expect(first.state.routeConfidence).toBeGreaterThan(0.5)
    expect(first.plan.id).toBe(first.state.route === 'defend' ? 'guard' : first.state.route === 'fast' ? 'quick' : 'big')
    expect(first.state.intent.value).toBeGreaterThanOrEqual(0.55)
    expect(first.state.intent.value).toBeLessThanOrEqual(1.5)

    const second = advanceHandAiState(first.state, {
      hand: HAND,
      exposedMelds: 0,
      jokers: [],
      ready: false,
      shanten: 2,
      wallCount: 56,
      style: GREEDY,
    }, () => 0.5)
    expect(second.state.turns).toBe(2)
    // 意图是连续平滑而不是每回合硬切
    expect(Math.abs(second.state.intent.value - first.state.intent.value)).toBeLessThan(0.3)
  })

  it('路线有惯性：微小分差保留原路线，强证据才切换', () => {
    const initial = createHandAiState(GREEDY, () => 0.5)
    const plainInput = {
      hand: HAND,
      exposedMelds: 0,
      jokers: [] as TileType[],
      ready: false,
      shanten: 2,
      wallCount: 60,
      style: GREEDY,
    }
    const routes = evaluateHandRoutes({ ...plainInput, threat: 0 })
    expect(routes.margin).toBeLessThan(0.1)
    // 人为把上一回合路线设为第二名，分差不足以越过 0.10 阈值 → 保留惯性
    const sticky = {
      ...initial,
      turns: 2,
      route: routes.second,
      routeConfidence: 0.7,
      routeMargin: 0,
    }
    const kept = advanceHandAiState(sticky, plainInput, () => 0.5)
    expect(kept.state.route).toBe(routes.second)
    expect(kept.state.routeMargin).toBeLessThan(0)

    // 残局高威胁弱手 → 证据足够，切入防守
    const switched = advanceHandAiState(sticky, {
      ...plainInput,
      shanten: 3,
      wallCount: 12,
      opponents: [
        {
          discards: ['m9', 'p9', 's9'],
          melds: [
            { type: 'peng', tile: 'p1', tiles: ['p1', 'p1', 'p1'] },
            { type: 'peng', tile: 'p2', tiles: ['p2', 'p2', 'p2'] },
            { type: 'peng', tile: 'p3', tiles: ['p3', 'p3', 'p3'] },
          ],
        },
      ] as OpponentView[],
    }, () => 0.5)
    expect(switched.state.route).toBe('defend')
    expect(switched.plan.id).toBe('guard')
    expect(switched.plan.dangerScale).toBeGreaterThan(1.3)
  })

  it('连续意图会改变计划倍率：更防守/求快的同一路线倍率不同', () => {
    const defensive = buildAdaptivePlan('fast', GREEDY, {
      speed: 0.9, value: 0.9, defense: 1.4, openness: 0.8, patience: 0.9,
    })
    const aggressive = buildAdaptivePlan('fast', GREEDY, {
      speed: 1.3, value: 1.1, defense: 0.7, openness: 1.2, patience: 0.8,
    })
    expect(defensive.dangerScale).toBeGreaterThan(aggressive.dangerScale)
    expect(aggressive.efficiencyScale).toBeGreaterThan(defensive.efficiencyScale)
    expect(defensive.claimBias).toBeGreaterThan(aggressive.claimBias)
  })

  it('对手记忆跨回合 EMA 平滑：牌河变化后仍短暂保留染手判断，威胁取三家最大', () => {
    const empty = updateOpponentMemory(null, undefined, [], 60)
    expect(empty.state.seats).toHaveLength(3)
    expect(empty.threat).toBe(0)
    const first = updateOpponentMemory(null, [
      { discards: ['m1', 'm2', 'm3', 's1', 's2', 's3'], melds: [] },
      { discards: [], melds: [] },
      { discards: [], melds: [] },
    ], [], 40)
    expect(first.state.seats[0].focusSuit).toBe('p')
    expect(first.state.seats[0].focusConfidence).toBeGreaterThan(0.3)
    // 下一回合牌河补了筒子，瞬时档案已经看不出染手；记忆仍保留上一回合的判断
    const second = updateOpponentMemory(first.state, [
      { discards: ['m1', 'm2', 'm3', 's1', 's2', 's3', 'p1', 'p2', 'p3', 'm4'], melds: [] },
      { discards: ['east', 'south', 'west'], melds: [{ type: 'peng', tile: 's5', tiles: ['s5', 's5', 's5'] }] },
      { discards: [], melds: [] },
    ], [], 32)
    expect(second.state.seats[0].focusSuit).toBe('p')
    expect(second.state.seats[0].focusConfidence).toBeGreaterThan(0)
    expect(second.state.seats[1].threat).toBeGreaterThan(0.45)
    expect(second.threat).toBeGreaterThan(first.threat)
  })
})
