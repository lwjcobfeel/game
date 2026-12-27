import { describe, expect, it, vi } from 'vitest'
import type { ActionContext } from '../../core/rules/actions'
import type { GamePlayer, TileType } from '../../core/contracts/types'
import type { JiananController } from './jiananControllers'
import { canWinOnDiscard, tuijingPatternOptions } from './jiananRules'
import { createJiananGameState, type JiananEndGameOptions } from './jiananState'
import { createJiananTurnOrchestrator } from './jiananTurnOrchestrator'
import { convertDeltasToYuan } from '../../core/local/tableMoney'

function player(seat: number, hand: TileType[] = [], discards: TileType[] = []): GamePlayer {
  return {
    name: `player-${seat}`,
    avatar: '',
    score: 2000,
    seat,
    hand,
    discards,
    melds: [],
    redCount: 0,
    drawnTileIndex: -1,
  }
}

function createOrchestrator() {
  const state = createJiananGameState()
  state.players.push(
    player(0, ['m5', 'm6', 'p1']),
    player(1),
    player(2),
    player(3, [], ['m4']),
  )
  const tableContext: ActionContext = {
    players: state.players,
    currentPlayer: state.currentPlayer,
    showTableAction: vi.fn(),
    showScoreFlow: vi.fn(),
    playSound: vi.fn(),
  }
  const controllers = Array.from({ length: 4 }, () => ({})) as JiananController[]
  const orchestrator = createJiananTurnOrchestrator({
    state,
    controllers,
    tableContext,
    structuralMeldCount: () => 0,
    drawFor: async () => true,
    performConcealedKong: async () => {},
    declareAddedKong: () => {},
    settleAddedKong: () => undefined,
    discardTile: () => undefined,
    endDraw: () => undefined,
    endGame: () => undefined,
    announce: () => {},
    later: () => 0,
  })
  return { state, orchestrator }
}

