import { describe, expect, it } from 'vitest'
import { splitWinningTile, WIN_DISPLAY_LAYOUTS } from './winEffect'
import type { TileType } from '../contracts/types'

describe('胡牌展示位', () => {
  it('四家使用约定的方向', () => {
    expect(WIN_DISPLAY_LAYOUTS.map((layout) => layout.rotation)).toEqual([
      0,
      Math.PI / 2,
      Math.PI,
      -Math.PI / 2,
    ])
  })

  it('自摸从手牌中抽出胡牌张，展示区保留一张', () => {
    const hand: TileType[] = ['m1', 'east', 'p2', 'east']
    const split = splitWinningTile(hand, {
      winnerIndex: 0,
      tile: 'east',
      sourceIndex: 3,
      robbedKong: false,
      robbedKongPlayerIndex: -1,
      robbedKongMeldIndex: -1,
    })

    expect(split.hand).toEqual(['m1', 'east', 'p2'])
    expect(split.displayTile).toBe('east')
    expect(split.removedIndex).toBe(3)
    expect(hand).toHaveLength(4)
  })

  it('抢杠胡不删除赢家手牌，只增加外部胡牌张', () => {
    const hand: TileType[] = ['m1', 'east', 'p2']
    const split = splitWinningTile(hand, {
      winnerIndex: 0,
      tile: 'east',
      sourceIndex: -1,
      robbedKong: true,
      robbedKongPlayerIndex: 1,
      robbedKongMeldIndex: 0,
    })

    expect(split.hand).toEqual(hand)
    expect(split.displayTile).toBe('east')
    expect(split.removedIndex).toBe(-1)
  })

  it('point-ron winning tile stays outside the winner hand', () => {
    const hand: TileType[] = ['m1', 'east', 'p2']
    const split = splitWinningTile(hand, {
      winnerIndex: 0,
      tile: 'm9',
      sourceIndex: 1,
      robbedKong: false,
      discardWin: true,
      robbedKongPlayerIndex: -1,
      robbedKongMeldIndex: -1,
    })

    expect(split.hand).toEqual(hand)
    expect(split.displayTile).toBe('m9')
    expect(split.removedIndex).toBe(-1)
  })
})
