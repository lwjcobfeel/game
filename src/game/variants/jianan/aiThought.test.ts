import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Meld, TileType } from '../../core/contracts/types'
import type { ChiMeld } from './jiananRules'
import { JIANAN_RULESET } from './jiananRules'
import { decideClaim, decideTurn, type JiananClaimView, type JiananTurnView } from './jiananAi'
import type { OpponentView } from './aiRead'
import {
  composeThought,
  simpleFacts,
  thoughtDelay,
  thoughtDifficulty,
  type AiThought,
  type ThoughtFacts,
} from './aiThought'
import { clearAiThoughts, publishAiThought, seatThoughts } from './aiThoughts'
import { JiananAiController, type JiananTurnContext } from './jiananControllers'

function facts(overrides: Partial<ThoughtFacts> = {}): ThoughtFacts {
  return {
    action: 'discard',
    plan: null,
    ready: false,
    shanten: 2,
    waitKinds: 0,
    threat: 0,
    danger: 0,
    candidates: 5,
    topGap: 8,
    changedBy: null,
    wallCount: 50,
    baseDelay: 650,
    rand: () => 0,
    ...overrides,
  }
}

/** 三家都碰了两组（不同花色，不构成染手），残局高威胁。 */
const THREATENING: OpponentView[] = Array.from({ length: 3 }, () => ({
  discards: [],
  melds: [
    { type: 'peng', tile: 'm1', tiles: ['m1', 'm1', 'm1'] },
    { type: 'peng', tile: 's2', tiles: ['s2', 's2', 's2'] },
  ],
}))

/** 与 jiananAiPlan 测试同一类手牌：抢听会打中张 p8，防守改打对手现物 east。 */
const GUARD_HAND: TileType[] = ['p8', 'white', 'p8', 's9', 'p2', 'm9', 'east', 'white', 's1', 'green', 's7', 'east', 's4', 'north']
const GUARD_PUBLIC: TileType[] = [...THREATENING[0].discards, ...THREATENING[0].melds.flatMap((meld: Meld) => meld.tiles)]

function guardView(overrides: Partial<JiananTurnView> = {}): JiananTurnView {
  return {
    hand: [...GUARD_HAND],
    melds: [],
    exposedMelds: 0,
    kongBloom: false,
    jokers: [],
    jokerSubstitutes: [],
    visibleTiles: [...GUARD_HAND, ...GUARD_PUBLIC],
    publicTiles: [...GUARD_PUBLIC],
    wallCount: 10,
    opponents: THREATENING,
    selfDiscards: [],
    style: null,
    ...overrides,
  }
}

describe('思考台词只描述真实事实', () => {
  it('防守计划改了选牌 → 说「忍一手」类台词并标 alert', () => {
    const thought = composeThought(facts({ plan: 'guard', threat: 0.8, changedBy: 'guard', danger: 3 }))
    expect(thought.text).toBe('对手来势不小，这张先忍一手。')
    expect(thought.tone).toBe('alert')
  })

  it('确实听牌才说听牌；听口 3 种以上改说「口子不窄」', () => {
    const narrow = composeThought(facts({ ready: true, shanten: 0, waitKinds: 1, plan: 'quick' }))
    expect(narrow.text).toContain('听牌')
    expect(narrow.tone).toBe('happy')
    const wide = composeThought(facts({ ready: true, shanten: 0, waitKinds: 4, plan: 'quick' }))
    expect(wide.text).toContain('口子')
    // 没听牌时任何普通/危险台词都不会冒出「听牌了」
    for (const f of [
      facts({ ready: false, shanten: 1 }),
      facts({ ready: false, shanten: 3 }),
      facts({ ready: false, danger: 9 }),
      facts({ ready: false, plan: 'big', changedBy: 'big' }),
    ]) {
      expect(composeThought(f).text).not.toContain('听牌了')
    }
  })

  it('只有所选牌危险分高才会说「有点悬」；只有计划确实是 big 才提做大牌', () => {
    const risky = composeThought(facts({ danger: 9, shanten: 1 }))
    expect(risky.text).toContain('悬')
    expect(risky.tone).toBe('alert')
    const calm = composeThought(facts({ danger: 2, shanten: 1 }))
    expect(calm.text).not.toContain('悬')
    expect(composeThought(facts({ plan: 'big', shanten: 1 })).text).toContain('大')
    expect(composeThought(facts({ plan: 'quick', shanten: 3 })).text).not.toContain('大')
  })

  it('吃碰过牌不出声；胡/杠/碰/吃有对应短句', () => {
    expect(composeThought(facts({ action: 'pass', candidates: 0 })).text).toBe('')
    expect(composeThought(simpleFacts('win', 0)).text).toBeTruthy()
    expect(composeThought(simpleFacts('gang', 0)).text).toContain('杠')
    expect(composeThought(simpleFacts('peng', 0)).text).toContain('碰')
    expect(composeThought(simpleFacts('chi', 0)).text).toContain('吃')
  })
})

