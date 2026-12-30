import { describe, expect, it } from 'vitest'
import type { Meld, TileType } from '../../core/contracts/types'
import type { PlayStyleTuning } from '../../shared/ai/playStyle'
import type { OpponentView } from './aiRead'
import { evaluateHandRoutes } from './aiRoutePlan'

function peng(tile: TileType): Meld {
  return { type: 'peng', tile, tiles: [tile, tile, tile] }
}

const NEUTRAL_HAND: TileType[] = [
  'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's6', 's7', 's8', 'east', 'south',
]

function baseInput(overrides: Partial<Parameters<typeof evaluateHandRoutes>[0]> = {}) {
  return {
    hand: NEUTRAL_HAND,
    exposedMelds: 0,
    jokers: [],
    ready: false,
    shanten: 2,
    wallCount: 60,
    threat: 0,
    specialScore: 0,
    boJingMultiplier: 1,
    style: null,
    ...overrides,
  }
}

describe('aiRoutePlan 局内路线评估', () => {
  it('普通手牌默认走抢听快攻', () => {
    const result = evaluateHandRoutes(baseInput())
    expect(result.top).toBe('fast')
    expect(result.scores.fast).toBeGreaterThan(result.scores.defend)
  })

  it('残局弱手高威胁走防守', () => {
    const result = evaluateHandRoutes(baseInput({ shanten: 3, wallCount: 12, threat: 0.95 }))
    expect(result.top).toBe('defend')
    expect(result.scores.defend).toBeGreaterThan(result.scores.fast)
  })

  it('贪大牌性格 + 高特殊牌型潜力走特殊牌型', () => {
    const greedy: PlayStyleTuning = { floatScale: 1.18, dangerScale: 1, efficiencyScale: 0.9, valueScale: 1.25, claimBias: 2 }
    const result = evaluateHandRoutes(baseInput({
      hand: ['m1', 'm1', 'm1', 'p2', 'p2', 'p3', 'p4', 's5', 's6', 's7', 'east', 'east', 'north', 'north'],
      shanten: 1,
      wallCount: 50,
      threat: 0.1,
      specialScore: 12,
      style: greedy,
    }))
    expect(result.top).toBe('special')
  })

  it('同花色高度集中时走染手清一色', () => {
    const flushHand: TileType[] = [
      'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9', 'm9', 'm2', 'p1', 's1', 'east',
    ]
    const result = evaluateHandRoutes(baseInput({ hand: flushHand, shanten: 2 }))
    expect(result.top).toBe('flush')
    expect(result.focusSuit).toBe('m')
    expect(result.scores.flush).toBeGreaterThan(result.scores.fast)
  })

  it('已有博精倍数且留精时，博精路线可胜出', () => {
    const greedy: PlayStyleTuning = { floatScale: 1.25, dangerScale: 1, efficiencyScale: 0.95, valueScale: 1.25, claimBias: 0 }
    const result = evaluateHandRoutes(baseInput({
      hand: ['m1', 'm2', 'm3', 'p4', 'p5', 'p6', 's7', 's8', 's9', 'east', 'm1', 'm2', 'p4', 'p5'],
      jokers: ['east', 'm1'],
      boJingMultiplier: 16,
      shanten: 2,
      wallCount: 44,
      threat: 0.15,
      style: greedy,
    }))
    expect(result.top).toBe('bojing')
  })

  it('落后时更愿意做大牌/防线更松，领先时更偏防守', () => {
    const trailing = evaluateHandRoutes(baseInput({
      hand: ['m1', 'm2', 'm3', 'p4', 'p5', 'p6', 's7', 's8', 's9', 'east', 'north', 'white', 'm5', 's2'],
      shanten: 2,
      wallCount: 30,
      threat: 0.5,
      situation: { myScore: 600, opponentScores: [1200, 1200, 1200] },
    }))
    const leading = evaluateHandRoutes(baseInput({
      hand: ['m1', 'm2', 'm3', 'p4', 'p5', 'p6', 's7', 's8', 's9', 'east', 'north', 'white', 'm5', 's2'],
      shanten: 2,
      wallCount: 30,
      threat: 0.5,
      situation: { myScore: 1500, opponentScores: [900, 900, 900] },
    }))
    expect(leading.scores.defend).toBeGreaterThan(trailing.scores.defend)
    expect(trailing.scores.value).toBeGreaterThan(leading.scores.value)
  })

  it('对手副露与现物进入路线评分：威胁高且有现物时更偏防守', () => {
    const opp: OpponentView[] = [
      { discards: ['m9', 'p9', 's9'], melds: [peng('p1'), peng('p2'), peng('p3')] },
      { discards: [], melds: [] },
      { discards: [], melds: [] },
    ]
    const withRead = evaluateHandRoutes(baseInput({ hand: ['m9', 'p9', 'm1', 'm2', 'm3', 'p4', 'p5', 's6', 's7', 's8', 'east', 'south', 'white', 'north'], threat: 0.9, wallCount: 14, opponents: opp }))
    expect(withRead.top).toBe('defend')
  })
})