describe('吉安麻将吃牌副露', () => {
  it('保留上家实际打出的牌作为吃副露的 meld.tile', () => {
    const { state, orchestrator } = createOrchestrator()
    const meld = { kind: 'sequence' as const, tiles: ['m4', 'm5', 'm6'] as TileType[] }

    orchestrator.performChi(0, meld, 'm4', 3)

    expect(state.players[3].discards).toEqual([])
    expect(state.players[0].melds).toEqual([{
      type: 'chi',
      tile: 'm4',
      from: 3,
      tiles: ['m4', 'm5', 'm6'],
    }])
  })

  it('可胡且同时可碰杠吃时合并询问，并在胡牌优先级确认后执行所选动作', async () => {
    const { state } = createOrchestrator()
    state.players[0].hand = [
      'm5', 'm5', 'm5', 'm3', 'm3', 'm4', 'm4',
      'm6', 'm6', 'p1', 'p1', 's1', 's1',
    ]
    state.players[3].discards = ['m5']
    state.players[0].discards = ['white']
    state.jokerTiles.value = ['white']
    let responseContext: Parameters<JiananController['requestDiscardHu']>[0] | null = null
    const responseController: JiananController = {
      requestTurn: async () => ({ kind: 'discard', handIndex: 0 }),
      requestDiscardHu: async (context) => {
        responseContext = context
        return { kind: 'peng' }
      },
      requestClaim: async () => ({ kind: 'pass' }),
      requestChi: async () => ({ kind: 'pass' }),
      requestRobKong: async () => 'pass',
    }
    // createOrchestrator controllers are replaceable through their shared array only before construction,
    // so build a fresh orchestrator with the response-aware controller.
    const tableContext: ActionContext = {
      players: state.players,
      currentPlayer: state.currentPlayer,
      showTableAction: vi.fn(),
      showScoreFlow: vi.fn(),
      playSound: vi.fn(),
    }
    const controllers = [responseController, responseController, responseController, responseController]
    const responseOrchestrator = createJiananTurnOrchestrator({
      state, controllers, tableContext,
      structuralMeldCount: () => 0,
      drawFor: async () => true,
      performConcealedKong: async () => {},
      declareAddedKong: () => {},
      settleAddedKong: () => undefined,
      discardTile: () => undefined,
      endDraw: () => undefined,
      endGame: () => undefined,
      announce: () => {},
      later: (callback) => { callback(); return 0 },
    })

    responseOrchestrator.routeDiscard(3, 'm5')
    await Promise.resolve()
    await Promise.resolve()

    expect(responseContext).toMatchObject({ canPeng: true, canGang: true })
    expect(responseContext?.chiOptions).toHaveLength(2)
    expect(state.players[0].melds).toContainEqual({
      type: 'peng', tile: 'm5', from: 3, tiles: ['m5', 'm5', 'm5'],
    })
  })

  it('精牌弃出后不能被碰（也不能被吃），直接过给下家', async () => {
    const state = createJiananGameState()
    state.players.push(
      player(0, ['m4', 'm4', 'p1']),
      player(1),
      player(2),
      player(3, [], ['m4']),
    )
    state.jokerTiles.value = ['m4']
    let claimCalls = 0
    const responseController: JiananController = {
      requestTurn: async () => ({ kind: 'discard', handIndex: 0 }),
      requestDiscardHu: async () => ({ kind: 'pass' }),
      requestClaim: async () => { claimCalls += 1; return { kind: 'peng' } },
      requestChi: async () => ({ kind: 'pass' }),
      requestRobKong: async () => 'pass',
    }
    const controllers = [responseController, responseController, responseController, responseController]
    const tableContext: ActionContext = {
      players: state.players,
      currentPlayer: state.currentPlayer,
      showTableAction: vi.fn(),
      showScoreFlow: vi.fn(),
      playSound: vi.fn(),
    }
    const orchestrator = createJiananTurnOrchestrator({
      state, controllers, tableContext,
      structuralMeldCount: () => 0,
      drawFor: async () => true,
      performConcealedKong: async () => {},
      declareAddedKong: () => {},
      settleAddedKong: () => undefined,
      discardTile: () => undefined,
      endDraw: () => undefined,
      endGame: () => undefined,
      announce: () => {},
      later: () => 0,
    })

    orchestrator.routeDiscard(3, 'm4')
    await Promise.resolve()
    await Promise.resolve()

    expect(claimCalls).toBe(0)
    expect(state.players[0].melds).toEqual([])
  })

  it('不能胡但能吃时，弃牌下家收到吃候选而不是仅显示碰', async () => {
    const state = createJiananGameState()
    state.players.push(
      player(0, ['m8', 'm9', 'p1']),
      player(1),
      player(2),
      player(3, [], ['m7']),
    )
    let claimContext: Parameters<JiananController['requestClaim']>[0] | null = null
    const responseController: JiananController = {
      requestTurn: async () => ({ kind: 'discard', handIndex: 0 }),
      requestDiscardHu: async () => ({ kind: 'pass' }),
      requestClaim: async (context) => {
        claimContext = context
        return { kind: 'pass' }
      },
      requestChi: async () => ({ kind: 'pass' }),
      requestRobKong: async () => 'pass',
    }
    const controllers = [responseController, responseController, responseController, responseController]
    const tableContext: ActionContext = {
      players: state.players,
      currentPlayer: state.currentPlayer,
      showTableAction: vi.fn(),
      showScoreFlow: vi.fn(),
      playSound: vi.fn(),
    }
    const orchestrator = createJiananTurnOrchestrator({
      state, controllers, tableContext,
      structuralMeldCount: () => 0,
      drawFor: async () => true,
      performConcealedKong: async () => {},
      declareAddedKong: () => {},
      settleAddedKong: () => undefined,
      discardTile: () => undefined,
      endDraw: () => undefined,
      endGame: () => undefined,
      announce: () => {},
      later: () => 0,
    })

    orchestrator.routeDiscard(3, 'm7')
    await Promise.resolve()
    await Promise.resolve()

    expect(claimContext).toMatchObject({ canPeng: false, canGang: false })
    expect(claimContext?.chiOptions).toEqual([
      { kind: 'sequence', tiles: ['m7', 'm8', 'm9'] },
    ])
  })
  it('全局优先级：杠 > 碰 > 吃（远家杠优先于近家碰，近家碰优先于吃）', async () => {
    const state = createJiananGameState()
    state.players.push(
      player(0, ['m5', 'm5', 'p1']),       // 下家（距离1）：能碰
      player(1, ['m3', 'm4', 'p9']),       // 距离2：能吃 m3+m4+m5
      player(2, ['m5', 'm5', 'm5', 'p9']), // 距离3：能明杠
      player(3, [], ['m5']),               // 弃牌者
    )
    state.jokerTiles.value = ['white']
    const claimCalls: number[] = []
    const controllerFor = (index: number): JiananController => ({
      requestTurn: async () => ({ kind: 'discard', handIndex: 0 }),
      requestDiscardHu: async () => ({ kind: 'pass' }),
      requestClaim: async () => {
        claimCalls.push(index)
        return index === 2 ? { kind: 'gang' } : index === 0 ? { kind: 'peng' } : { kind: 'pass' }
      },
      requestChi: async () => ({ kind: 'pass' }),
      requestRobKong: async () => 'pass',
    })
    const tableContext: ActionContext = {
      players: state.players,
      currentPlayer: state.currentPlayer,
      showTableAction: vi.fn(),
      showScoreFlow: vi.fn(),
      playSound: vi.fn(),
    }
    const orchestrator = createJiananTurnOrchestrator({
      state,
      controllers: [controllerFor(0), controllerFor(1), controllerFor(2), controllerFor(3)],
      tableContext,
      structuralMeldCount: () => 0,
      drawFor: async () => true,
      performConcealedKong: async () => {},
      declareAddedKong: () => {},
      settleAddedKong: () => undefined,
      discardTile: () => undefined,
      endDraw: () => undefined,
      endGame: () => undefined,
      announce: () => {},
      later: () => 0,
    })

    orchestrator.routeDiscard(3, 'm5')
    await Promise.resolve()
    await Promise.resolve()

    // 远家（座位2）杠优先：只有它被询问并完成杠，近家碰/吃玩家未被问到。
    expect(claimCalls).toEqual([2])
    expect(state.players[2].melds).toContainEqual({
      type: 'gang', tile: 'm5', from: 3, tiles: ['m5', 'm5', 'm5', 'm5'],
    })
    expect(state.players[0].melds).toEqual([])
  })

  it('AI 策略上下文只提供牌河和明牌，不包含其他玩家暗手', async () => {
    const state = createJiananGameState()
    state.players.push(
      player(0, ['m8', 'm9', 'p1']),
      player(1, ['s9']),
      player(2, ['p9']),
      player(3, [], ['m7']),
    )
    let claimContext: Parameters<JiananController['requestClaim']>[0] | null = null
    const responseController: JiananController = {
      requestTurn: async () => ({ kind: 'discard', handIndex: 0 }),
      requestDiscardHu: async () => ({ kind: 'pass' }),
      requestClaim: async (context) => {
        claimContext = context
        return { kind: 'pass' }
      },
      requestChi: async () => ({ kind: 'pass' }),
      requestRobKong: async () => 'pass',
    }
    const tableContext: ActionContext = {
      players: state.players,
      currentPlayer: state.currentPlayer,
      showTableAction: vi.fn(),
      showScoreFlow: vi.fn(),
      playSound: vi.fn(),
    }
    const orchestrator = createJiananTurnOrchestrator({
      state,
      controllers: [responseController, responseController, responseController, responseController],
      tableContext,
      structuralMeldCount: () => 0,
      drawFor: async () => true,
      performConcealedKong: async () => {},
      declareAddedKong: () => {},
      settleAddedKong: () => undefined,
      discardTile: () => undefined,
      endDraw: () => undefined,
      endGame: () => undefined,
      announce: () => {},
      later: () => 0,
    })

    orchestrator.routeDiscard(3, 'm7')
    await Promise.resolve()
    await Promise.resolve()

    expect(claimContext?.publicTiles).toEqual(['m7'])
    expect(claimContext?.publicTiles).not.toContain('s9')
    expect(claimContext?.publicTiles).not.toContain('p9')
  })
})

