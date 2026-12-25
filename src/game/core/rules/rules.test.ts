import { describe, expect, it } from 'vitest'
import { applyKongScore, meldDisplayTiles, meldSourceTileIndex } from './rules'
import type { GamePlayer, Meld, TileType } from '../contracts/types'

describe('开杠计分', () => {
  const players = (): GamePlayer[] => Array.from({ length: 4 }, (_, seat) => ({
    name: `测试玩家${seat + 1}`,
    avatar: '',
    score: 1000,
    seat,
    hand: [],
    discards: [],
    melds: [],
    redCount: 0,
    drawnTileIndex: -1,
  }))

  it('暗杠由其余三家各支付底分两倍', () => {
    const gamePlayers = players()
    const deltas = applyKongScore(gamePlayers, 0, 'concealed')
    expect(gamePlayers.map((player) => player.score)).toEqual([1600, 800, 800, 800])
    expect(deltas).toEqual([
      { playerIndex: 0, amount: 600 },
      { playerIndex: 1, amount: -200 },
      { playerIndex: 2, amount: -200 },
      { playerIndex: 3, amount: -200 },
    ])
  })

  it('明杠只由被杠者支付底分', () => {
    const gamePlayers = players()
    const deltas = applyKongScore(gamePlayers, 0, 'discard', 2)
    expect(gamePlayers.map((player) => player.score)).toEqual([1100, 1000, 900, 1000])
    expect(deltas).toEqual([
      { playerIndex: 0, amount: 100 },
      { playerIndex: 2, amount: -100 },
    ])
  })

  it('补杠由其余三家各支付底分', () => {
    const gamePlayers = players()
    const deltas = applyKongScore(gamePlayers, 0, 'added')
    expect(gamePlayers.map((player) => player.score)).toEqual([1300, 900, 900, 900])
    expect(deltas).toEqual([
      { playerIndex: 0, amount: 300 },
      { playerIndex: 1, amount: -100 },
      { playerIndex: 2, amount: -100 },
      { playerIndex: 3, amount: -100 },
    ])
  })
})

describe('副露来源指向', () => {
  const peng = (from: number): Meld => ({ type: 'peng', tile: 'p3', from, tiles: ['p3', 'p3', 'p3'] })

  it('四个座位均按右侧、对家、左侧来源映射到首张、中间和末张', () => {
    for (let playerIndex = 0; playerIndex < 4; playerIndex += 1) {
      expect(meldSourceTileIndex(peng((playerIndex + 1) % 4), playerIndex)).toBe(0)
      expect(meldSourceTileIndex(peng((playerIndex + 2) % 4), playerIndex)).toBe(1)
      expect(meldSourceTileIndex(peng((playerIndex + 3) % 4), playerIndex)).toBe(2)
    }
  })

  it('右侧玩家碰顶部玩家的牌时横置靠顶部的第一张', () => {
    expect(meldSourceTileIndex(peng(2), 1)).toBe(0)
  })

  it('吃副露横置实际被吃的弃牌，而不是按来源座位推算位置', () => {
    const chi = (from: number, tiles: TileType[]): Meld => ({
      type: 'chi', tile: 'm4', from, tiles,
    })
    // 吃牌者为 0、来源为 3 时，m4 分别是顺子的右、中、左张，
    // 三种情况都必须横置实际被吃的 m4。
    expect(meldSourceTileIndex(chi(3, ['m2', 'm3', 'm4']), 0)).toBe(2)
    expect(meldSourceTileIndex(chi(3, ['m3', 'm4', 'm5']), 0)).toBe(1)
    expect(meldSourceTileIndex(chi(3, ['m4', 'm5', 'm6']), 0)).toBe(0)
    // 位置由 meld.tile 决定，与来源座位无关。
    expect(meldSourceTileIndex(chi(1, ['m4', 'm5', 'm6']), 0)).toBe(0)
    expect(meldSourceTileIndex({
      type: 'chi', tile: 'south', from: 3, tiles: ['east', 'south', 'west'],
    }, 0)).toBe(1)
    expect(meldSourceTileIndex({
      type: 'chi', tile: 's6', from: 3, tiles: ['s4', 's5', 's6'],
    }, 0)).toBe(2)
  })

  it('吃副露展示时把实际被吃的牌放在玩家视角的左侧', () => {
    expect(meldDisplayTiles({
      type: 'chi', tile: 'm6', from: 3, tiles: ['m4', 'm5', 'm6'],
    })).toEqual(['m5', 'm4', 'm6'])
    expect(meldDisplayTiles({
      type: 'chi', tile: 'm4', from: 3, tiles: ['m4', 'm5', 'm6'],
    })).toEqual(['m6', 'm5', 'm4'])
    expect(meldDisplayTiles({
      type: 'chi', tile: 'm5', from: 3, tiles: ['m4', 'm5', 'm6'],
    })).toEqual(['m6', 'm4', 'm5'])
  })
})
