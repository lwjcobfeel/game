import { describe, expect, it } from 'vitest'
import { RIVAL_SEED_NAMES } from './localGameConfig'
import {
  DEFAULT_BASE_AMOUNT,
  STARTING_BALANCE,
  alignTableBalance,
  averageNetPerRound,
  bankExcessBalance,
  convertDeltasToYuan,
  isBroke,
  normalizeBalance,
  normalizeRivalRoster,
  normalizeRoundsPlayed,
  quoteHumanReentry,
  resolveAiBankruptcies,
  resolveHumanReentry,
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

  it('场均净收益 = 净收益 ÷ 出场局数：0 局按 1 局算，避免除以 0', () => {
    expect(averageNetPerRound(600, 30)).toBe(20)
    expect(averageNetPerRound(150, 2)).toBe(75)
    expect(averageNetPerRound(-60, 0)).toBe(-60)
    expect(averageNetPerRound(500, Number.NaN)).toBe(500)
    expect(normalizeRoundsPlayed('bad')).toBe(0)
    expect(normalizeRoundsPlayed(-3)).toBe(0)
    expect(normalizeRoundsPlayed(3.9)).toBe(3)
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

  it('起始资金固定 1000 元（本家与对手同额），余额兜底也用 1000', () => {
    expect(STARTING_BALANCE).toBe(1000)
    expect(startingBalance()).toBe(1000)
    expect(normalizeBalance(undefined)).toBe(1000)
    expect(normalizeBalance('bad')).toBe(1000)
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
    expect(bankExcessBalance(1650, 'bad')).toEqual({ balance: 1000, banked: 650 })
  })

  it('换人余额对齐：高于上限自动存入，低于上限先用存入补足，存入不足补多少算多少，无存入不补', () => {
    expect(alignTableBalance(499, 915, 500)).toEqual({ balance: 500, banked: 914 })
    expect(alignTableBalance(475, 97, 500)).toEqual({ balance: 500, banked: 72 })
    expect(alignTableBalance(300, 40, 500)).toEqual({ balance: 340, banked: 0 })
    expect(alignTableBalance(475, 0, 500)).toEqual({ balance: 475, banked: 0 })
    expect(alignTableBalance(800, 20, 500)).toEqual({ balance: 500, banked: 320 })
  })

  it('AI 破产换新：存活的残血座位用各自存入补到起始资金（总资产不变），新对手带起始资金进场、出场局数归零', () => {
    const outcome = resolveAiBankruptcies({
      seats: [
        { name: first, balance: -60, banked: 20, rounds: 12 },
        { name: second, balance: 475, banked: 97, rounds: 8 },
        { name: third, balance: 300, banked: 40, rounds: 6 },
      ],
      usedRivalNames: [first, second, third],
      humanName: human,
      humanBalance: 499,
      humanBanked: 915,
      humanRounds: 15,
      aiBalance: 500,
    })
    expect(outcome.endgame).toBe(false)
    expect(outcome.replaced).toBe(true)
    expect(outcome.eliminated).toEqual([{ name: first, total: -40, balance: -60, banked: 20, rounds: 12 }])
    expect(outcome.humanBalance).toBe(500)
    expect(outcome.humanBanked).toBe(914)
    expect(outcome.seats).toEqual([
      { name: fourth, balance: 500, banked: 0, rounds: 0 },
      { name: second, balance: 500, banked: 72, rounds: 8 },
      { name: third, balance: 340, banked: 0, rounds: 6 },
    ])
    // 每个座位「桌上余额 + 存入」总资产保持不变
    expect([outcome.humanBalance + outcome.humanBanked, ...outcome.seats.map((seat) => seat.balance + seat.banked)]).toEqual([
      1414, 500, 572, 340,
    ])
  })

  it('AI 破产换新：新人带起始资金进场，在场者超过上限的余额截断自动存入', () => {
    const outcome = resolveAiBankruptcies({
      seats: [
        { name: first, balance: 0, banked: 10, rounds: 5 },
        { name: second, balance: 850, banked: 20, rounds: 3 },
        { name: third, balance: 1150, banked: 0, rounds: 2 },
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
    expect(outcome.seats[0]).toEqual({ name: fourth, balance: 50, banked: 0, rounds: 0 })
    expect(outcome.seats[1]).toEqual({ name: second, balance: 50, banked: 820, rounds: 3 })
    expect(outcome.seats[2]).toEqual({ name: third, balance: 50, banked: 1100, rounds: 2 })
    expect(outcome.humanBalance).toBe(50)
    expect(outcome.humanBanked).toBe(25)
    expect(outcome.eliminated).toEqual([{ name: first, total: 10, balance: 0, banked: 10, rounds: 5 }])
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
    expect(replaced.eliminated).toEqual([{ name: first, total: -40, balance: -60, banked: 20, rounds: 0 }])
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
    expect(outcome.seats[1]).toEqual({ name: second, balance: 40, banked: 0, rounds: 0 })
    expect(outcome.seats[2]).toEqual({ name: third, balance: 50, banked: 10, rounds: 0 })
  })

  it('未传起始资金时按默认 1000 元算（1 元场）', () => {
    const outcome = resolveAiBankruptcies({
      seats: [
        { name: first, balance: 0 },
        { name: second, balance: 1850 },
        { name: third, balance: 2150 },
      ],
      usedRivalNames: [first, second, third],
      humanName: human,
    })
    expect(outcome.seats[0]).toEqual({ name: fourth, balance: 1000, banked: 0, rounds: 0 })
    expect(outcome.seats[1]).toEqual({ name: second, balance: 1000, banked: 850, rounds: 0 })
  })

  it('无新对手可换（最后三位中有人被打光）进入终局：所有座位按场均净收益排名（被打光者也在榜），本家夺冠才通关', () => {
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
      { name: seated[2], isHuman: false, balance: 50, banked: 855, total: 905, rounds: 0, net: 855, averageNet: 855, rank: 1 },
      { name: human, isHuman: true, balance: 50, banked: 80, total: 130, rounds: 0, net: 80, averageNet: 80, rank: 2 },
      { name: seated[1], isHuman: false, balance: 40, banked: 30, total: 70, rounds: 0, net: 20, averageNet: 20, rank: 3 },
      { name: seated[0], isHuman: false, balance: -12, banked: 0, total: -12, rounds: 0, net: -62, averageNet: -62, rank: 4 },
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

  it('终局场均净收益相同时本家优先夺冠，其次总资产高者', () => {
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

  it('终局按场均净收益排名：后来上场的高效对手总资产更低，也能排到早场积累者前面', () => {
    const pool = [...RIVAL_SEED_NAMES]
    const seated = pool.slice(-3)
    const outcome = resolveAiBankruptcies({
      seats: [
        // 最后一位上场的高档位对手：只打了 2 局就净赢 150 元（场均 +75）
        { name: seated[2], balance: 1650, banked: 0, rounds: 2 },
        // 早早上场一直在的对手：打了 30 局、总资产更高（2100），但场均只有 +20
        { name: seated[1], balance: 1500, banked: 600, rounds: 30 },
        // 被打光：出场 10 局共净亏 1510 元（场均 -151）
        { name: seated[0], balance: -10, banked: 0, rounds: 10 },
      ],
      usedRivalNames: pool,
      humanName: human,
      humanBalance: 1500,
      humanBanked: 0,
      humanRounds: 10,
      aiBalance: 1500,
    })
    expect(outcome.endgame).toBe(true)
    expect(outcome.standings).toEqual([
      { name: seated[2], isHuman: false, balance: 1500, banked: 150, total: 1650, rounds: 2, net: 150, averageNet: 75, rank: 1 },
      { name: seated[1], isHuman: false, balance: 1500, banked: 600, total: 2100, rounds: 30, net: 600, averageNet: 20, rank: 2 },
      { name: human, isHuman: true, balance: 1500, banked: 0, total: 1500, rounds: 10, net: 0, averageNet: 0, rank: 3 },
      { name: seated[0], isHuman: false, balance: -10, banked: 0, total: -10, rounds: 10, net: -1510, averageNet: -151, rank: 4 },
    ])
    // 总资产更高的早场对手不再自动夺冠
    expect(outcome.standings[0].total).toBeLessThan(outcome.standings[1].total)
    expect(outcome.humanChampion).toBe(false)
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

describe('tableMoney 本家破产重新入场', () => {
  const [first, second, third] = RIVAL_SEED_NAMES

  it('入场报价：总资产 = 结算后余额（负余额照扣）+ 存入，≥ 起始资金才可入场', () => {
    // 总资产 1140：余额回到 1000，剩余存入 140
    expect(quoteHumanReentry(-60, 1200, 1000)).toEqual({ canReenter: true, total: 1140, balance: 1000, banked: 140 })
    // 刚好 1000：存入全部用于重新入场
    expect(quoteHumanReentry(-60, 1060, 1000)).toEqual({ canReenter: true, total: 1000, balance: 1000, banked: 0 })
    // 负余额照扣：存入 1200 但欠 300，总资产 900 不足 1000，不能入场（不能凭空抹掉负余额）
    expect(quoteHumanReentry(-300, 1200, 1000)).toEqual({ canReenter: false, total: 900, balance: -300, banked: 1200 })
    // 只看存入够 1000 也不行：余额 -60、存入 1000 总资产 940
    expect(quoteHumanReentry(-60, 1000, 1000).canReenter).toBe(false)
    // 0 余额且存入 1000 刚好可入场
    expect(quoteHumanReentry(0, 1000, 1000)).toEqual({ canReenter: true, total: 1000, balance: 1000, banked: 0 })
  })

  it('重新入场：余额回到起始资金、剩余存入 = 总资产 − 起始资金；三家按换人规则对齐，总资产均不变', () => {
    const outcome = resolveHumanReentry({
      humanBalance: -60,
      humanBanked: 1200,
      aiBalance: 500,
      seats: [
        { name: first, balance: 850, banked: 20, rounds: 3 },
        { name: second, balance: 300, banked: 40, rounds: 6 },
        { name: third, balance: 475, banked: 97, rounds: 2 },
      ],
    })
    expect(outcome.reentered).toBe(true)
    expect(outcome.total).toBe(1140)
    expect(outcome.humanBalance).toBe(500)
    expect(outcome.humanBanked).toBe(640)
    expect(outcome.seats).toEqual([
      { name: first, balance: 500, banked: 370, rounds: 3 },
      { name: second, balance: 340, banked: 0, rounds: 6 },
      { name: third, balance: 500, banked: 72, rounds: 2 },
    ])
    // 入场前后各座位总资产不变（本家 1140，三家 870 / 340 / 572）
    expect(outcome.humanBalance + outcome.humanBanked).toBe(1140)
    expect(outcome.seats.map((seat) => seat.balance + seat.banked)).toEqual([870, 340, 572])
  })

  it('总资产不足时不能入场：本家与三家原样返回', () => {
    const outcome = resolveHumanReentry({
      humanBalance: -300,
      humanBanked: 1200,
      aiBalance: 1000,
      seats: [
        { name: first, balance: 1500, banked: 0, rounds: 3 },
        { name: second, balance: 300, banked: 0, rounds: 6 },
      ],
    })
    expect(outcome.reentered).toBe(false)
    expect(outcome.total).toBe(900)
    expect(outcome.humanBalance).toBe(-300)
    expect(outcome.humanBanked).toBe(1200)
    expect(outcome.seats).toEqual([
      { name: first, balance: 1500, banked: 0, rounds: 3 },
      { name: second, balance: 300, banked: 0, rounds: 6 },
    ])
  })

  it('本家待选择重新入场时，换人对齐不提前把本家自动补回起始资金（alignHuman=false）', () => {
    const params = {
      seats: [
        { name: first, balance: -60, banked: 20, rounds: 12 },
        { name: second, balance: 850, banked: 20, rounds: 3 },
        { name: third, balance: 300, banked: 40, rounds: 6 },
      ],
      usedRivalNames: [first, second, third],
      humanName: '吉州薄酥',
      humanBalance: -60,
      humanBanked: 1200,
      humanRounds: 15,
      aiBalance: 1000,
    }
    const skipped = resolveAiBankruptcies({ ...params, alignHuman: false })
    expect(skipped.replaced).toBe(true)
    // 三家照常对齐（含换上的新对手），本家保留负数余额与存入，等玩家选择
    expect(skipped.humanBalance).toBe(-60)
    expect(skipped.humanBanked).toBe(1200)
    expect(skipped.seats[1]).toMatchObject({ name: second, balance: 870, banked: 0 })
    // 默认仍按换人规则对齐本家（总资产 1140 → 余额 1000、存入 140）
    const aligned = resolveAiBankruptcies(params)
    expect(aligned.humanBalance).toBe(1000)
    expect(aligned.humanBanked).toBe(140)
  })
})
