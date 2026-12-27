import { describe, expect, it } from 'vitest'
import { RIVAL_SEED_NAMES } from './localGameConfig'
import { buildSeasonStandings } from './seasonStandings'

describe('赛区排名（本赛季场均净收益榜）', () => {
  const pool = [...RIVAL_SEED_NAMES]

  it('在座、已淘汰、未上场分三类：按桌上余额 + 存入排名，前 2 名进入晋级区，未上场不排名', () => {
    const rows = buildSeasonStandings({
      humanName: '吉州薄酥',
      humanBalance: 500,
      humanBanked: 915,
      rivalPool: pool,
      rivalNames: [pool[0], pool[1], pool[3]],
      usedRivalNames: [pool[0], pool[1], pool[2], pool[3]],
      scores: [500, 500, 5, 500],
      banked: [915, 97, 0, 0],
      eliminated: [{ name: pool[2], total: 130, rounds: 1 }],
      started: true,
    })
    expect(rows.slice(0, 5).map((row) => ({
      rank: row.rank, name: row.name, state: row.state, total: row.total, promo: row.inPromotionZone,
    }))).toEqual([
      { rank: 1, name: '吉州薄酥', state: 'human', total: 1415, promo: true },
      { rank: 2, name: pool[0], state: 'active', total: 597, promo: true },
      { rank: 3, name: pool[3], state: 'active', total: 500, promo: false },
      { rank: 4, name: pool[2], state: 'defeated', total: 130, promo: false },
      { rank: 5, name: pool[1], state: 'active', total: 5, promo: false },
    ])
    const waiting = rows.filter((row) => row.state === 'waiting')
    expect(waiting).toHaveLength(8)
    expect(waiting.every((row) => row.rank === null && row.total === null && row.balance === null && row.banked === null)).toBe(true)
    expect(rows).toHaveLength(13)
  })

  it('总资产相同时本家优先；负余额按 0 计', () => {
    const rows = buildSeasonStandings({
      humanName: '吉州薄酥',
      humanBalance: -30,
      humanBanked: 100,
      rivalPool: [pool[0], pool[1]],
      rivalNames: [pool[0]],
      scores: [-30, 100, 0, 0],
      banked: [100, 0, 0, 0],
      started: true,
    })
    expect(rows.slice(0, 2).map((row) => ({ rank: row.rank, name: row.name, balance: row.balance, total: row.total }))).toEqual([
      { rank: 1, name: '吉州薄酥', balance: 0, total: 100 },
      { rank: 2, name: pool[0], balance: 100, total: 100 },
    ])
  })

  it('出局对手按结算后的负数金额上榜：负数之间仍分高低，排在正数之后', () => {
    const rows = buildSeasonStandings({
      humanName: '吉州薄酥',
      humanBalance: 600,
      rivalPool: pool.slice(0, 4),
      rivalNames: [pool[0], pool[1]],
      usedRivalNames: [pool[0], pool[1], pool[2], pool[3]],
      scores: [600, 500, 500, 0],
      banked: [0, 0, 0, 0],
      eliminated: [
        { name: pool[2], total: -60 },
        { name: pool[3], total: -120 },
      ],
      started: true,
    })
    expect(rows.map((row) => ({ rank: row.rank, name: row.name, state: row.state, total: row.total }))).toEqual([
      { rank: 1, name: '吉州薄酥', state: 'human', total: 600 },
      { rank: 2, name: pool[0], state: 'active', total: 500 },
      { rank: 3, name: pool[1], state: 'active', total: 500 },
      { rank: 4, name: pool[2], state: 'defeated', total: -60 },
      { rank: 5, name: pool[3], state: 'defeated', total: -120 },
    ])
  })

  it('旧版淘汰记录没有 balance/banked 明细标为 legacyRecord，有明细时按 balance+banked 校正 total', () => {
    const rows = buildSeasonStandings({
      humanName: '吉州薄酥',
      humanBalance: 500,
      rivalPool: pool.slice(0, 5),
      rivalNames: [pool[0], pool[1], pool[2]],
      usedRivalNames: [pool[0], pool[1], pool[2], pool[3], pool[4]],
      scores: [500, 500, 500, 500],
      banked: [0, 0, 0, 0],
      eliminated: [
        { name: pool[3], total: 0, balance: -17, banked: 0 },
        { name: pool[4], total: 0 },
      ],
      started: true,
    })
    const fixed = rows.find((row) => row.name === pool[3])
    const legacy = rows.find((row) => row.name === pool[4])
    expect(fixed).toMatchObject({ state: 'defeated', total: -17, balance: -17, banked: 0, legacyRecord: false })
    expect(legacy).toMatchObject({ state: 'defeated', total: 0, legacyRecord: true })
    expect(rows.find((row) => row.state === 'active')).toMatchObject({ legacyRecord: false })
  })

  it('出局记录保留余额与存入明细，正总资产可拆解展示（如 80 = -20 + 100）', () => {
    const rows = buildSeasonStandings({
      humanName: '吉州薄酥',
      humanBalance: 500,
      rivalPool: pool.slice(0, 5),
      rivalNames: [pool[0], pool[1], pool[2]],
      usedRivalNames: [pool[0], pool[1], pool[2], pool[3]],
      scores: [500, 500, 500, 500],
      banked: [0, 0, 0, 0],
      eliminated: [
        { name: pool[3], total: 80, balance: -20, banked: 100 },
      ],
      started: true,
    })
    const row = rows.find((item) => item.name === pool[3])
    expect(row).toMatchObject({ state: 'defeated', total: 80, balance: -20, banked: 100, legacyRecord: false })
  })

  it('旧存档没有淘汰快照：已上场但不在座的对手列为已淘汰、金额未记录（null），排在最后', () => {
    const rows = buildSeasonStandings({
      humanName: '吉州薄酥',
      humanBalance: 500,
      rivalPool: pool.slice(0, 4),
      rivalNames: [pool[0], pool[1], pool[2]],
      usedRivalNames: [pool[0], pool[1], pool[2], pool[3]],
      scores: [500, 500, 500, 500],
      banked: [0, 0, 0, 0],
      started: true,
    })
    expect(rows.find((row) => row.name === pool[3])).toMatchObject({ state: 'defeated', total: null, rank: 5 })
  })

  it('未开局只展示本家与未上场对手，不给名次；本家选了对手池角色时不重复列出', () => {
    const rows = buildSeasonStandings({
      humanName: pool[0],
      humanBalance: 500,
      rivalPool: pool,
      started: false,
    })
    expect(rows).toHaveLength(12)
    expect(rows[0]).toMatchObject({ name: pool[0], state: 'human', total: 500, rank: null, inPromotionZone: false })
    expect(rows.filter((row) => row.state === 'waiting')).toHaveLength(11)
    expect(rows.filter((row) => row.name === pool[0])).toHaveLength(1)
    expect(rows.every((row) => row.rank === null && !row.inPromotionZone)).toBe(true)
  })

  it('按场均净收益排名：后来上场的对手总资产更低，只要场均更高就排在早场对手前面', () => {
    const rows = buildSeasonStandings({
      humanName: '吉州薄酥',
      humanBalance: 1000,
      humanBanked: 0,
      rivalPool: pool,
      rivalNames: [pool[1], pool[2], pool[11]],
      usedRivalNames: [pool[0], pool[1], pool[2], pool[11]],
      scores: [1000, 1000, 1000, 1000],
      banked: [0, 600, 0, 150],
      roundsPlayed: [10, 30, 20, 2],
      eliminated: [{ name: pool[0], total: 0, balance: 0, banked: 0, rounds: 10 }],
      started: true,
    })
    expect(rows.slice(0, 5).map((row) => ({
      rank: row.rank,
      name: row.name,
      state: row.state,
      total: row.total,
      rounds: row.rounds,
      net: row.net,
      averageNet: row.averageNet,
      promo: row.inPromotionZone,
    }))).toEqual([
      { rank: 1, name: pool[11], state: 'active', total: 1150, rounds: 2, net: 150, averageNet: 75, promo: true },
      { rank: 2, name: pool[1], state: 'active', total: 1600, rounds: 30, net: 600, averageNet: 20, promo: true },
      { rank: 3, name: '吉州薄酥', state: 'human', total: 1000, rounds: 10, net: 0, averageNet: 0, promo: false },
      { rank: 4, name: pool[2], state: 'active', total: 1000, rounds: 20, net: 0, averageNet: 0, promo: false },
      { rank: 5, name: pool[0], state: 'defeated', total: 0, rounds: 10, net: -1000, averageNet: -100, promo: false },
    ])
  })

  it('出场局数：淘汰快照按出局局数算；旧记录缺局数标未记录（不算场均、排最后，不借用本家局数）；0 局按 1 局算不出现 NaN', () => {
    const rows = buildSeasonStandings({
      humanName: '吉州薄酥',
      humanBalance: 1000,
      rivalPool: pool.slice(0, 4),
      rivalNames: [pool[1], pool[2]],
      usedRivalNames: [pool[0], pool[1], pool[2], pool[3]],
      scores: [1000, 1000, 1000, 0],
      banked: [0, 0, 0, 0],
      roundsPlayed: [4, 4, 0, 0],
      fallbackRounds: 8,
      eliminated: [
        { name: pool[0], total: 0, balance: 0, banked: 0, rounds: 8 },
        { name: pool[3], total: -100 },
      ],
      started: true,
    })
    expect(rows.slice(0, 5).map((row) => ({
      rank: row.rank,
      name: row.name,
      rounds: row.rounds,
      net: row.net,
      averageNet: row.averageNet,
    }))).toEqual([
      { rank: 1, name: '吉州薄酥', rounds: 4, net: 0, averageNet: 0 },
      { rank: 2, name: pool[1], rounds: 4, net: 0, averageNet: 0 },
      { rank: 3, name: pool[2], rounds: 0, net: 0, averageNet: 0 },
      { rank: 4, name: pool[0], rounds: 8, net: -1000, averageNet: -125 },
      { rank: 5, name: pool[3], rounds: null, net: -1100, averageNet: null },
    ])
    expect(rows.every((row) => row.averageNet === null || Number.isFinite(row.averageNet))).toBe(true)
  })

  it('在座/本家缺 roundsPlayed 时仍用 fallbackRounds 兜底；旧淘汰记录缺局数始终为 null 不参与场均排名', () => {
    const rows = buildSeasonStandings({
      humanName: '吉州薄酥',
      humanBalance: 1000,
      rivalPool: pool.slice(0, 3),
      rivalNames: [pool[0], pool[1]],
      usedRivalNames: [pool[0], pool[1], pool[2]],
      scores: [1000, 1000, 1000, 0],
      banked: [0, 0, 0, 0],
      fallbackRounds: 6,
      eliminated: [{ name: pool[2], total: -200 }],
      started: true,
    })
    expect(rows.find((row) => row.state === 'human')).toMatchObject({ rounds: 6, averageNet: 0 })
    expect(rows.find((row) => row.name === pool[0])).toMatchObject({ rounds: 6, averageNet: 0 })
    expect(rows.find((row) => row.name === pool[1])).toMatchObject({ rounds: 6, averageNet: 0 })
    const defeated = rows.find((row) => row.name === pool[2])
    expect(defeated).toMatchObject({ rounds: null, net: -1200, averageNet: null, rank: 4 })
  })
})
