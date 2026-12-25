import { describe, expect, it } from 'vitest'
import { RIVAL_SEED_NAMES } from './localGameConfig'
import {
  DEFAULT_BASE_AMOUNT,
  STARTING_BALANCE,
  alignTableBalance,
  bankExcessBalance,
  convertDeltasToYuan,
  isBroke,
  normalizeBalance,
  normalizeRivalRoster,
  resolveAiBankruptcies,
  resolveRivalProgress,
  roundToYuan,
  startingBalance,
  winCapAmount,
  totalRivalPoolSize,
} from './tableMoney'

describe('tableMoney 金额换算', () => {
  it('四舍五入到元：正负都按绝对值四舍五入', () => {
    expect(roundToYuan(0.49)).toBe(0)
    expect(roundToYuan(0.5)).toBe(1)
    expect(roundToYuan(2.5)).toBe(3)
    expect(roundToYuan(-0.5)).toBe(-1)
    expect(roundToYuan(-2.5)).toBe(-3)
    expect(roundToYuan(12.4)).toBe(12)
  })

  it('推精 1 番闲家自摸（原始 +800/-400/-200/-200）按底注换算且四家零和', () => {
    const raw = [800, -400, -200, -200]
    expect(convertDeltasToYuan(raw, 1, 100)).toEqual([8, -4, -2, -2])
    expect(convertDeltasToYuan(raw, 0.5, 100)).toEqual([4, -2, -1, -1])
    expect(convertDeltasToYuan(raw, 10, 100)).toEqual([80, -40, -20, -20])
    const low = convertDeltasToYuan(raw, 0.2, 100)
    expect(low.reduce((sum, value) => sum + value, 0)).toBe(0)
    expect(low[0]).toBe(2)
    expect(low.every((value, index) => Math.abs(value - raw[index] * 0.2 / 100) < 1))
  })

  it('每 1 分为 1 底分：原始 +4/-2/-1/-1 在 1 元底注下就是 4/-2/-1/-1 元', () => {
    expect(convertDeltasToYuan([4, -2, -1, -1], 1, 1)).toEqual([4, -2, -1, -1])
    const low = convertDeltasToYuan([4, -2, -1, -1], 0.2, 1)
    expect(low.reduce((sum, value) => sum + value, 0)).toBe(0)
    expect(low[0]).toBe(1)
  })

  it('任意底注下四家合计始终为零，且每家在精确值 1 元以内', () => {
    const cases: Array<[number[], number, number]> = [
      [[500, -200, -200, -100], 0.3, 100],
      [[333, -111, -111, -111], 0.5, 100],
      [[13, -4, -4, -5], 0.7, 1],
      [[1, 1, -1, -1], 0.2, 100],
    ]
    for (const [raw, base, unit] of cases) {
      const converted = convertDeltasToYuan(raw, base, unit)
      const exact = raw.map((value) => value * base / unit)
      expect(converted.reduce((sum, value) => sum + value, 0)).toBe(0)
      converted.forEach((value, index) => {
        expect(Number.isInteger(value)).toBe(true)
        expect(Math.abs(value - exact[index])).toBeLessThanOrEqual(1)
      })
    }
  })

  it('余额少于 1 元即破产', () => {
    expect(isBroke(1)).toBe(false)
    expect(isBroke(1000)).toBe(false)
    expect(isBroke(0.99)).toBe(true)
    expect(isBroke(0)).toBe(true)
    expect(isBroke(-25)).toBe(true)
  })

  it('全场固定 1 元场：底注恒为 1 元，胡牌封顶为每家最多出 300 元', () => {
    expect(DEFAULT_BASE_AMOUNT).toBe(1)
    expect(winCapAmount()).toBe(300)
  })

  it('起始资金固定 1500 元（本家与对手同额），余额兜底也用 1500', () => {
    expect(STARTING_BALANCE).toBe(1500)
    expect(startingBalance()).toBe(1500)
    expect(normalizeBalance(undefined)).toBe(1500)
    expect(normalizeBalance('bad')).toBe(1500)
    expect(normalizeBalance(37.6)).toBe(38)
  })
})

