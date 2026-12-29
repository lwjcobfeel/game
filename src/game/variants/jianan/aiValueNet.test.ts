import { describe, expect, it } from 'vitest'
import type { TileType } from '../../core/contracts/types'
import { VALUE_FEATURE_COUNT, VALUE_FEATURE_NAMES, extractValueFeatures, valueNetScore } from './aiValueNet'
import { VALUE_NET_WEIGHTS } from './aiValueNetWeights'
import { chooseDiscardIndex, valueNetFeaturesForHand } from './jiananAi'
import { JiananAiController } from './jiananControllers'

const READY_HAND: TileType[] = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's3', 's4', 's5', 'east']
const FAR_HAND: TileType[] = ['m1', 'm1', 'm4', 'm6', 'p2', 'p2', 'p6', 'p9', 's2', 's5', 's8', 'east', 'south']

function featuresOf(hand: TileType[], extra: { wallCount?: number } = {}) {
  return valueNetFeaturesForHand({
    hand,
    exposedMelds: 0,
    jokers: [],
    visibleTiles: [...hand],
    publicTiles: [],
    selfDiscards: [],
    wallCount: extra.wallCount ?? 60,
    opponents: [],
    situation: null,
    rulesetId: 'jianan-legacy',
    jokerSubstitutes: [],
  })
}

describe('小型价值网络', () => {
  it('特征定义数量与权重文件一致，且所有特征都是有限数值', () => {
    expect(VALUE_FEATURE_NAMES).toHaveLength(VALUE_FEATURE_COUNT)
    expect(VALUE_NET_WEIGHTS.featureCount).toBe(VALUE_FEATURE_COUNT)
    expect(VALUE_NET_WEIGHTS.w1).toHaveLength(VALUE_NET_WEIGHTS.hidden * VALUE_FEATURE_COUNT)
    expect(VALUE_NET_WEIGHTS.mean).toHaveLength(VALUE_FEATURE_COUNT)
    expect(VALUE_NET_WEIGHTS.scale).toHaveLength(VALUE_FEATURE_COUNT)
    const ready = featuresOf(READY_HAND)
    const far = featuresOf(FAR_HAND)
    expect(ready).toHaveLength(VALUE_FEATURE_COUNT)
    expect(far).toHaveLength(VALUE_FEATURE_COUNT)
    for (const value of [...ready, ...far]) expect(Number.isFinite(value)).toBe(true)
    // 听牌手牌与散手在 ready/向听特征上明显不同。
    expect(ready[0]).toBe(1)
    expect(far[0]).toBe(0)
    expect(ready[1]).toBeLessThan(far[1])
  })

  it('extractValueFeatures 是纯函数，对同一状态输出稳定', () => {
    const state = {
      hand: READY_HAND,
      jokers: [] as TileType[],
      progress: { shanten: 0, waits: ['east', 'south'] as TileType[], effectiveTiles: [], ukeire: 6, effectiveRemaining: 6 },
      ready: true,
      effectiveRemaining: 6,
      specialScore: 0,
      valueScore: 12,
      exposedMelds: 0,
      exposedTripletMeldCount: 0,
      wallCount: 50,
      threat: 0.2,
      danger: 1.5,
      scoreDiff: 0,
      selfDiscardCount: 2,
      boJingMultiplier: 1,
      discardedIsJoker: false,
    }
    const a = extractValueFeatures(state)
    const b = extractValueFeatures(state)
    expect(a).toEqual(b)
    expect(a).toHaveLength(VALUE_FEATURE_COUNT)
  })

  it('训练后的权重给出有限估计：听牌手牌的长期价值应高于散手', () => {
    const readyScore = valueNetScore(featuresOf(READY_HAND))
    const farScore = valueNetScore(featuresOf(FAR_HAND))
    expect(Number.isFinite(readyScore)).toBe(true)
    expect(Number.isFinite(farScore)).toBe(true)
    expect(readyScore).toBeGreaterThan(farScore)
  })

  it('价值网络开关贯通到弃牌决策：开关下仍返回合法弃牌，且不会抛错', () => {
    const hand: TileType[] = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's3', 's4', 's5', 'east', 'east']
    const jokers: TileType[] = []
    const options = {
      exposedMelds: 0,
      persona: true,
      rulesetId: 'jianan-legacy',
      jokerSubstitutes: [] as TileType[],
      wallCount: 40,
      visibleTiles: [...hand],
      publicTiles: [] as TileType[],
      selfDiscards: [] as TileType[],
      opponents: [] as Array<{ discards: TileType[]; melds: [] }>,
    }
    const without = chooseDiscardIndex([...hand], jokers, () => 0.5, options)
    const withNet = chooseDiscardIndex([...hand], jokers, () => 0.5, { ...options, valueNet: 150 })
    expect(without).toBeGreaterThanOrEqual(0)
    expect(withNet).toBeGreaterThanOrEqual(0)
    expect(withNet).toBeLessThan(hand.length)
  })

  it('控制器实验开关 valueNet 贯通到回合决策（true 与数字权重都能正常出牌）', async () => {
    const hand: TileType[] = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's3', 's4', 's5', 'east', 'south']
    const base = {
      hand,
      melds: [],
      exposedMelds: 0,
      kongBloom: false,
      skipDraw: false,
      isDealer: false,
      jokers: [] as TileType[],
      visibleTiles: [...hand],
      publicTiles: [] as TileType[],
      wallCount: 40,
      opponents: [],
      selfDiscards: [] as TileType[],
      jokerSubstitutes: [] as TileType[],
    }
    for (const valueNet of [true, 200] as const) {
      const ai = new JiananAiController(
        { turn: 0, afterKong: 0, claim: 0 },
        (fn) => fn(),
        () => null,
        () => null,
        undefined,
        { valueNet },
      )
      const action = await ai.requestTurn({ ...base, hand: [...hand] })
      expect(action.kind).toBe('discard')
      if (action.kind === 'discard') {
        expect(action.handIndex).toBeGreaterThanOrEqual(0)
        expect(action.handIndex).toBeLessThan(hand.length)
      }
    }
  })
})
