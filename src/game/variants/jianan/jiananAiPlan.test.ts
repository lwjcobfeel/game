import { describe, expect, it } from 'vitest'
import type { TileType } from '../../core/contracts/types'
import type { ChiMeld } from './jiananRules'
import type { OpponentView } from './aiRead'
import type { AiPlan } from './aiPlan'
import { choosePlan } from './aiPlan'
import { chooseDiscardIndex, decideClaim } from './jiananAi'

const QUICK_PLAN: AiPlan = choosePlan({ ready: false, shanten: 1, threat: 0, wallCount: 60 })
const GUARD_PLAN: AiPlan = choosePlan({ ready: false, shanten: 2, threat: 0.95, wallCount: 10 })
const BIG_PLAN: AiPlan = choosePlan({
  ready: false,
  shanten: 1,
  specialScore: 2,
  threat: 0.1,
  wallCount: 50,
  style: { floatScale: 1.18, dangerScale: 1, efficiencyScale: 0.9, valueScale: 1.22, claimBias: 2 },
})

/** 三家有两副露、残局高威胁（对手打过 east 等）。 */
const THREATENING: OpponentView[] = [{
  discards: ['m9', 'p9', 's9', 'east', 'south', 'p1', 'p2', 'p3', 'm1'],
  melds: [
    { type: 'peng', tile: 's1', tiles: ['s1', 's1', 's1'] },
    { type: 'peng', tile: 's3', tiles: ['s3', 's3', 's3'] },
    { type: 'peng', tile: 's5', tiles: ['s5', 's5', 's5'] },
  ],
}]

describe('局内计划接入弃牌决策', () => {
  it('计划对象符合预期', () => {
    expect(QUICK_PLAN.id).toBe('quick')
    expect(GUARD_PLAN.id).toBe('guard')
    expect(BIG_PLAN.id).toBe('big')
  })

  it('防守计划：同一手牌，抢听会打中张危险牌，防守改打对手现物（安全牌）', () => {
    const hand: TileType[] = ['p8', 'white', 'p8', 's9', 'p2', 'm9', 'east', 'white', 's1', 'green', 's7', 'east', 's4', 'north']
    const publicTiles: TileType[] = [...THREATENING[0].discards, ...THREATENING[0].melds.flatMap((meld) => meld.tiles)]
    const opts = {
      exposedMelds: 0,
      persona: true,
      visibleTiles: [...hand, ...publicTiles],
      publicTiles,
      wallCount: 10,
      opponents: THREATENING,
      selfDiscards: [],
      jokerSubstitutes: [],
      style: null,
    }
    const quickIndex = chooseDiscardIndex(hand, [], () => 0, { ...opts, plan: QUICK_PLAN })
    const guardIndex = chooseDiscardIndex(hand, [], () => 0, { ...opts, plan: GUARD_PLAN })
    expect(hand[quickIndex]).toBe('p8')
    expect(hand[guardIndex]).toBe('east')
  })

  it('做大牌计划：分数接近时保留牌值更高的形状（与纯抢听选择不同）', () => {
    const hand: TileType[] = ['m8', 'm2', 'p9', 'm4', 's2', 's1', 's7', 'p3', 'north', 'p2', 'p9', 'm2', 'p6', 's3']
    const style = { floatScale: 1.18, dangerScale: 1, efficiencyScale: 0.9, valueScale: 1.22, claimBias: 2 }
    const opts = {
      exposedMelds: 0,
      persona: true,
      visibleTiles: [...hand],
      publicTiles: [...hand, 'm9', 'p9'] as TileType[],
      wallCount: 50,
      opponents: [{ discards: ['m9', 'p9'], melds: [] }] as OpponentView[],
      selfDiscards: [],
      jokerSubstitutes: [],
      style,
    }
    const quickIndex = chooseDiscardIndex(hand, [], () => 0, { ...opts, plan: QUICK_PLAN })
    const bigIndex = chooseDiscardIndex(hand, [], () => 0, { ...opts, plan: BIG_PLAN })
    expect(hand[quickIndex]).toBe('m2')
    expect(hand[bigIndex]).toBe('p9')
  })

  it('无对局上下文时保持原行为（不自动启用计划）', () => {
    const hand: TileType[] = ['m1', 'm2', 'm3', 'p1', 'p2', 'p3', 's1', 's2', 's3', 'm5', 'east', 'p9', 'north', 'west']
    const opts = { exposedMelds: 0, persona: true, wallCount: 14, selfDiscards: [], jokerSubstitutes: [] }
    const legacy = chooseDiscardIndex(hand, [], () => 0, opts)
    const forcedNone = chooseDiscardIndex(hand, [], () => 0, { ...opts, plan: null })
    expect(legacy).toBe(forcedNone)
  })
})

