import { describe, expect, it } from 'vitest'
import type { TileType } from '../../core/contracts/types'
import {
  dangerRateAgainst,
  dangerWeight,
  discardDanger,
  handValueBonus,
  jokerFloatBonus,
  opponentThreat,
  patternPotentialInfo,
  progressValue,
  shapeValue,
  tileBaseDanger,
  type OpponentView,
  type ReadContext,
} from './aiRead'

const JOKERS: TileType[] = ['s8', 's9']

function opponent(overrides: Partial<OpponentView> = {}): OpponentView {
  return { discards: [], melds: [], ...overrides }
}

describe('aiRead 读牌与危险度', () => {
  it('中张比幺九/字牌更危险', () => {
    expect(tileBaseDanger('m5')).toBeGreaterThan(tileBaseDanger('m3'))
    expect(tileBaseDanger('m3')).toBeGreaterThan(tileBaseDanger('m1'))
    expect(tileBaseDanger('m1')).toBeGreaterThan(tileBaseDanger('east'))
  })

  it('对手威胁随副露数、牌河长度与墙余上升', () => {
    const quiet = opponent({ discards: ['m1'], melds: [] })
    const river = opponent({ discards: ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9', 'p1'], melds: [] })
    const oneMeld = opponent({ discards: ['m1'], melds: [{ type: 'peng', tile: 'p1', tiles: ['p1', 'p1', 'p1'] }] })
    const twoMelds = opponent({
      discards: ['m1'],
      melds: [
        { type: 'peng', tile: 'p1', tiles: ['p1', 'p1', 'p1'] },
        { type: 'peng', tile: 'm9', tiles: ['m9', 'm9', 'm9'] },
      ],
    })
    expect(opponentThreat(twoMelds, 60)).toBeGreaterThan(opponentThreat(oneMeld, 60))
    expect(opponentThreat(oneMeld, 60)).toBeGreaterThan(opponentThreat(quiet, 60))
    expect(opponentThreat(river, 60)).toBeGreaterThan(opponentThreat(quiet, 60))
    expect(opponentThreat(twoMelds, 12)).toBeGreaterThan(opponentThreat(twoMelds, 60))
  })

  it('没有对手信息时不会凭空产生放炮危险', () => {
    expect(discardDanger('m5', {})).toBe(0)
  })

  
  it('对手打过的牌（现物）与幺九/字牌更安全，中张更危险', () => {
    const opp = opponent({
      discards: ['m5', 'p1', 'p2', 'p3', 'p4'],
      melds: [
        { type: 'peng', tile: 's1', tiles: ['s1', 's1', 's1'] },
        { type: 'peng', tile: 's2', tiles: ['s2', 's2', 's2'] },
      ],
    })
    const ctx: ReadContext = { opponents: [opp], visibleTiles: [], wallCount: 20 }
    expect(dangerRateAgainst('m5', opp, ctx)).toBeLessThan(dangerRateAgainst('m6', opp, ctx))
    expect(dangerRateAgainst('east', opp, ctx)).toBeLessThan(dangerRateAgainst('m6', opp, ctx))
    // 对手染筒子时，筒子比万/条更危险
    const flush = opponent({
      discards: ['m1', 'm2', 'm3', 's1', 's2', 's3'],
      melds: [
        { type: 'peng', tile: 'p5', tiles: ['p5', 'p5', 'p5'] },
        { type: 'peng', tile: 'p6', tiles: ['p6', 'p6', 'p6'] },
      ],
    })
    const flushCtx: ReadContext = { opponents: [flush], visibleTiles: [], wallCount: 30 }
    expect(dangerRateAgainst('p7', flush, flushCtx)).toBeGreaterThan(dangerRateAgainst('s7', flush, flushCtx))
  })

  it('听牌轻防守、未听且残局更保守', () => {
    expect(dangerWeight(true, 0, 40)).toBeLessThan(dangerWeight(false, 1, 40))
    expect(dangerWeight(false, 2, 40)).toBeGreaterThan(dangerWeight(false, 1, 40))
    expect(dangerWeight(false, 1, 16)).toBeGreaterThan(dangerWeight(false, 1, 40))
    expect(dangerWeight(false, 1, 90)).toBeLessThan(dangerWeight(false, 1, 40))
  })
})

describe('aiRead 牌值与博精', () => {
  it('推精：无精（德国）有加成，带精未飘有隐形损失', () => {
    const deutsch = handValueBonus({ hand: ['m1', 'm2'], jokers: JOKERS })
    const withJoker = handValueBonus({ hand: ['s8', 'm2'], jokers: JOKERS })
    expect(deutsch).toBeGreaterThan(withJoker)
    expect(deutsch).toBeGreaterThan(0)
  })

  it('推精：飘出正精/副精按 4 倍、2 倍加值', () => {
    const none = handValueBonus({ hand: ['m1'], jokers: JOKERS, selfDiscards: [] })
    const vice = handValueBonus({ hand: ['m1'], jokers: JOKERS, selfDiscards: ['s9'] })
    const main = handValueBonus({ hand: ['m1'], jokers: JOKERS, selfDiscards: ['s8'] })
    expect(vice).toBeGreaterThan(none)
    expect(main).toBeGreaterThan(vice)
  })

  
  it('博精奖励：听牌时飘 > 一向听飘 > 离听牌远', () => {
    const ready = jokerFloatBonus({
      handAfter: ['m1'], jokers: JOKERS,
      selfDiscardsAfter: ['s8'], postShanten: 0, postReady: true,
    })
    const near = jokerFloatBonus({
      handAfter: ['s8', 'm1'], jokers: JOKERS,
      selfDiscardsAfter: ['s8'], postShanten: 1, postReady: false,
    })
    const far = jokerFloatBonus({
      handAfter: ['s8', 'm1'], jokers: JOKERS,
      selfDiscardsAfter: ['s8'], postShanten: 2, postReady: false,
    })
    expect(ready).toBeGreaterThan(near)
    expect(near).toBeGreaterThan(far)
    expect(far).toBe(0)
  })

  })

describe('aiRead 牌效与牌型', () => {
  it('向听越少牌效分越高', () => {
    const one = progressValue({ shanten: 1, waits: [], effectiveTiles: [], ukeire: 12, effectiveRemaining: 0 })
    const two = progressValue({ shanten: 2, waits: [], effectiveTiles: [], ukeire: 30, effectiveRemaining: 0 })
    const three = progressValue({ shanten: 3, waits: [], effectiveTiles: [], ukeire: 0, effectiveRemaining: 0 })
    expect(one).toBeGreaterThan(two)
    expect(two).toBeGreaterThan(three)
  })

  it('形状价值：连张搭子/对子高于孤立字牌', () => {
    const connected = shapeValue(['m2', 'm3', 'm4', 'p5', 'p5'] as TileType[], [])
    const scattered = shapeValue(['m2', 'p5', 's8', 'east', 'south'] as TileType[], [])
    expect(connected).toBeGreaterThan(scattered)
  })

  it('特殊牌型潜力：七对/十三幺方向会给额外加权', () => {
    const pairs = ['m1', 'm1', 'p2', 'p2', 's3', 's3', 'east', 'east', 'red', 'red', 'm5', 'm6', 'm7'] as TileType[]
    const info = patternPotentialInfo(pairs, 0, [])
    expect(info.specialScore).toBeGreaterThan(0)
    expect(info.weightedBonus).toBeGreaterThan(0)
  })

  it('有副露或手牌过短时不强行计特殊牌型', () => {
    expect(patternPotentialInfo(['m1', 'm2'], 0, []).specialScore).toBe(0)
    expect(patternPotentialInfo(['m1', 'm1', 'p2', 'p2', 's3', 's3', 'east', 'east'], 1, []).specialScore).toBe(0)
  })
})
