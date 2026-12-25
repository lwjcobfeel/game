import { describe, expect, it } from 'vitest'
import { RIVAL_SEED_NAMES } from './localGameConfig'
import { buildSeasonStandings } from './seasonStandings'

describe('赛区排名（本赛季总资产榜）', () => {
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
      eliminated: [{ name: pool[2], total: 130 }],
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
})