describe('混合策略（性格换牌）', () => {
  // 四组顺子 + p123 + p5 + east：打 east 听 p5（危险），打 p5 听 east（安全），两手都听牌、分差不大。
  const HAND: TileType[] = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9', 'p1', 'p2', 'p3', 'p5', 'east']
  const OPPONENTS: OpponentView[] = Array.from({ length: 3 }, () => ({
    discards: [],
    melds: [
      { type: 'peng', tile: 'm1', tiles: ['m1', 'm1', 'm1'] },
      { type: 'peng', tile: 's2', tiles: ['s2', 's2', 's2'] },
    ],
  }))
  const base = {
    exposedMelds: 0,
    persona: true,
    visibleTiles: [...HAND, 'p5'] as TileType[],
    publicTiles: [...HAND],
    wallCount: 20,
    opponents: OPPONENTS,
    selfDiscards: [],
    jokerSubstitutes: [],
    style: null,
    plan: QUICK_PLAN,
  }

  it('确定性随机（() => 0）永远选最优，不触发换牌', () => {
    const index = chooseDiscardIndex(HAND, [], () => 0, base)
    expect(HAND[index]).toBe('east')
  })

  it('随机数落在尾部概率区间时，在同一听牌状态的近似候选中换一张', () => {
    let calls = 0
    // 前 14 次随机数供每个候选的微小抖动使用，之后返回 0.999 触发换牌。
    const mixedRandom = () => (calls++ < HAND.length ? 0 : 0.999)
    const index = chooseDiscardIndex(HAND, [], mixedRandom, base)
    expect(calls).toBeGreaterThan(HAND.length)
    expect(HAND[index]).toBe('p5')
  })
})

describe('吃碰也受局内计划约束', () => {
  it('高威胁残局的手牌差时，防守计划不乱吃（能降向听也先过）', () => {
    const hand: TileType[] = ['m1', 'm2', 'm3', 'p1', 'p2', 'p3', 's4', 's5', 'east', 'east', 'm9', 'p9', 's9']
    const chiOptions: ChiMeld[] = [{ kind: 'sequence', tiles: ['s3', 's4', 's5'] }]
    const view = {
      hand,
      exposedMelds: 0,
      canPeng: false,
      canGang: false,
      tile: 's3' as TileType,
      from: 1,
      chiOptions,
      jokers: [],
      jokerSubstitutes: [],
      selfDiscards: [],
    }
    // 无上下文：原有逻辑降到一向听就吃。
    expect(decideClaim(view).kind).toBe('chi')
    // 高威胁、残局、手牌差：自动进入防守计划，先过。
    expect(decideClaim({
      ...view,
      wallCount: 14,
      opponents: THREATENING.map((opponent) => ({ ...opponent })),
      style: null,
    }).kind).toBe('pass')
  })

  it('同一手牌带安全威胁上下文但不构成防守（早盘/无威胁）仍会吃', () => {
    const hand: TileType[] = ['m1', 'm2', 'm3', 'p1', 'p2', 'p3', 's4', 's5', 'east', 'east', 'm9', 'p9', 's9']
    const chiOptions: ChiMeld[] = [{ kind: 'sequence', tiles: ['s3', 's4', 's5'] }]
    const decision = decideClaim({
      hand,
      exposedMelds: 0,
      canPeng: false,
      canGang: false,
      tile: 's3',
      from: 1,
      chiOptions,
      jokers: [],
      jokerSubstitutes: [],
      selfDiscards: [],
      wallCount: 60,
      opponents: [{ discards: [], melds: [] }],
      style: null,
    })
    expect(decision.kind).toBe('chi')
  })
})