describe('停顿时长由真实难度决定', () => {
  it('候选越接近（topGap 小）、威胁越高停得越久；基础停顿为 0 时不停顿', () => {
    const easy = thoughtDifficulty(facts({ topGap: 16, threat: 0 }))
    const close = thoughtDifficulty(facts({ topGap: 0, threat: 0 }))
    const hard = thoughtDifficulty(facts({ topGap: 0, threat: 0.95, changedBy: 'guard', wallCount: 12 }))
    expect(close).toBeGreaterThan(easy)
    expect(hard).toBeGreaterThan(close)

    const easyDelay = thoughtDelay(facts({ topGap: 16 }), easy)
    const hardDelay = thoughtDelay(facts({ topGap: 0, threat: 0.95, changedBy: 'guard', wallCount: 12 }), hard)
    expect(hardDelay).toBeGreaterThan(easyDelay)
    expect(easyDelay).toBeGreaterThanOrEqual(650 * 0.5)
    expect(hardDelay).toBeLessThanOrEqual(650 * 2.2)
    expect(thoughtDelay(facts({ baseDelay: 0 }), hard)).toBe(0)
  })

  it('吃碰没得选时飞快；有候选但放弃时越接近门槛越慢', () => {
    const none = composeThought(facts({ action: 'pass', candidates: 0, baseDelay: 500 }))
    const close = composeThought(facts({ action: 'pass', candidates: 2, topGap: 0, baseDelay: 500 }))
    expect(none.delayMs).toBeLessThan(close.delayMs)
    expect(none.text).toBe('')
    expect(close.text).toBe('')
  })
})

describe('决策附带真实思想（emitThought）', () => {
  it('防守局面：确实改打安全张，并附带「忍一手」思想与更长停顿', () => {
    // 不开思想：返回值与原结构完全一致（没有 thought 字段）。
    const plain = decideTurn(guardView(), () => 0)
    expect(plain.kind).toBe('discard')
    expect('thought' in plain).toBe(false)
    expect(plain).toEqual({ kind: 'discard', handIndex: 6 })

    const withThought = decideTurn(guardView({ emitThought: true, baseDelay: 650 }), () => 0)
    expect(withThought.kind).toBe('discard')
    if (withThought.kind !== 'discard') return
    expect(withThought.handIndex).toBe(6)
    expect(GUARD_HAND[withThought.handIndex]).toBe('east')
    expect(withThought.thought?.plan).toBe('guard')
    expect(withThought.thought?.tone).toBe('alert')
    expect(withThought.thought?.text).toBe('对手来势不小，这张先忍一手。')
    expect(withThought.thought?.delayMs).toBeGreaterThan(650)
  })

  it('听牌局面：思想里标明已听牌', () => {
    const hand: TileType[] = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9', 'p1', 'p2', 'p3', 'p5', 'east']
    const view: JiananTurnView = {
      hand: [...hand], melds: [], exposedMelds: 0, kongBloom: false, jokers: [], jokerSubstitutes: [],
      visibleTiles: [...hand, 'p5'], publicTiles: [...hand], wallCount: 20,
      opponents: THREATENING, selfDiscards: [], style: null, emitThought: true, baseDelay: 650,
    }
    const decision = decideTurn(view, () => 0)
    expect(decision.kind).toBe('discard')
    expect(decision.thought?.text).toContain('听牌')
    expect(decision.thought?.tone).toBe('happy')
  })

  it('吃碰：过牌附带空台词（只调停顿）；吃进来说「吃」', () => {
    const chiOptions: ChiMeld[] = [{ kind: 'sequence', tiles: ['m2', 'm3', 'm4'] }]
    const base: JiananClaimView = {
      hand: ['m2', 'm3', 'm5', 'm6', 'm7', 'p1', 'p2', 'p3', 'p5', 'p6', 'p7', 's1', 's2'],
      exposedMelds: 0, canPeng: false, tile: 'm4', from: 1, canGang: false, chiOptions,
      jokers: [], jokerSubstitutes: [], visibleTiles: [], publicTiles: [], wallCount: 60,
      selfDiscards: [], opponents: [], style: null,
    }
    const accepted = decideClaim({ ...base, emitThought: true, baseDelay: 500 })
    expect(accepted.kind).toBe('chi')
    expect(accepted.thought?.text).toContain('吃')
    expect(accepted.thought?.delayMs).toBeGreaterThanOrEqual(250)

    const rejected = decideClaim({
      hand: ['m2', 'm3', 'p1', 'p5', 's2'], exposedMelds: 0, canPeng: false, tile: 'm4', from: 1,
      canGang: false, chiOptions, jokers: [], jokerSubstitutes: [], emitThought: true, baseDelay: 500,
    })
    expect(rejected.kind).toBe('pass')
    expect(rejected.thought?.text).toBe('')
    expect(rejected.thought?.delayMs).toBeGreaterThan(0)
  })
})

