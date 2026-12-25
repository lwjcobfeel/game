import { describe, expect, it } from 'vitest'
import type { GamePhase } from '../../core/contracts/gamePort'
import type { GamePlayer } from '../../core/contracts/types'
import { createKongActionExecutor } from './kongActionExecutor'

function makePlayers(): GamePlayer[] {
  return [0, 1, 2, 3].map((seat) => ({
    name: `p${seat}`,
    avatar: '',
    score: 2000,
    seat,
    hand: [],
    discards: [],
    melds: [],
    redCount: 0,
    drawnTileIndex: -1,
  }))
}

describe('杠执行器：补杠结算来源', () => {
  it('补杠结算把碰牌时的出牌者 from 传给 scoreKong，并清除 pending', () => {
    const players = makePlayers()
    players[0].melds.push({
      type: 'gang', added: true, pending: true, tile: 'm1', from: 2, tiles: ['m1', 'm1', 'm1', 'm1'],
    })
    const calls: Array<{ playerIndex: number; kind: string; fromIndex: number | null | undefined }> = []
    const executor = createKongActionExecutor({
      state: { players, phase: { value: 'playing' as GamePhase } },
      scoreKong: (_players, playerIndex, kind, fromIndex) => {
        calls.push({ playerIndex, kind, fromIndex })
        return []
      },
      showTableAction: () => {},
      showScoreFlow: () => {},
      playSound: () => {},
      later: (callback) => { callback(); return 0 },
      beginTurn: () => {},
      addedKongDelay: 0,
    })

    executor.settleAddedKong(0)

    expect(calls).toEqual([{ playerIndex: 0, kind: 'added', fromIndex: 2 }])
    expect(players[0].melds[0].pending).toBe(false)
  })

  it('暗杠结算不传放杠者（三家各付口径）', () => {
    const players = makePlayers()
    players[1].hand.push('m1', 'm1', 'm1', 'm1')
    const calls: Array<{ kind: string; fromIndex: number | null | undefined }> = []
    const executor = createKongActionExecutor({
      state: { players, phase: { value: 'playing' as GamePhase } },
      scoreKong: (_players, _playerIndex, kind, fromIndex) => {
        calls.push({ kind, fromIndex })
        return []
      },
      showTableAction: () => {},
      showScoreFlow: () => {},
      playSound: () => {},
      later: (callback) => { callback(); return 0 },
      beginTurn: () => {},
      addedKongDelay: 0,
    })

    executor.performConcealedKong(1, 'm1', { noContinue: true })

    expect(calls).toEqual([{ kind: 'concealed', fromIndex: null }])
  })
})
