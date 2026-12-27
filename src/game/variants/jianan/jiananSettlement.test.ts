import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GamePlayer } from '../../core/contracts/types'
import { createJiananGameState } from './jiananState'
import type { JiananEndGameOptions } from './jiananState'
import { convertDeltasToYuan, winCapAmount } from '../../core/local/tableMoney'
import { createJiananSettlement } from './jiananSettlement'
import { WIN_CUE_EXIT_DURATION, WIN_CUE_LEAD_DURATION, WIN_EFFECT_DURATION, WIN_EFFECT_SOUND_DELAY, WIN_REVEAL_DURATION } from '../../core/presentation/winEffect'
import { DISCARD_WIN_EFFECT_DELAY } from '../../shared/settlement/settlementTimeline'

function player(seat: number, hand: GamePlayer['hand'] = []): GamePlayer {
  return {
    name: `P${seat}`, avatar: '', score: 1000, seat, hand,
    discards: [], melds: [], redCount: 0, drawnTileIndex: hand.length - 1,
  }
}

async function flushPromises() {
  for (let index = 0; index < 5; index += 1) await Promise.resolve()
}

function startWinEffect(scheduled: Array<{ callback: () => void; delay: number }>) {
  scheduled.find((item) => item.delay === WIN_CUE_LEAD_DURATION + WIN_CUE_EXIT_DURATION)!.callback()
}


describe('天地胡收付（每家 200 元 · 底分×200）', () => {
  const PINGHU: GamePlayer['hand'] = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's7', 's7', 's7', 'east', 'east']

  function setupSettlement() {
    const state = createJiananGameState()
    state.phase.value = 'thinking'
    state.dealer.value = 0
    state.players.push(
      player(0), player(1), player(2), player(3),
    )
    const scheduled: Array<{ callback: () => void; delay: number }> = []
    const settlement = createJiananSettlement({
      state,
      clearTimers: vi.fn(),
      later: (callback, delay) => { scheduled.push({ callback, delay }); return scheduled.length },
      playSound: vi.fn(),
      showTableAction: vi.fn(),
      structuralMeldCount: () => 0,
      getRoundLabel: () => '东一局',
    })
    return { state, scheduled, settlement }
  }

  async function runToSettled(scheduled: Array<{ callback: () => void; delay: number }>) {
    await flushPromises()
    scheduled.find((item) => item.delay === DISCARD_WIN_EFFECT_DELAY)?.callback()
    startWinEffect(scheduled)
    scheduled.find((item) => item.delay === WIN_EFFECT_DURATION)!.callback()
    scheduled.find((item) => item.delay === WIN_REVEAL_DURATION)!.callback()
    await flushPromises()
  }

  it('天胡：庄家起手胡，三家各付 200 元（底分×200），赢家实收 600 元', async () => {
    const { state, scheduled, settlement } = setupSettlement()
    state.players[0].hand = [...PINGHU]
    state.players[0].drawnTileIndex = PINGHU.length - 1

    settlement.endGame(0, { tianhu: true, selfDraw: true, winHand: [...PINGHU], winTile: 'east' })
    await runToSettled(scheduled)

    expect(state.phase.value).toBe('settled')
    expect(state.result.value).toMatchObject({
      // 原始分模式（未传 convertDeltas）：每家付底分×200 = 20000，赢家收 60000 原始分（1 元场换算即每家 200 元、共 600 元）。
      winType: 'tianhu', multiplier: 200, points: 20000, totalWon: 60000,
      details: [{ label: '天胡', multiplier: 200 }],
    })
    expect(state.players.map(({ score }) => score)).toEqual([61000, -19000, -19000, -19000])
  })

  it('地胡也要抓点炮：没有博精时连庄家首弃也不能胡，结算被拒', async () => {
    const { state, scheduled, settlement } = setupSettlement()
    // 闲家 1 听 east：10 张面子 + 单张 east。
    state.players[1].hand = PINGHU.slice(0, 13)
    state.players[1].drawnTileIndex = -1
    // 庄家 0 的首弃就是 east（地胡的来源）；闲家 1 牌河没有任何精 = 没博精。
    state.players[0].discards = ['east']

    settlement.endGame(1, { dihu: true, winTile: 'east', winHand: [...PINGHU], sourceFrom: 0 })
    await flushPromises()

    expect(state.phase.value).toBe('thinking')
    expect(state.result.value).toBeNull()
    expect(scheduled.length).toBe(0)
  })
})