describe('tableMoney AI 余额与轮换', () => {
  const human = '吉州薄酥'
  const [first, second, third, fourth] = RIVAL_SEED_NAMES

  it('余额截断：超过上限的部分只留上限并自动存入', () => {
    expect(bankExcessBalance(850, 50)).toEqual({ balance: 50, banked: 800 })
    expect(bankExcessBalance(50, 50)).toEqual({ balance: 50, banked: 0 })
    expect(bankExcessBalance(12, 50)).toEqual({ balance: 12, banked: 0 })
    expect(bankExcessBalance(-3, 50)).toEqual({ balance: -3, banked: 0 })
    expect(bankExcessBalance('bad', 50)).toEqual({ balance: 0, banked: 0 })
    expect(bankExcessBalance(150, 'bad')).toEqual({ balance: 150, banked: 0 })
    expect(bankExcessBalance(1650, 'bad')).toEqual({ balance: 1500, banked: 150 })
  })

  it('换人余额对齐：高于上限自动存入，低于上限先用存入补足，存入不足补多少算多少，无存入不补', () => {
    expect(alignTableBalance(499, 915, 500)).toEqual({ balance: 500, banked: 914 })
    expect(alignTableBalance(475, 97, 500)).toEqual({ balance: 500, banked: 72 })
    expect(alignTableBalance(300, 40, 500)).toEqual({ balance: 340, banked: 0 })
    expect(alignTableBalance(475, 0, 500)).toEqual({ balance: 475, banked: 0 })
    expect(alignTableBalance(800, 20, 500)).toEqual({ balance: 500, banked: 320 })
  })

  it('AI 破产换新：存活的残血座位用各自存入补到起始资金（总资产不变），新对手带起始资金进场', () => {
    const outcome = resolveAiBankruptcies({
      seats: [
        { name: first, balance: -60, banked: 20 },
        { name: second, balance: 475, banked: 97 },
        { name: third, balance: 300, banked: 40 },
      ],
      usedRivalNames: [first, second, third],
      humanName: human,
      humanBalance: 499,
      humanBanked: 915,
      aiBalance: 500,
    })
    expect(outcome.endgame).toBe(false)
    expect(outcome.replaced).toBe(true)
    expect(outcome.eliminated).toEqual([{ name: first, total: -40, balance: -60, banked: 20 }])
    expect(outcome.humanBalance).toBe(500)
    expect(outcome.humanBanked).toBe(914)
    expect(outcome.seats).toEqual([
      { name: fourth, balance: 500, banked: 0 },
      { name: second, balance: 500, banked: 72 },
      { name: third, balance: 340, banked: 0 },
    ])
    // 每个座位「桌上余额 + 存入」总资产保持不变
    expect([outcome.humanBalance + outcome.humanBanked, ...outcome.seats.map((seat) => seat.balance + seat.banked)]).toEqual([
      1414, 500, 572, 340,
    ])
  })

  it('AI 破产换新：新人带起始资金进场，在场者超过上限的余额截断自动存入', () => {
    const outcome = resolveAiBankruptcies({
      seats: [
        { name: first, balance: 0, banked: 10 },
        { name: second, balance: 850, banked: 20 },
        { name: third, balance: 1150, banked: 0 },
      ],
      usedRivalNames: [first, second, third],
      humanName: human,
      humanBalance: 70,
      humanBanked: 5,
      aiBalance: 50,
    })
    expect(outcome.endgame).toBe(false)
    expect(outcome.replaced).toBe(true)
    expect(outcome.clears).toBe(0)
    expect(outcome.standings).toEqual([])
    expect(outcome.seats[0]).toEqual({ name: fourth, balance: 50, banked: 0 })
    expect(outcome.seats[1]).toEqual({ name: second, balance: 50, banked: 820 })
    expect(outcome.seats[2]).toEqual({ name: third, balance: 50, banked: 1100 })
    expect(outcome.humanBalance).toBe(50)
    expect(outcome.humanBanked).toBe(25)
    expect(outcome.eliminated).toEqual([{ name: first, total: 10, balance: 0, banked: 10 }])
    expect(outcome.usedRivalNames).toEqual([first, second, third, fourth])
  })

  it('出局对手按结算后的负数金额记录总资产（不截断为 0），终局排名同样保留负余额', () => {
    const loss = resolveAiBankruptcies({
      seats: [
        { name: first, balance: -60, banked: 0 },
        { name: second, balance: 100, banked: 0 },
        { name: third, balance: 100, banked: 0 },
      ],
      usedRivalNames: [first, second, third, fourth, ...RIVAL_SEED_NAMES.slice(4)],
      humanName: human,
      humanBalance: 100,
      aiBalance: 100,
    })
    expect(loss.endgame).toBe(true)
    expect(loss.standings.find((item) => item.name === first)).toMatchObject({
      balance: -60, banked: 0, total: -60, rank: 4,
    })

    const replaced = resolveAiBankruptcies({
      seats: [
        { name: first, balance: -60, banked: 20 },
        { name: second, balance: 100, banked: 0 },
        { name: third, balance: 100, banked: 0 },
      ],
      usedRivalNames: [first, second, third],
      humanName: human,
      humanBalance: 100,
      aiBalance: 100,
    })
    expect(replaced.endgame).toBe(false)
    expect(replaced.eliminated).toEqual([{ name: first, total: -40, balance: -60, banked: 20 }])
  })

  it('本家余额不超过上限时截断不动本家，只按上限截断超额的对手', () => {
    const outcome = resolveAiBankruptcies({
      seats: [
        { name: first, balance: 0, banked: 0 },
        { name: second, balance: 40, banked: 0 },
        { name: third, balance: 60, banked: 0 },
      ],
      usedRivalNames: [first, second, third],
      humanName: human,
      humanBalance: 30,
      aiBalance: 50,
    })
    expect(outcome.humanBalance).toBe(30)
    expect(outcome.humanBanked).toBe(0)
    expect(outcome.seats[1]).toEqual({ name: second, balance: 40, banked: 0 })
    expect(outcome.seats[2]).toEqual({ name: third, balance: 50, banked: 10 })
  })

  it('未传起始资金时按默认 1500 元算（1 元场）', () => {
    const outcome = resolveAiBankruptcies({
      seats: [
        { name: first, balance: 0 },
        { name: second, balance: 1850 },
        { name: third, balance: 2150 },
      ],
      usedRivalNames: [first, second, third],
      humanName: human,
    })
    expect(outcome.seats[0]).toEqual({ name: fourth, balance: 1500, banked: 0 })
    expect(outcome.seats[1]).toEqual({ name: second, balance: 1500, banked: 350 })
  })

  it('无新对手可换（最后三位中有人被打光）进入终局：所有座位按桌上余额 + 存入总资产排名（被打光者也在榜），本家夺冠才通关', () => {
    const pool = [...RIVAL_SEED_NAMES]
    const seated = pool.slice(-3)
    const loss = resolveAiBankruptcies({
      seats: [
        { name: seated[0], balance: -12, banked: 0 },
        { name: seated[1], balance: 40, banked: 30 },
        { name: seated[2], balance: 900, banked: 5 },
      ],
      usedRivalNames: pool,
      humanName: human,
      humanBalance: 120,
      humanBanked: 10,
      aiBalance: 50,
    })
    expect(loss.endgame).toBe(true)
    expect(loss.replaced).toBe(false)
    expect(loss.clears).toBe(0)
    expect(loss.humanChampion).toBe(false)
    // 存活者先截断（余额 50 + 超额存入），总资产不变；被打光的座位按结算后余额（可为负）列入排名
    expect(loss.humanBalance).toBe(50)
    expect(loss.humanBanked).toBe(80)
    expect(loss.standings).toEqual([
      { name: seated[2], isHuman: false, balance: 50, banked: 855, total: 905, rank: 1 },
      { name: human, isHuman: true, balance: 50, banked: 80, total: 130, rank: 2 },
      { name: seated[1], isHuman: false, balance: 40, banked: 30, total: 70, rank: 3 },
      { name: seated[0], isHuman: false, balance: -12, banked: 0, total: -12, rank: 4 },
    ])
    // 终局后新一轮从最温和的三位对手开始
    expect(loss.nextCycleRivals).toEqual(pool.slice(0, 3))

    const win = resolveAiBankruptcies({
      seats: [
        { name: seated[0], balance: 0, banked: 0 },
        { name: seated[1], balance: 40, banked: 30 },
        { name: seated[2], balance: 900, banked: 5 },
      ],
      usedRivalNames: pool,
      humanName: human,
      humanBalance: 1000,
      humanBanked: 0,
      aiBalance: 50,
    })
    expect(win.endgame).toBe(true)
    expect(win.humanChampion).toBe(true)
    expect(win.clears).toBe(1)
    expect(win.standings[0]).toMatchObject({ name: human, isHuman: true, total: 1000, rank: 1 })
    expect(win.nextCycleRivals).toEqual(pool.slice(0, 3))
  })

  it('终局总资产相同时本家优先夺冠', () => {
    const outcome = resolveAiBankruptcies({
      seats: [
        { name: first, balance: 0, banked: 0 },
        { name: second, balance: 100, banked: 0 },
        { name: third, balance: 50, banked: 0 },
      ],
      usedRivalNames: [first, second, third, fourth, ...RIVAL_SEED_NAMES.slice(4)],
      humanName: human,
      humanBalance: 100,
      humanBanked: 0,
      aiBalance: 100,
    })
    // 最后三位中 first 被打光后无新对手可换；本家与 second 同为 100，本家排第一
    expect(outcome.endgame).toBe(true)
    expect(outcome.humanChampion).toBe(true)
    expect(outcome.standings[0]).toMatchObject({ name: human, isHuman: true, total: 100, rank: 1 })
    expect(outcome.standings[1]).toMatchObject({ name: second, total: 100, rank: 2 })
  })

  it('本家选了特产角色时，新上场的 AI 不会和本家同名', () => {
    const outcome = resolveAiBankruptcies({
      seats: [
        { name: first, balance: -1 },
        { name: second, balance: 500 },
        { name: third, balance: 500 },
      ],
      usedRivalNames: [first, second, third],
      humanName: fourth,
    })
    expect(outcome.seats[0].name).toBe(RIVAL_SEED_NAMES[4])
    expect(outcome.seats[0].name).not.toBe(fourth)
  })

  it('12 人轮换整轮模拟：换下 9 位后最后三人在座，第 10 次有人被打光进入终局（剩本家 + 2 个存活对手，被打光者仍上榜）', () => {
    const pool = [...RIVAL_SEED_NAMES]
    let seats = pool.slice(0, 3).map((name) => ({ name, balance: 100, banked: 0 }))
    let used: string[] = [...seats.map((seat) => seat.name)]
    let replacedCount = 0
    for (let step = 1; step <= 10; step += 1) {
      seats[0].balance = 0
      const outcome = resolveAiBankruptcies({
        seats,
        usedRivalNames: used,
        humanName: human,
        humanBalance: 100,
        aiBalance: 100,
      })
      if (outcome.endgame) {
        expect(step).toBe(10)
        expect(replacedCount).toBe(9)
        expect(outcome.standings).toHaveLength(4)
        expect(outcome.standings.filter((item) => item.isHuman)).toHaveLength(1)
        expect(outcome.standings[3]).toMatchObject({ balance: 0, total: 0, rank: 4 })
        expect(outcome.nextCycleRivals).toEqual(pool.slice(0, 3))
        return
      }
      expect(outcome.replaced).toBe(true)
      replacedCount += 1
      seats = outcome.seats.map((seat) => ({ name: seat.name, balance: seat.balance, banked: seat.banked ?? 0 }))
      used = outcome.usedRivalNames
    }
    throw new Error('12 人轮换应在第 10 次淘汰时进入终局')
  })

  it('续玩名单规整：剔除本家同名与非法名，补齐 3 个不重复的 AI', () => {
    const roster = normalizeRivalRoster([first, first, human, '不存在', second], [third, '无效'], human)
    expect(roster.rivalNames).toHaveLength(3)
    expect(new Set(roster.rivalNames).size).toBe(3)
    expect(roster.rivalNames).not.toContain(human)
    expect(roster.rivalNames.slice(0, 2)).toEqual([first, second])
    expect(roster.usedRivalNames).toEqual(expect.arrayContaining([first, second, third, roster.rivalNames[2]]))
  })

  it('通关进度：未开局、开局 3 家、破产换人、本家是特产角色与通关重置后的剩余对手数', () => {
    expect(totalRivalPoolSize(human)).toBe(12)
    expect(totalRivalPoolSize(first)).toBe(11)

    // 未开局：对手池 12 个，还需淘汰 10 个才进最后三人终局
    expect(resolveRivalProgress({ humanName: human })).toEqual({
      total: 12, active: 0, fielded: 0, defeated: 0, remaining: 10,
    })

    // 刚开局：3 家在座，都没被打败
    expect(resolveRivalProgress({ humanName: human, rivalNames: [first, second, third], usedRivalNames: [first, second, third] })).toEqual({
      total: 12, active: 3, fielded: 3, defeated: 0, remaining: 10,
    })

    // first 被打败换成 fourth：已击败 1 个，还差 9 个进终局
    expect(resolveRivalProgress({
      humanName: human,
      rivalNames: [fourth, second, third],
      usedRivalNames: [first, second, third, fourth],
    })).toEqual({
      total: 12, active: 3, fielded: 4, defeated: 1, remaining: 9,
    })

    // 9 个被换下、最后三位在座：再淘汰 1 个就触发终局
    expect(resolveRivalProgress({
      humanName: human,
      rivalNames: RIVAL_SEED_NAMES.slice(-3),
      usedRivalNames: RIVAL_SEED_NAMES,
    })).toEqual({
      total: 12, active: 3, fielded: 12, defeated: 9, remaining: 1,
    })

    // 本家选了特产角色（first）：对手池 11 个，且 used 里混入本家名不算数
    expect(resolveRivalProgress({
      humanName: first,
      rivalNames: [second, third, fourth],
      usedRivalNames: [first, second, third, fourth],
    })).toEqual({
      total: 11, active: 3, fielded: 3, defeated: 0, remaining: 9,
    })

    // 新一轮开局后 used 只剩当前在座 3 家：进度归零
    const reset = resolveRivalProgress({ humanName: human, rivalNames: [first, second, third], usedRivalNames: [first, second, third] })
    expect(reset.defeated).toBe(0)
    expect(reset.remaining).toBe(10)
  })
})