// 听任意只能自摸（2026-10 规则）：全听口（单吊精）时引擎不提供点炮胡与抢杠询问。
describe('吉安麻将听任意仅自摸', () => {
  // 4 面子 + 单吊精 m5（翻精 m5 → 精为 m5/m6）：补任意牌都成胡 → 听任意。
  const ANY_WAIT: TileType[] = [
    'm1', 'm2', 'm3', 's1', 's2', 's3', 'p1', 'p2', 'p3',
    'east', 'east', 'east', 'm5',
  ]
  const PLAIN_TENPAI: TileType[] = [
    'm1', 'm2', 'm3', 's1', 's2', 's3', 'p1', 'p2', 'p3',
    'east', 'east', 'east', 's7',
  ]

  function rig(hand: TileType[], hooks: {
    onHu?: () => void
    onRob?: () => void
    endGame?: () => void
    declareAddedKong?: () => void
  } = {}) {
    const state = createJiananGameState()
    state.players.push(
      // 本家牌河里已打出正精 m5（博精），满足点炮/抢杠的博精前提。
      player(0, [...hand], ['m5']),
      player(1),
      player(2),
      player(3, [], ['s7']),
    )
    state.jokerTiles.value = ['m5', 'm6']
    state.wildcardTiles.value = []
    const controller: JiananController = {
      requestTurn: async () => ({ kind: 'discard', handIndex: 0 }),
      requestDiscardHu: async () => { hooks.onHu?.(); return { kind: 'win' } },
      requestClaim: async () => ({ kind: 'pass' }),
      requestChi: async () => ({ kind: 'pass' }),
      requestRobKong: async () => { hooks.onRob?.(); return 'win' },
    }
    const tableContext: ActionContext = {
      players: state.players,
      currentPlayer: state.currentPlayer,
      showTableAction: vi.fn(),
      showScoreFlow: vi.fn(),
      playSound: vi.fn(),
    }
    const orchestrator = createJiananTurnOrchestrator({
      state,
      controllers: [controller, controller, controller, controller],
      tableContext,
      structuralMeldCount: () => 0,
      drawFor: async () => true,
      performConcealedKong: async () => {},
      declareAddedKong: () => { hooks.declareAddedKong?.() },
      settleAddedKong: () => undefined,
      discardTile: () => undefined,
      endDraw: () => undefined,
      endGame: () => { hooks.endGame?.() },
      announce: () => {},
      // 抢杠询问经 later 调度：立即执行回调（与本文件既有响应测试同法）。
      later: (callback) => { callback(); return 0 },
    })
    return { state, orchestrator }
  }

  it('听任意：弃牌补进成胡也不询问吃胡', async () => {
    let huAsked = false
    const { orchestrator } = rig(ANY_WAIT, { onHu: () => { huAsked = true } })
    orchestrator.routeDiscard(3, 's7')
    await Promise.resolve()
    await Promise.resolve()
    expect(huAsked).toBe(false)
  })

  it('普通单骑听：点炮胡照常询问并结算', async () => {
    let huAsked = false
    let settled = false
    const { orchestrator } = rig(PLAIN_TENPAI, {
      onHu: () => { huAsked = true },
      endGame: () => { settled = true },
    })
    orchestrator.routeDiscard(3, 's7')
    await Promise.resolve()
    await Promise.resolve()
    expect(huAsked).toBe(true)
    expect(settled).toBe(true)
  })

  it('听任意：补杠不产生抢杠询问，直接走补杠结算', () => {
    let robAsked = false
    let declared = false
    const { orchestrator } = rig(ANY_WAIT, {
      onRob: () => { robAsked = true },
      declareAddedKong: () => { declared = true },
    })
    orchestrator.requestAddedKong(3, 0, 's7')
    expect(declared).toBe(true)
    expect(robAsked).toBe(false)
  })

  it('普通单骑听：抢杠询问照常', () => {
    let robAsked = false
    const { orchestrator } = rig(PLAIN_TENPAI, { onRob: () => { robAsked = true } })
    orchestrator.requestAddedKong(3, 0, 's7')
    expect(robAsked).toBe(true)
  })

  // 点炮/抢杠只允许手牌一张精都没有（无精德国）：手上有精时，哪怕精还原成胡也不能抓点炮。
  it('手牌有精的精还原牌型：点炮不询问也不结算', async () => {
    // 正精 m5、副精 m6 都在 m456 顺子里按原牌面使用（精还原）；单吊 east，点炮 east 成平胡。
    const RESTORED_WITH_JOKER: TileType[] = [
      'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p1', 'p2', 'p3', 's1', 's2', 's3', 'east',
    ]
    // 底层推精牌型本身允许点炮，新规则额外拦截「手牌有精」的抓炮。
    expect(canWinOnDiscard(RESTORED_WITH_JOKER, 'east', 0, ['m5', 'm6'], [], [], tuijingPatternOptions(0))).toBe(true)
    let huAsked = false
    let settled = false
    const { orchestrator } = rig(RESTORED_WITH_JOKER, {
      onHu: () => { huAsked = true },
      endGame: () => { settled = true },
    })
    orchestrator.routeDiscard(3, 'east')
    await Promise.resolve()
    await Promise.resolve()
    expect(huAsked).toBe(false)
    expect(settled).toBe(false)
  })

  it('无精但没博精：点炮不询问也不结算，只能自摸', async () => {
    let huAsked = false
    let settled = false
    const { state, orchestrator } = rig(PLAIN_TENPAI, {
      onHu: () => { huAsked = true },
      endGame: () => { settled = true },
    })
    state.players[0].discards = []
    orchestrator.routeDiscard(3, 's7')
    await Promise.resolve()
    await Promise.resolve()
    expect(huAsked).toBe(false)
    expect(settled).toBe(false)
  })

  it('无精且已博精（副精）：点炮照常询问并结算', async () => {
    let huAsked = false
    let settled = false
    const { state, orchestrator } = rig(PLAIN_TENPAI, {
      onHu: () => { huAsked = true },
      endGame: () => { settled = true },
    })
    state.players[0].discards = ['m6']
    orchestrator.routeDiscard(3, 's7')
    await Promise.resolve()
    await Promise.resolve()
    expect(huAsked).toBe(true)
    expect(settled).toBe(true)
  })

  it('无精但没博精：抢杠也不询问', () => {
    let robAsked = false
    const { state, orchestrator } = rig(PLAIN_TENPAI, { onRob: () => { robAsked = true } })
    state.players[0].discards = []
    orchestrator.requestAddedKong(3, 0, 's7')
    expect(robAsked).toBe(false)
  })
})

