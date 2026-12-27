import { describe, expect, it } from 'vitest'
import type { GamePlayer } from '../../core/contracts/types'
import { applyWinScore, capWinDeltasToYuan } from './jiananScoring'
import { JIANAN_RULESET, openingWinPayments, winPayments } from './jiananRules'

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

describe('杠分（推精：明杠/补杠由放杠者单独出 30 底分；暗杠其余三家各出 20 底分）', () => {
  it('补杠：由碰牌时的出牌者单独付 3000，其余两家不出', () => {
    const players = makePlayers()
    const deltas = JIANAN_RULESET.score.applyKongScore(players, 0, 'added', 3)
    expect(players.map(({ score }) => score)).toEqual([5000, 2000, 2000, -1000])
    expect(deltas).toEqual([
      { playerIndex: 0, amount: 3000 },
      { playerIndex: 3, amount: -3000 },
    ])
  })
  it('明杠：仅点杠者单独付 3000，其余两家不出', () => {
    const players = makePlayers()
    const deltas = JIANAN_RULESET.score.applyKongScore(players, 2, 'discard', 1)
    expect(players.map(({ score }) => score)).toEqual([2000, -1000, 5000, 2000])
    expect(deltas).toEqual([
      { playerIndex: 2, amount: 3000 },
      { playerIndex: 1, amount: -3000 },
    ])
  })
  it('明杠/补杠缺少放杠者时不结算', () => {
    const players = makePlayers()
    expect(JIANAN_RULESET.score.applyKongScore(players, 2, 'discard', null)).toEqual([])
    expect(JIANAN_RULESET.score.applyKongScore(players, 2, 'added', null)).toEqual([])
    expect(players.map(({ score }) => score)).toEqual([2000, 2000, 2000, 2000])
  })
  it('暗杠与风杠：其余三家各付 2000', () => {
    const concealed = makePlayers()
    JIANAN_RULESET.score.applyKongScore(concealed, 1, 'concealed')
    expect(concealed[1].score).toBe(8000)
    expect(concealed[0].score).toBe(0)
    expect(concealed[2].score).toBe(0)
    expect(concealed[3].score).toBe(0)
    const wind = makePlayers()
    JIANAN_RULESET.score.applyKongScore(wind, 3, 'concealed')
    expect(wind[3].score).toBe(8000)
    expect(wind[0].score).toBe(0)
  })
})

describe('胡牌收付（applyWinScore）', () => {
  it('庄家自摸：三闲各 4H，共12H', () => {
    const players = makePlayers()
    const totalWon = applyWinScore(players, 0, winPayments(1, { winnerIsDealer: true, selfDrawStyle: true }), 0)
    expect(totalWon).toBe(1200)
    expect(players.map(({ score }) => score)).toEqual([3200, 1600, 1600, 1600])
  })

  it('庄家点炮给闲家：庄 4H + 两闲各 1H，共6H', () => {
    const players = makePlayers()
    const totalWon = applyWinScore(players, 1, winPayments(1, { winnerIsDealer: false, selfDrawStyle: false }), 0, 0)
    expect(totalWon).toBe(600)
    expect(players.map(({ score }) => score)).toEqual([1600, 2600, 1900, 1900])
  })

  it('闲家自摸：庄 4H + 两闲各 2H，共8H', () => {
    const players = makePlayers()
    const totalWon = applyWinScore(players, 1, winPayments(1, { winnerIsDealer: false, selfDrawStyle: true }), 0)
    expect(totalWon).toBe(800)
    expect(players.map(({ score }) => score)).toEqual([1600, 2800, 1800, 1800])
  })

  it('闲家点庄家：点炮者 4H + 两闲各 2H，共8H', () => {
    const players = makePlayers()
    const totalWon = applyWinScore(players, 0, winPayments(1, { winnerIsDealer: true, selfDrawStyle: false }), 0, 1)
    expect(totalWon).toBe(800)
    expect(players.map(({ score }) => score)).toEqual([2800, 1600, 1800, 1800])
  })

  it('闲家点闲家：庄 2H + 点炮者 2H + 另一闲 1H，共5H', () => {
    const players = makePlayers()
    const totalWon = applyWinScore(players, 2, winPayments(1, { winnerIsDealer: false, selfDrawStyle: false }), 0, 1)
    expect(totalWon).toBe(500)
    expect(players.map(({ score }) => score)).toEqual([1800, 1800, 2500, 1900])
  })

  it('天胡（庄家）：三家各付 200 元（原始 20000），赢家实收 60000', () => {
    const players = makePlayers()
    const totalWon = applyWinScore(players, 0, openingWinPayments(), 0)
    expect(totalWon).toBe(60000)
    expect(players.map(({ score }) => score)).toEqual([62000, -18000, -18000, -18000])
  })

  it('每家固定加计 bonusPerPayer：三家各加一份，点炮者不翻倍', () => {
    const players = makePlayers()
    // 闲家(1) 胡庄家(0) 点炮：H=200，庄 2H×2=800、两闲各 H=200，每家再各加 500。
    const settlement = { ...winPayments(2, { winnerIsDealer: false, selfDrawStyle: false }), bonusPerPayer: 500 }
    const totalWon = applyWinScore(players, 1, settlement, 0, 0)
    expect(totalWon).toBe(2700)
    expect(players.map(({ score }) => score)).toEqual([700, 4700, 1300, 1300])
  })

  it('地胡：庄家点炮也不翻倍，庄家那一笔同样只付 200 元', () => {
    const players = makePlayers()
    // 地胡 = 闲家（1）胡庄家（0）的首弃：dealerIndex 与 sourceIndex 都是 0。
    const totalWon = applyWinScore(players, 1, openingWinPayments(), 0, 0)
    expect(totalWon).toBe(60000)
    expect(players.map(({ score }) => score)).toEqual([-18000, 62000, -18000, -18000])
  })
})


describe('胡牌封顶（capWinDeltasToYuan：另外三家每家最多出 cap，只封胡牌收付且四家零和）', () => {
  it('自摸三家原本各付 400：每家各自封到 300，赢家收 900', () => {
    const capped = capWinDeltasToYuan([-400, 1200, -400, -400], 1, 300)
    expect(capped).toEqual([-300, 900, -300, -300])
    expect(capped.reduce((sum, value) => sum + value, 0)).toBe(0)
  })
  it('只封超过上限的输家：点炮者 400 封到 300，另两家各 100 不封，赢家收 500', () => {
    const capped = capWinDeltasToYuan([-400, 600, -100, -100], 1, 300)
    expect(capped).toEqual([-300, 500, -100, -100])
    expect(capped.reduce((sum, value) => sum + value, 0)).toBe(0)
  })
  it('每家都不超上限原样返回（三家合计超过 cap 也不压）', () => {
    expect(capWinDeltasToYuan([-192, 384, -96, -96], 1, 300)).toEqual([-192, 384, -96, -96])
    expect(capWinDeltasToYuan([-4, 8, -2, -2], 1, 300)).toEqual([-4, 8, -2, -2])
  })
  it('非法上限原样返回', () => {
    expect(capWinDeltasToYuan([-400, 1200, -400, -400], 1, 0)).toEqual([-400, 1200, -400, -400])
  })
})
