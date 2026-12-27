import { describe, expect, it } from 'vitest'
import type { GamePlayer, TileType } from '../../core/contracts/types'
import { TILE_TYPES } from '../../core/rules/tiles'
import { waitingTiles } from './jiananRules'
import { createJiananSelectors } from './jiananSelectors'
import { createJiananGameState } from './jiananState'

function player(seat: number, hand: TileType[] = []): GamePlayer {
  return {
    name: `player-${seat}`,
    avatar: '',
    score: 2000,
    seat,
    hand,
    discards: [],
    melds: [],
    redCount: 0,
    drawnTileIndex: -1,
  }
}

describe('吉安麻将听牌提示', () => {
  it('手牌有替身/精当万能牌听任意时不算胡牌听口（只保留精还原可胡的张）', () => {
    const state = createJiananGameState()
    state.jokerTiles.value = ['m3', 'm4']
    state.wildcardTiles.value = ['white']
    state.phase.value = 'discard'
    state.players.push(
      // 3 顺 + 东刻 + 单白板（替身）：补入任意牌都能靠替身成胡，但手牌有精/替身当万能牌时不能胡。
      player(0, ['m1', 'm2', 'm3', 'p1', 'p2', 'p3', 's1', 's2', 's3', 'east', 'east', 'east', 'white']),
      player(1),
      player(2),
      player(3),
    )
    // 底座规则下这手牌确实是「听任意」34 张。
    expect(waitingTiles(state.players[0].hand, 0, ['m3', 'm4'], ['white'])).toHaveLength(TILE_TYPES.length)
    const selectors = createJiananSelectors(state)
    // 推精新规：手牌有精/替身当万能牌不能胡，听口里只剩不靠万能牌也能成胡的「白板成对」。
    expect(selectors.userCurrentWaits.value?.any).toBe(false)
    expect(selectors.userCurrentWaits.value?.tiles.map((item) => item.tile)).toEqual(['white'])
  })

  it('非全听时不显示「听任意」（any=false）', () => {
    const state = createJiananGameState()
    state.jokerTiles.value = ['m3', 'm4']
    state.wildcardTiles.value = ['white']
    state.phase.value = 'discard'
    state.players.push(
      // 单骑听 east：只有 east 与精面可补
      player(0, ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's7', 's7', 's7', 'east']),
      player(1),
      player(2),
      player(3),
    )
    const selectors = createJiananSelectors(state)
    expect(selectors.userCurrentWaits.value?.any).toBe(false)
    expect(selectors.userCurrentWaits.value?.tiles.length).toBeGreaterThan(0)
  })

  it('带精自摸：按结算至少一家被封顶 300 时才显示「胡」', () => {
    // 七星十三烂（4 番）用副精 m3 当万能牌补（带精非德国）。
    const hand: TileType[] = [
      'east', 'south', 'west', 'north', 'red', 'green', 'white',
      'm1', 'm3', 'm7', 'p2', 'p5', 'p8', 's1',
    ]
    const build = (discards: TileType[]) => {
      const state = createJiananGameState()
      state.jokerTiles.value = ['m2', 'm3']
      state.wildcardTiles.value = []
      state.phase.value = 'discard'
      state.currentPlayer.value = 0
      state.dealer.value = 0
      state.userDrewThisTurn.value = true
      state.players.push(
        { ...player(0, [...hand]), discards },
        player(1), player(2), player(3),
      )
      return createJiananSelectors(state)
    }
    // 博精 ×32（2 正 1 副）：七星 4 番 × 32 = 128 底，庄家自摸三家各付 512 → 全部封顶 300，允许带精自摸。
    expect(build(['m2', 'm2', 'm3']).userCanHu.value).toBe(true)
    // 博精 ×4（1 正）：七星 4 番 × 4 = 16 底，庄家自摸每家付 64，无人封顶 → 不允许。
    expect(build(['m2']).userCanHu.value).toBe(false)
  })
})