describe('推精过手：失碰 / 漏胡', () => {
  function buildRig(hand: TileType[], hooks: {
    onDiscardHu?: () => void
    onClaim?: () => void
  } = {}) {
    const state = createJiananGameState()
    state.players.push(
      player(0, [...hand]),
      player(1),
      player(2),
      player(3),
    )
    state.wall.value = ['m9']
    const controller: JiananController = {
      requestTurn: async () => ({ kind: 'discard', handIndex: 0 }),
      requestDiscardHu: async () => { hooks.onDiscardHu?.(); return { kind: 'pass' } },
      requestClaim: async () => { hooks.onClaim?.(); return { kind: 'pass' } },
      requestChi: async () => ({ kind: 'pass' }),
      requestRobKong: async () => 'pass',
    }
    const tableContext: ActionContext = {
      players: state.players,
      currentPlayer: state.currentPlayer,
      showTableAction: vi.fn(),
      showScoreFlow: vi.fn(),
      playSound: vi.fn(),
    }
    const orchestrator = createJiananTurnOrchestrator({
      state,
      controllers: [controller, controller, controller, controller],
      tableContext,
      structuralMeldCount: () => 0,
      drawFor: async () => true,
      performConcealedKong: async () => {},
      declareAddedKong: () => {},
      settleAddedKong: () => undefined,
      discardTile: () => undefined,
      endDraw: () => undefined,
      endGame: () => undefined,
      announce: () => {},
      // 不自动推进回合：手动调用 routeDiscard / beginTurn 精确控制过手时机。
      later: () => 0,
    })
    return { state, orchestrator }
  }

  async function flushTicks() {
    for (let index = 0; index < 6; index += 1) await Promise.resolve()
  }

  it('失碰：能碰却放过，自己下次回合前不能再碰别家的弃牌；回合开始后清零', async () => {
    let claimCalls = 0
    // 两张 m5 可碰，但补入第三张 m5 也不成胡（无将），确保只走碰询问。
    const { state, orchestrator } = buildRig(
      ['m5', 'm5', 'm1', 'm2', 'm3', 'p1', 'p2', 'p3', 's1', 's2', 's3', 'east', 'south'],
      { onClaim: () => { claimCalls += 1 } },
    )
    state.jokerTiles.value = []
    state.wildcardTiles.value = []

    orchestrator.routeDiscard(2, 'm5')
    await flushTicks()
    expect(claimCalls).toBe(1)

    // 还没轮到本家回合：别家再打 m5，不再询问碰。
    orchestrator.routeDiscard(3, 'm5')
    await flushTicks()
    expect(claimCalls).toBe(1)

    // 本家回合开始（摸牌/吃碰杠接手）→ 过手清零，可以再碰。
    await orchestrator.beginTurn(0)
    await flushTicks()
    orchestrator.routeDiscard(3, 'm5')
    await flushTicks()
    expect(claimCalls).toBe(2)
  })

  it('漏胡：能胡却放过，过手前胡分没增加（同分）不能再胡；自己回合开始后清零', async () => {
    let huCalls = 0
    // 无精德国：m4/m7 都成平胡，胡分相同（都是 4 番）。
    const { state, orchestrator } = buildRig(
      ['m1', 'm2', 'm3', 'p1', 'p2', 'p3', 's1', 's2', 's3', 'east', 'east', 'm5', 'm6'],
      { onDiscardHu: () => { huCalls += 1 } },
    )
    // 推精下点炮要求已博精：本家牌河有打出的精牌，且手牌不含这两张精。
    state.jokerTiles.value = ['white', 'green']
    state.wildcardTiles.value = []
    state.players[0].discards = ['white']

    orchestrator.routeDiscard(2, 'm4')
    await flushTicks()
    expect(huCalls).toBe(1)
    // 同分 m7：胡分没有增加 → 过手前不能再胡（连询问都不发起）。
    orchestrator.routeDiscard(3, 'm7')
    await flushTicks()
    expect(huCalls).toBe(1)

    // 自己回合开始 → 清零后可再次胡。
    await orchestrator.beginTurn(0)
    await flushTicks()
    orchestrator.routeDiscard(3, 'm7')
    await flushTicks()
    expect(huCalls).toBe(2)
  })

  it('手牌有精非精还原：宣布自摸胡会被拒绝并强制弃牌，不进入结算', async () => {
    const hand: TileType[] = [
      'm1', 'm2', 'm3', 's1', 's2', 's3', 'p1', 'p2', 'p3',
      'east', 'east', 'east', 'm5', 'p9',
    ]
    const state = createJiananGameState()
    state.players.push(
      player(0, [...hand]),
      player(1),
      player(2),
      player(3),
    )
    state.phase.value = 'thinking'
    state.players[0].discards = ['m6']
    state.jokerTiles.value = ['m5', 'm6']
    state.wildcardTiles.value = []
    state.wall.value = ['m9']
    let captured: JiananEndGameOptions | undefined
    const discardTile = vi.fn()
    const controller: JiananController = {
      requestTurn: async () => ({ kind: 'win' }),
      requestDiscardHu: async () => ({ kind: 'pass' }),
      requestClaim: async () => ({ kind: 'pass' }),
      requestChi: async () => ({ kind: 'pass' }),
      requestRobKong: async () => 'pass',
    }
    const tableContext: ActionContext = {
      players: state.players,
      currentPlayer: state.currentPlayer,
      showTableAction: vi.fn(),
      showScoreFlow: vi.fn(),
      playSound: vi.fn(),
    }
    const orchestrator = createJiananTurnOrchestrator({
      state,
      controllers: [controller, controller, controller, controller],
      tableContext,
      structuralMeldCount: () => 0,
      drawFor: async () => true,
      performConcealedKong: async () => {},
      declareAddedKong: () => {},
      settleAddedKong: () => undefined,
      discardTile,
      endDraw: () => undefined,
      endGame: (_winnerIndex, options) => { captured = options },
      announce: () => {},
      later: () => 0,
    })
    await orchestrator.beginTurn(0, { skipDraw: true })
    expect(captured).toBeUndefined()
    expect(discardTile).toHaveBeenCalledWith(0, hand.length - 1)
  })

  it('带精自摸：按带精结算至少一家被封顶 300 时放行，回合上下文带标记并允许胡', async () => {
    // 七星十三烂（4 番）用副精 m3 当万能牌补（带精非德国）。
    const hand: TileType[] = [
      'east', 'south', 'west', 'north', 'red', 'green', 'white',
      'm1', 'm3', 'm7', 'p2', 'p5', 'p8', 's1',
    ]
    const state = createJiananGameState()
    state.dealer.value = 0
    state.phase.value = 'thinking'
    state.players.push(
      player(0, [...hand], ['m2', 'm2', 'm3']),
      player(1),
      player(2),
      player(3),
    )
    state.jokerTiles.value = ['m2', 'm3']
    state.wildcardTiles.value = []
    state.wall.value = ['m9']
    let captured: JiananEndGameOptions | undefined
    let turnContext: Parameters<JiananController['requestTurn']>[0] | undefined
    const controller: JiananController = {
      requestTurn: async (ctx) => { turnContext = ctx; return { kind: 'win' } },
      requestDiscardHu: async () => ({ kind: 'pass' }),
      requestClaim: async () => ({ kind: 'pass' }),
      requestChi: async () => ({ kind: 'pass' }),
      requestRobKong: async () => 'pass',
    }
    const tableContext: ActionContext = {
      players: state.players,
      currentPlayer: state.currentPlayer,
      showTableAction: vi.fn(),
      showScoreFlow: vi.fn(),
      playSound: vi.fn(),
    }
    const orchestrator = createJiananTurnOrchestrator({
      state,
      controllers: [controller, controller, controller, controller],
      tableContext,
      structuralMeldCount: () => 0,
      drawFor: async () => true,
      performConcealedKong: async () => {},
      declareAddedKong: () => {},
      settleAddedKong: () => undefined,
      discardTile: vi.fn(),
      endDraw: () => undefined,
      endGame: (_winnerIndex, options) => { captured = options },
      announce: () => {},
      later: () => 0,
      getWinCap: () => 300,
      convertDeltas: (deltas) => convertDeltasToYuan(deltas, 1, 100),
    })
    await orchestrator.beginTurn(0, { skipDraw: true })
    expect(turnContext?.jokerSelfDrawCap).toBe(true)
    expect(captured).toMatchObject({ selfDraw: true })
  })
})