describe('结算接入：推精博精倍率', () => {
  function setup(ruleset?: Parameters<typeof createJiananSettlement>[0]['ruleset']) {
    const state = createJiananGameState()
    state.phase.value = 'thinking'
    state.dealer.value = 0
    state.players.push(player(0), player(1), player(2), player(3))
    const scheduled: Array<{ callback: () => void; delay: number }> = []
    const settlement = createJiananSettlement({
      state,
      clearTimers: vi.fn(),
      later: (callback, delay) => { scheduled.push({ callback, delay }); return scheduled.length },
      playSound: vi.fn(),
      showTableAction: vi.fn(),
      structuralMeldCount: () => 0,
      getRoundLabel: () => '东一局',
      ruleset,
    })
    return { state, scheduled, settlement }
  }

  async function runToSettled(scheduled: Array<{ callback: () => void; delay: number }>) {
    await flushPromises()
    scheduled.find((item) => item.delay === DISCARD_WIN_EFFECT_DELAY)?.callback()
    startWinEffect(scheduled)
    scheduled.find((item) => item.delay === WIN_EFFECT_DURATION)!.callback()
    scheduled.find((item) => item.delay === WIN_REVEAL_DURATION)!.callback()
    await flushPromises()
  }

  it('推精：牌型得分 平胡1 × 自摸2 × 德国2 = 4，+5 底注 = 9，再 × 博精4 = 36 倍', async () => {
    const { state, scheduled, settlement } = setup()
    state.dealer.value = 0
    state.jokerTiles.value = ['m2', 'm3']
    state.wildcardTiles.value = []
    // 手牌无精（合法胡 = 德国）；牌河里留一张打出去的正精 m2 计博精 ×4。
    const hand: GamePlayer['hand'] = ['m1', 'm1', 'm1', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's7', 's8', 's9', 'east', 'east']
    state.players[1].hand = [...hand]
    state.players[1].drawnTileIndex = hand.length - 1
    state.players[1].discards = ['m2']

    settlement.endGame(1, { selfDraw: true })
    await runToSettled(scheduled)

    expect(state.phase.value).toBe('settled')
    const result = state.result.value
    // 牌型得分 = 平胡 1 × 自摸 2 × 德国 2 = 4；算完后 +5 底注 = 9；最后整体 × 博精 4 = 36 倍（两闲应付）。
    // 闲家自摸：收付表基数 = 平胡 1 × 德国 2 × 博精 4 = 8（H=800），庄付 4H=3200、两闲各付 2H=1600；
    // 德国 +5 底注 = 5 × 博精 4 × 100 = 2000 原始分固定加到每家：
    // 庄 (1×2自摸×2德国×2庄 +5)×4 = 52 元（5200）、两闲 (1×2×2+5)×4 = 36 元（3600），赢家胡牌实收 124 元（12400）。
    expect(result).toMatchObject({ multiplier: 36, totalMultiplier: 36, points: 800, totalWon: 12400 })
    expect(result?.details).toContainEqual({ label: '博精 正精1·副精0', multiplier: 4 })
    expect(result?.details).toContainEqual({ label: '德国', multiplier: 2 })
    expect(result?.details).toContainEqual({ label: '德国 +5 底注（算完倍数后加）' })
    // 精分：赢家牌河 1 张正精 = 2 分；全场仅赢家有精 → 霸王 ×2，每家付 4 分 = 400：
    // 赢家 +12 底分（1200），三家各 -4 底分（-400）。
    expect(state.players.map(({ score }) => score)).toEqual([-4600, 14600, -3000, -3000])
    expect(result?.scoreBreakdown?.map(({ cardDelta, jingDelta }) => [cardDelta, jingDelta])).toEqual([
      [-5200, -400],
      [12400, 1200],
      [-3600, -400],
      [-3600, -400],
    ])
  })

  it('点炮兜底：手牌无精但没博精不允许点炮；牌河有精（博精）才放行', async () => {
    const { state, scheduled, settlement } = setup()
    state.dealer.value = 0
    state.jokerTiles.value = ['m2', 'm3']
    state.wildcardTiles.value = []
    // 13 张无精手牌，听 east（单吊将）。
    const hand: GamePlayer['hand'] = ['m1', 'm1', 'm1', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's7', 's8', 's9', 'east']
    state.players[1].hand = [...hand]
    state.players[1].drawnTileIndex = -1

    // 没博精：结算入口直接拒绝（即使牌型是无精德国）。
    settlement.endGame(1, { winTile: 'east', winHand: [...hand, 'east'], sourceFrom: 0 })
    await flushPromises()
    expect(state.phase.value).toBe('thinking')
    expect(state.result.value).toBeNull()

    // 抢杠同样要求博精：没博精也拒绝。
    settlement.endGame(1, {
      robbedKong: true, robbedKongPlayerIndex: 3, winTile: 'east', winHand: [...hand, 'east'], sourceFrom: 3,
    })
    await flushPromises()
    expect(state.phase.value).toBe('thinking')
    expect(state.result.value).toBeNull()

    // 牌河里有打出去的正精 m2 = 已博精：点炮放行。
    state.players[1].discards = ['m2']
    settlement.endGame(1, { winTile: 'east', winHand: [...hand, 'east'], sourceFrom: 0 })
    await runToSettled(scheduled)
    expect(state.phase.value).toBe('settled')
    expect(state.result.value).not.toBeNull()
  })

  it('推精：打出去留在牌河的精计入打出者精分（荒庄也结算）', async () => {
    const { state, settlement } = setup()
    state.jokerTiles.value = ['m2', 'm3']
    state.wildcardTiles.value = []
    // 四家手牌都放普通牌，只有牌河里有精：0 家打出 1 张正精，2 家打出 1 张副精。
    state.players.forEach((item, index) => { item.hand = index === 0 ? ['m1', 'm1'] : ['p1', 'p1'] })
    state.players[0].discards = ['m2']
    state.players[2].discards = ['m3']
    // 另一家的牌河里放着已被吃/碰/杠拿走的正精不会出现（拿走后从 discards 移除）——这里只留未被拿走的。
    settlement.endDraw()
    await flushPromises()
    const result = state.result.value
    // 两家都有精（0 家正精、2 家副精）→ 不触发霸王精，按普通精分结算：
    // 0 家：正精 1 张 = 2 分，每家付 2 分；应收 6、同时付 2 家的 1 → 净 +5 精分。
    // 2 家：副精 1 张 = 1 分，每家付 1 分；应收 3、同时付 0 家的 2 → 净 +1 精分。
    // 1、3 家各付 2+1=3 精分。1 精分 = 1 个底分（100 原始分）：+5 分 = +500，-3 分 = -300，+1 分 = +100。
    expect(state.players.map(({ score }) => score)).toEqual([1500, 700, 1100, 700])
    expect(result?.scoreBreakdown?.[0]).toMatchObject({
      cardDelta: 0,
      jingDelta: 500,
      jing: { mainCount: 1, viceCount: 0, jingScore: 2, perPayer: 2, soleHolder: false, chongGuan: false },
    })
    expect(result?.scoreBreakdown?.[2]).toMatchObject({
      cardDelta: 0,
      jingDelta: 100,
      jing: { mainCount: 0, viceCount: 1, jingScore: 1, perPayer: 1, soleHolder: false },
    })
    expect(result?.details?.some((item) => item.label.includes('正精1·副精0'))).toBe(true)
    expect(result?.details?.some((item) => item.label.includes('正精0·副精1'))).toBe(true)
  })

  it('手牌有精非精还原：即使牌河飘过精也不能自摸胡牌', async () => {
    const { state, scheduled, settlement } = setup()
    state.dealer.value = 0
    state.jokerTiles.value = ['m5', 'm6']
    state.wildcardTiles.value = []
    // 4 面子 + 单吊精 m5，摸到 p9 靠精 m5 当万能牌成将（非精还原）。
    const hand: GamePlayer['hand'] = [
      'm1', 'm2', 'm3', 's1', 's2', 's3', 'p1', 'p2', 'p3',
      'east', 'east', 'east', 'm5', 'p9',
    ]
    state.players[1].hand = [...hand]
    state.players[1].drawnTileIndex = hand.length - 1
    // 牌河里留着打出去的副精 m6（已博精）也不解锁胡牌。
    state.players[1].discards = ['m6']

    settlement.endGame(1, { selfDraw: true })
    await flushPromises()

    expect(state.phase.value).toBe('thinking')
    expect(state.result.value).toBeNull()
    expect(scheduled.length).toBe(0)
  })
})