describe('控制器按思想停顿并发布气泡', () => {
  const guardCtx = (): JiananTurnContext => ({
    hand: [...GUARD_HAND],
    melds: [],
    exposedMelds: 0,
    kongBloom: false,
    skipDraw: false,
    isDealer: false,
    jokers: [],
    jokerSubstitutes: [],
    visibleTiles: [...GUARD_HAND, ...GUARD_PUBLIC],
    publicTiles: [...GUARD_PUBLIC],
    wallCount: 10,
    opponents: THREATENING,
    selfDiscards: [],
    ruleset: JIANAN_RULESET,
  })

  it('有 onThought 时：先发布真实思想，再按 thought.delayMs 停顿', async () => {
    const waits: number[] = []
    const published: AiThought[] = []
    const controller = new JiananAiController(
      { turn: 650, afterKong: 550, claim: 500 },
      (fn, ms) => { waits.push(ms); fn() },
      () => ({ floatScale: 1.1, dangerScale: 1, efficiencyScale: 1, valueScale: 1.1, claimBias: 0 }),
      () => ({ myScore: 900, opponentScores: [1100, 1000, 1000] }),
      (thought) => published.push(thought),
    )
    const action = await controller.requestTurn(guardCtx())
    expect(action).toEqual({ kind: 'discard', handIndex: 6 })
    expect(published).toHaveLength(1)
    expect(['对手来势不小，这张先忍一手。', '宁可慢一点，换张安全的。', '这张点炮太亏，换一张稳的。'])
      .toContain(published[0]!.text)
    expect(published[0]!.tone).toBe('alert')
    expect(published[0]!.plan).toBe('guard')
    expect(waits).toEqual([published[0]!.delayMs])
    expect(waits[0]).toBeGreaterThan(650)
  })

  it('没有 onThought（无头/测试）时：不附带思想，停顿保持原固定值', async () => {
    const waits: number[] = []
    const controller = new JiananAiController(
      { turn: 650, afterKong: 550, claim: 500 },
      (fn, ms) => { waits.push(ms); fn() },
    )
    const action = await controller.requestTurn(guardCtx())
    expect(action).toEqual({ kind: 'discard', handIndex: 6 })
    expect(waits).toEqual([650])
  })
})

describe('座位气泡存储', () => {
  afterEach(() => {
    clearAiThoughts()
    vi.useRealTimers()
  })

  it('同座位新话顶掉旧话、到期自动消失、空台词不显示', () => {
    vi.useFakeTimers()
    clearAiThoughts()
    const base: AiThought = { text: '碰！', tone: 'calm', delayMs: 100, difficulty: 0.3, plan: null, action: 'peng' }
    publishAiThought(1, base)
    publishAiThought(2, { ...base, text: '吃。' })
    publishAiThought(3, { ...base, text: '' })
    expect(seatThoughts.value[1]?.text).toBe('碰！')
    expect(seatThoughts.value[2]?.text).toBe('吃。')
    expect(seatThoughts.value[3]).toBeUndefined()

    publishAiThought(1, { ...base, text: '杠！' })
    expect(seatThoughts.value[1]?.text).toBe('杠！')

    // 显示时长 = 1500 + delayMs = 1600ms
    vi.advanceTimersByTime(1599)
    expect(seatThoughts.value[1]?.text).toBe('杠！')
    vi.advanceTimersByTime(2)
    expect(seatThoughts.value[1]).toBeUndefined()
    expect(seatThoughts.value[2]).toBeUndefined()
  })
})