describe('精分按底分计入金额与每家「牌 / 精」拆分', () => {
  function setupMoney(baseAmount: number) {
    const state = createJiananGameState()
    state.phase.value = 'thinking'
    state.dealer.value = 0
    state.players.push(player(0), player(1), player(2), player(3))
    const scheduled: Array<{ callback: () => void; delay: number }> = []
    const settlement = createJiananSettlement({
      state,
      clearTimers: vi.fn(),
      later: (callback, delay) => { scheduled.push({ callback, delay }); return scheduled.length },
      playSound: vi.fn(),
      showTableAction: vi.fn(),
      structuralMeldCount: () => 0,
      getRoundLabel: () => '东一局',
      convertDeltas: (deltas) => convertDeltasToYuan(deltas, baseAmount, 100),
      getWinCap: () => winCapAmount(),
    })
    return { state, scheduled, settlement }
  }

  async function runToSettled(scheduled: Array<{ callback: () => void; delay: number }>) {
    await flushPromises()
    scheduled.find((item) => item.delay === DISCARD_WIN_EFFECT_DELAY)?.callback()
    startWinEffect(scheduled)
    scheduled.find((item) => item.delay === WIN_EFFECT_DURATION)!.callback()
    scheduled.find((item) => item.delay === WIN_REVEAL_DURATION)!.callback()
    await flushPromises()
  }

  it('底注 1 元荒庄：1 精分 = 1 个底分真实入账，并给出每家牌/精拆分', async () => {
    const { state, settlement } = setupMoney(1)
    state.jokerTiles.value = ['m2', 'm3']
    state.players.forEach((item, index) => {
      item.hand = ['p1', 'p1']
      item.discards = index === 0 ? ['m2'] : index === 2 ? ['m3'] : []
    })
    settlement.endDraw()
    await flushPromises()

    // 0 家正精 1 张（2 分）+ 5 元；2 家副精 1 张（1 分）+ 1 元；
    // 两家都有精，不触发霸王精，1、3 家各付 2+1=3 分即 -3 元。四家合计仍为 0。
    expect(state.players.map(({ score }) => score)).toEqual([1005, 997, 1001, 997])
    const result = state.result.value
    expect(result?.scoreBreakdown?.map(({ playerIndex, cardDelta, jingDelta }) => ({ playerIndex, cardDelta, jingDelta }))).toEqual([
      { playerIndex: 0, cardDelta: 0, jingDelta: 5 },
      { playerIndex: 1, cardDelta: 0, jingDelta: -3 },
      { playerIndex: 2, cardDelta: 0, jingDelta: 1 },
      { playerIndex: 3, cardDelta: 0, jingDelta: -3 },
    ])
    expect(result?.scoreBreakdown?.[0].jing).toMatchObject({
      mainCount: 1, viceCount: 0, jingScore: 2, perPayer: 2, soleHolder: false, chongGuan: false,
    })
    expect(result?.scoreBreakdown?.[2].jing).toMatchObject({
      mainCount: 0, viceCount: 1, jingScore: 1, perPayer: 1, soleHolder: false,
    })
  })

  it('底注 1 元胡牌：另外三家每家胡牌最多出 300 元，精分照常另算，牌 + 精 = 总输赢', async () => {
    const { state, scheduled, settlement } = setupMoney(1)
    state.jokerTiles.value = ['m2', 'm3']
    state.wildcardTiles.value = []
    const hand: GamePlayer['hand'] = [
      'm1', 'm1', 'm1', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4',
      's7', 's8', 's9', 'east', 'east',
    ]
    state.players[1].hand = [...hand]
    state.players[1].drawnTileIndex = hand.length - 1
    // 牌河 3 张正精（博精 ×64）：牌型得分 平胡1 × 自摸2 × 德国2 = 4，+5 底注 = 9，× 博精 64 = 576 倍；
    // 闲家自摸：原本庄家要付 1152 元、两闲各付 576 元，三家全超 300 封顶。
    state.players[1].discards = ['m2', 'm2', 'm2']

    settlement.endGame(1, { selfDraw: true })
    await runToSettled(scheduled)

    // 胡牌封顶（每家最多出 300）：另外三家各自封到 300，赢家胡牌实收 +900。
    // 精分不封顶：赢家牌河 3 张正精 = 6 分（冲关 6×(6−3)=18），霸王 ×2 → 每家 36 元，赢家 +108 元，三家各 -36 元。
    expect(state.players.map(({ score }) => score)).toEqual([664, 2008, 664, 664])
    const result = state.result.value
    expect(result?.totalWon).toBe(900)
    expect(result?.scoreBreakdown?.map(({ cardDelta, jingDelta }) => [cardDelta, jingDelta])).toEqual([
      [-300, -36],
      [900, 108],
      [-300, -36],
      [-300, -36],
    ])
    expect(result?.details).toContainEqual({ label: '胡牌封顶（每家最多出 300 元）' })
    // 三家胡牌应付（1152/576/576）都超过 300，全部被打爆，结算面板各加「爆」标记。
    expect(result?.winCappedPlayerIndexes).toEqual([0, 2, 3])
    for (const entry of result?.scoreChanges ?? []) {
      const part = result?.scoreBreakdown?.find((item) => item.playerIndex === entry.playerIndex)
      expect((part?.cardDelta ?? 0) + (part?.jingDelta ?? 0)).toBe(entry.delta)
    }
  })

  it('带精自摸：至少一家按胡牌项封顶 300 时允许胡，未封顶仍拒绝', async () => {
    const { state, scheduled, settlement } = setupMoney(1)
    state.jokerTiles.value = ['m2', 'm3']
    state.wildcardTiles.value = []
    // 七星十三烂（4 番）缺一张，用副精 m3 当万能牌补（带精非德国）。
    const hand: GamePlayer['hand'] = [
      'east', 'south', 'west', 'north', 'red', 'green', 'white',
      'm1', 'm3', 'm7', 'p2', 'p5', 'p8', 's1',
    ]
    state.players[1].hand = [...hand]
    state.players[1].drawnTileIndex = hand.length - 1
    // 牌河 2 正精 + 1 副精（博精 ×32）：七星 4 番 × 32 = 128 底。
    // 闲家自摸原本庄家付 512、两闲各付 256；庄家封顶 300，两闲不封顶 → 胡牌项 300/812/256/256。
    state.players[1].discards = ['m2', 'm2', 'm3']

    settlement.endGame(1, { selfDraw: true })
    await runToSettled(scheduled)

    // 精分不封顶：赢家正精 2 张（牌河）+ 副精 2 张（手牌 1 + 牌河 1）= 6 分，冲关 18 × 霸王 2 = 每家 36 元（赢家 +108，三家各 -36）。
    expect(state.players.map(({ score }) => score)).toEqual([664, 1920, 708, 708])
    const result = state.result.value
    expect(result).toMatchObject({ totalWon: 812, multiplier: 256, points: 12800 })
    expect(result?.scoreBreakdown?.map(({ cardDelta, jingDelta }) => [cardDelta, jingDelta])).toEqual([
      [-300, -36],
      [812, 108],
      [-256, -36],
      [-256, -36],
    ])
    expect(result?.details).toContainEqual({ label: '胡牌封顶（每家最多出 300 元）' })
    // 只有庄家原本应付 512 超过 300 被打爆；两闲各 256 未封顶，不标「爆」。
    expect(result?.winCappedPlayerIndexes).toEqual([0])
    expect(result?.details?.some((item) => item.label === '德国')).toBe(false)
  })

  it('带精自摸未触发封顶（博精只有 1 张正精）：仍拒绝，不进入结算', async () => {
    const { state, scheduled, settlement } = setupMoney(1)
    state.jokerTiles.value = ['m2', 'm3']
    state.wildcardTiles.value = []
    const hand: GamePlayer['hand'] = [
      'east', 'south', 'west', 'north', 'red', 'green', 'white',
      'm1', 'm3', 'm7', 'p2', 'p5', 'p8', 's1',
    ]
    state.players[1].hand = [...hand]
    state.players[1].drawnTileIndex = hand.length - 1
    // 博精 ×4：七星 4 番 × 4 = 16 底，闲家自摸庄家付 64、两闲各付 32，没人到 300。
    state.players[1].discards = ['m2']

    settlement.endGame(1, { selfDraw: true })
    await flushPromises()

    expect(state.phase.value).toBe('thinking')
    expect(state.result.value).toBeNull()
    expect(scheduled.length).toBe(0)
  })
})
