import { describe, expect, it } from 'vitest'
import { computeTuiJingJokers, JIANAN_RULESET, scoreFan } from './jiananRules'
import {
  canHuAfterTuiJingPass,
  canTuiJingSelfDrawWin,
  canTuiJingWinOnDiscard,
  computeJingDeltas,
  computeJingHoldings,
  createTuiJingPassState,
  describeJingSettlement,
  isTuiJingDeutsch,
  jingBasePayment,
  jingPaymentPerPayer,
  jokerSelfDrawHitsCap,
  noteTuiJingPassedHu,
  noteTuiJingPassedPeng,
  resetTuiJingPassState,
} from './tuijingRules'
import { convertDeltasToYuan } from '../../core/local/tableMoney'
import type { GamePlayer, TileType } from '../../core/contracts/types'

const FLAGS = {
  dealer: false, selfDraw: false, robbedKong: false, kongBloom: false, tianhu: false, dihu: false,
}

describe('推精定精：翻出的牌往后推', () => {
  it('一万 → 正二万 / 副三万', () => {
    expect(computeTuiJingJokers('m1')).toEqual(['m2', 'm3'])
  })
  it('九筒循环 → 正一筒 / 副二筒', () => {
    expect(computeTuiJingJokers('p9')).toEqual(['p1', 'p2'])
  })
  it('北风循环 → 正东风 / 副南风', () => {
    expect(computeTuiJingJokers('north')).toEqual(['east', 'south'])
  })
  it('白板循环 → 正中 / 副发', () => {
    expect(computeTuiJingJokers('white')).toEqual(['red', 'green'])
  })
})

describe('精分每局必算', () => {
  const jokers = ['m2', 'm3'] as TileType[]

  it('正精2分副精1分，精分=正×2+副×1', () => {
    const holdings = computeJingHoldings([['m2', 'm2', 'm3'], [], [], []], jokers)
    expect(holdings[0]).toMatchObject({ mainCount: 2, viceCount: 1, jingCount: 3, jingScore: 5 })
  })

  it('普通精分三家各付（正精2、副精1，无霸王）：各付各的精分', () => {
    // 正精 m2 两家有、副精 m3 两家有 → 两种精都不是独家，不触发霸王精。
    const holdings = computeJingHoldings([['m2'], ['m2', 'm3'], ['m3'], []], jokers)
    expect(holdings.map((item) => item.soleHolder)).toEqual([false, false, false, false])
    expect(holdings.map(jingPaymentPerPayer)).toEqual([2, 3, 1, 0])
    // 净额：0 家收 6 付 3+1=4 → +2；1 家收 9 付 2+1=3 → +6；2 家收 3 付 2+3=5 → -2；3 家付 6。
    expect(computeJingDeltas(holdings)).toEqual([2, 6, -2, -6])
  })

  it('霸王精：只有一家有精（其余三家正副精都没有）才触发，精分 ×2', () => {
    // 0 家独占全部精牌（正精+副精都在自己手里）→ 霸王 ×2，精分 3 ×2 = 6。
    const holdings = computeJingHoldings([['m2', 'm3'], [], [], []], jokers)
    expect(holdings[0]).toMatchObject({ soleHolder: true, jingScore: 3 })
    expect(holdings.map((item) => item.soleHolder)).toEqual([true, false, false, false])
    expect(holdings.map(jingPaymentPerPayer)).toEqual([6, 0, 0, 0])
    expect(computeJingDeltas(holdings)).toEqual([18, -6, -6, -6])

    // 只有副精也是霸王（不再区分正精/副精独家）。
    const viceOnly = computeJingHoldings([['m3'], [], [], []], jokers)
    expect(viceOnly[0]).toMatchObject({ soleHolder: true, jingScore: 1 })
    expect(jingPaymentPerPayer(viceOnly[0])).toBe(2)
    expect(computeJingDeltas(viceOnly)).toEqual([6, -2, -2, -2])
  })

  it('霸王精：自己有 2 张正精但外面任意一家有副精，就不算霸王精', () => {
    // 0 家 2 张正精（4 分），1 家 1 张副精（1 分）：两家都有精 → 都不是霸王，按普通精分结算。
    const holdings = computeJingHoldings([['m2', 'm2'], ['m3'], [], []], jokers)
    expect(holdings.map((item) => item.soleHolder)).toEqual([false, false, false, false])
    expect(holdings.map(jingPaymentPerPayer)).toEqual([4, 1, 0, 0])
    expect(computeJingDeltas(holdings)).toEqual([11, -1, -5, -5])
  })

  it('冲关按精分计算：精分 ≥5 → 每家 精分×(精分−3)', () => {
    // 5 分（2 正 + 1 副）→ 每家 10；别家也有两种精，避免霸王精 ×2。
    const fiveHoldings = computeJingHoldings([['m2', 'm2', 'm3'], ['m2', 'm3'], [], []], jokers)
    expect(fiveHoldings[0]).toMatchObject({ jingScore: 5, chongGuan: true, soleHolder: false })
    expect(jingBasePayment(fiveHoldings[0])).toBe(10)
    expect(jingPaymentPerPayer(fiveHoldings[0])).toBe(10)
    // 0 家应付 10、1 家应付 3：0 家 +30-3=+27；1 家 +9-10=-1；2/3 家各 -13。
    expect(computeJingDeltas(fiveHoldings)).toEqual([27, -1, -13, -13])

    // 6 分（3 正）→ 每家 18；别家放一张 m2 避免霸王精，且自家只有 3 张不触发杠精。
    const sixHoldings = computeJingHoldings([['m2', 'm2', 'm2'], ['m2'], [], []], jokers)
    expect(sixHoldings[0]).toMatchObject({ jingScore: 6, chongGuan: true, soleHolder: false })
    expect(jingBasePayment(sixHoldings[0])).toBe(18)
    expect(jingPaymentPerPayer(sixHoldings[0])).toBe(18)
    expect(computeJingDeltas(sixHoldings)).toEqual([52, -12, -20, -20])

    // 7 分（3 正 + 1 副）→ 每家 28。
    const sevenHoldings = computeJingHoldings([['m2', 'm2', 'm2', 'm3'], ['m2', 'm3'], [], []], jokers)
    expect(sevenHoldings[0]).toMatchObject({ jingScore: 7, chongGuan: true, soleHolder: false })
    expect(jingBasePayment(sevenHoldings[0])).toBe(28)
    expect(jingPaymentPerPayer(sevenHoldings[0])).toBe(28)
  })

  it('冲关 8 分（3 正 + 2 副）→ 每家 40，共 120', () => {
    const hand: TileType[] = ['m2', 'm2', 'm2', 'm3', 'm3']
    const holdings = computeJingHoldings([hand, ['m2', 'm3'], [], []], jokers)
    expect(holdings[0]).toMatchObject({ jingScore: 8, chongGuan: true, soleHolder: false })
    expect(jingBasePayment(holdings[0])).toBe(40)
  })

  it('杠精：4 张同一种精按杠分计（正精每家 40、副精每家 20），且不参与冲关/霸王倍率', () => {
    const mainKong = computeJingHoldings([['m2', 'm2', 'm2', 'm2'], [], [], []], jokers)
    expect(mainKong[0]).toMatchObject({ jingScore: 8, chongGuan: true, soleHolder: true, gangJingPerPayer: 40 })
    // 精分部分 8 → 冲关 40 → 霸王 ×2 = 80；杠精 40 不乘霸王/冲关。
    expect(jingBasePayment(mainKong[0])).toBe(40)
    expect(jingPaymentPerPayer(mainKong[0])).toBe(80)
    // 单家总应付 = 80 + 40 = 120。
    expect(computeJingDeltas(mainKong)).toEqual([360, -120, -120, -120])
    expect(describeJingSettlement(mainKong[0]).some((item) => item.label.includes('杠精 正精4张'))).toBe(true)

    const viceKong = computeJingHoldings([['m3', 'm3', 'm3', 'm3'], [], [], []], jokers)
    expect(viceKong[0]).toMatchObject({ jingScore: 4, chongGuan: false, soleHolder: true, gangJingPerPayer: 20 })
    // 副精 4 张：精分 4 → 霸王 ×2 = 8，再加杠精 20 → 每家 28。
    expect(computeJingDeltas(viceKong)).toEqual([84, -28, -28, -28])
  })

  it('杠精只看实际握在手里的牌：打出去留在牌河的精不算杠精', () => {
    const holdings = computeJingHoldings(
      [['m2', 'm2', 'm2', 'm2'], [], [], []],
      jokers,
      [['m2', 'm2'], [], [], []],
    )
    expect(holdings[0].gangJingPerPayer).toBe(0)
    expect(holdings[0].jingScore).toBe(8)
  })

  it('四家净额守恒', () => {
    const holdings = computeJingHoldings([['m2', 'm2'], ['m3'], ['m2'], []], jokers)
    const deltas = computeJingDeltas(holdings)
    expect(deltas.reduce((sum, value) => sum + value, 0)).toBe(0)
  })

  it('无精：四家都不动分', () => {
    const holdings = computeJingHoldings([['m1'], ['p1'], ['s1'], ['east']], jokers)
    expect(computeJingDeltas(holdings)).toEqual([0, 0, 0, 0])
  })
})

describe('过手（失碰 / 漏胡）状态', () => {
  it('失碰后锁定，过手（自己下回合）清零', () => {
    const state = createTuiJingPassState()
    expect(state).toEqual({ pengLocked: false, huFloor: null })
    noteTuiJingPassedPeng(state)
    expect(state.pengLocked).toBe(true)
    resetTuiJingPassState(state)
    expect(state).toEqual({ pengLocked: false, huFloor: null })
  })

  it('漏胡：放过胡分后，只能胡严格更高的胡分', () => {
    const state = createTuiJingPassState()
    noteTuiJingPassedHu(state, 2)
    expect(state.huFloor).toBe(2)
    expect(canHuAfterTuiJingPass(state, 2)).toBe(false)
    expect(canHuAfterTuiJingPass(state, 1)).toBe(false)
    expect(canHuAfterTuiJingPass(state, 4)).toBe(true)
    // 再次放过更高胡分的牌，门槛抬高到两者较大值。
    noteTuiJingPassedHu(state, 4)
    expect(canHuAfterTuiJingPass(state, 4)).toBe(false)
    expect(canHuAfterTuiJingPass(state, 8)).toBe(true)
    resetTuiJingPassState(state)
    expect(canHuAfterTuiJingPass(state, 1)).toBe(true)
  })
})

describe('德国', () => {
  const jokers = ['m2', 'm3'] as TileType[]
  const noJokerHand: TileType[] = [
    'm1', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's5', 's6', 's7', 'east', 'east', 'west', 'west',
  ]

  it('胡牌无精 → 德国', () => {
    expect(isTuiJingDeutsch(noJokerHand, jokers)).toBe(true)
    expect(isTuiJingDeutsch([...noJokerHand, 'm2'], jokers)).toBe(false)
  })

  it('德国：牌型得分（平胡 1 × 德国 2 = 2）算完后 +5 底注 = 7 倍', () => {
    // 合法平胡 4 面子 + 1 将，且不含 m2/m3（推精正副精）：m1刻 + m4m5m6 + p4p5p6 + s7s8s9 + east将。
    const hand: TileType[] = [
      'm1', 'm1', 'm1', 'm4', 'm5', 'm6', 'p4', 'p5', 'p6', 's7', 's8', 's9', 'east', 'east',
    ]
    const normal = scoreFan(hand, 0, ['p1', 'p9'], FLAGS)!
    const deutsch = scoreFan(hand, 0, ['p1', 'p9'], FLAGS, [], [], undefined, true)!
    expect(normal.fan).toBe(1)
    expect(deutsch.fan).toBe(7)
    // 牌型得分 = 平胡 1 × 德国 2 = 2 进收付表基数（H=200，庄 400 / 闲 200）；
    // 算完后 +5 底注 = 500 原始分以 bonusPerPayer 固定加到每家（不再吃德国/庄家/点炮翻倍）。
    expect(normal.settlement).toEqual({ H: 100, dealerPays: 200, nonDealerPays: 100, total: 500 })
    expect(deutsch.settlement).toEqual({
      H: 200, dealerPays: 400, nonDealerPays: 200, total: 2500, bonusPerPayer: 500,
    })
    expect(deutsch.patterns.some((item) => item.label === '德国')).toBe(true)
    expect(deutsch.patterns.some((item) => item.label === '德国 +5 底注（算完倍数后加）')).toBe(true)
  })

  it('德国 +5 底注在牌型得分算完后固定加：闲家自摸平胡德国闲付 9 元、庄付 13 元', () => {
    const makePlayers = (): GamePlayer[] => [0, 1, 2, 3].map((seat) => ({
      name: `p${seat}`, avatar: '', score: 2000, seat, hand: [], discards: [], melds: [], redCount: 0, drawnTileIndex: -1,
    }))
    const hand: TileType[] = [
      'm1', 'm1', 'm1', 'm4', 'm5', 'm6', 'p4', 'p5', 'p6', 's7', 's8', 's9', 'east', 'east',
    ]
    const selfDraw = { ...FLAGS, selfDraw: true }
    // 闲家(1) 自摸平胡德国：牌型得分 = 平胡 1 × 自摸 2 × 德国 2 = 4，算完后 +5 底注 = 9 倍（展示倍数）。
    // 收付表基数 H=200（德国 2 倍），闲家自摸两闲各付 2H=400、庄付 4H=800；
    // +5 底注固定 500 原始分加到每家：两闲各 900（9 元）、庄 1300（13 元），赢家 +3100。
    const deutsch = scoreFan(hand, 0, ['p1', 'p9'], selfDraw, [], [], undefined, true)!
    expect(deutsch.fan).toBe(9)
    const players = makePlayers()
    JIANAN_RULESET.score.applyWinSettlement!(players, 1, deutsch.settlement, 0, null)
    const rawDeltas = players.map((player) => player.score - 2000)
    expect(rawDeltas).toEqual([-1300, 3100, -900, -900])

    const normal = scoreFan(hand, 0, ['p1', 'p9'], selfDraw)!
    const normalPlayers = makePlayers()
    JIANAN_RULESET.score.applyWinSettlement!(normalPlayers, 1, normal.settlement, 0, null)
    const normalDeltas = normalPlayers.map((player) => player.score - 2000)
    expect(normalDeltas).toEqual([-400, 800, -200, -200])
    // 1 元底注换算成元：庄 -13、赢家 +31、两闲各 -9，四家零和。
    expect(convertDeltasToYuan(rawDeltas, 1, 100)).toEqual([-13, 31, -9, -9])
  })

  it('闲家点炮平胡德国、博 1 张副精：点炮者 (1×2×2+5)×2=18，庄 18，另一闲 (1×2+5)×2=14', () => {
    const players: GamePlayer[] = [0, 1, 2, 3].map((seat) => ({
      name: `p${seat}`, avatar: '', score: 2000, seat, hand: [], discards: [], melds: [], redCount: 0, drawnTileIndex: -1,
    }))
    const hand: TileType[] = [
      'm1', 'm1', 'm1', 'm4', 'm5', 'm6', 'p4', 'p5', 'p6', 's7', 's8', 's9', 'east', 'east',
    ]
    // 闲家(1) 胡闲家(2) 点炮、已博 1 张副精（×2）、德国：
    // 点炮者：平胡 1 × 点炮 2 × 德国 2 = 4，+5 底注 = 9，× 博精 2 = 18 元；
    // 庄家（与庄家相关的一笔 ×2）：同样 18 元；另一闲家：(1×2+5)×2 = 14 元；赢家共收 50 元。
    const bo = { mainCount: 0, viceCount: 1, multiplier: 2 }
    const deutsch = scoreFan(hand, 0, ['p1', 'p9'], FLAGS, [], [], bo, true)!
    expect(deutsch.fan).toBe(14)
    JIANAN_RULESET.score.applyWinSettlement!(players, 1, deutsch.settlement, 0, 2)
    expect(players.map(({ score }) => score)).toEqual([200, 7000, 200, 600])
    expect(players.map((player) => player.score - 2000).map((delta) => delta / 100)).toEqual([-18, 50, -18, -14])
  })
})

describe('有精平胡只能自摸', () => {
  const jokers = ['m2', 'm3'] as TileType[]
  // 含精 m2 的 13 张听牌：精补 m3 成 m2m3m4，另 p2p3p4/s7s8s9/north刻 + east 将，听 p2 之外；
  // 这里直接让 evaluateBasePattern 判成平胡即可，胡牌张用 p5 验证。
  const handWithJoker: TileType[] = [
    'm2', 'm4', 'm5', 'p2', 'p3', 's7', 's8', 's9', 'north', 'north', 'north', 'east', 'east',
  ]

  it('有精平胡点炮被拒', () => {
    expect(canTuiJingWinOnDiscard(true, handWithJoker, 'p4', 0, jokers, [])).toBe(false)
  })

  it('有精七对子（精当万能牌）也不能点炮', () => {
    // 一二筒/一二索/东西南各一对 + 单张 m2（正精）+ 北风；精补北风成第七对。
    const hand: TileType[] = [
      'm1', 'm1', 'p1', 'p1', 's1', 's1', 'east', 'east', 'south', 'south', 'west', 'west', 'm2',
    ]
    expect(canTuiJingWinOnDiscard(true, hand, 'north', 0, jokers, [])).toBe(false)
  })

  it('无精且已博精（牌河有精）才能点炮放行', () => {
    const noJoker: TileType[] = [
      'm1', 'm4', 'm5', 'p2', 'p3', 's7', 's8', 's9', 'north', 'north', 'north', 'east', 'east',
    ]
    expect(canTuiJingWinOnDiscard(true, noJoker, 'p4', 0, jokers, [], [], ['m2'])).toBe(true)
    expect(canTuiJingWinOnDiscard(true, noJoker, 'p4', 0, jokers, [], [], ['m3'])).toBe(true)
  })

  it('无精但没博精：不能点炮，只能自摸', () => {
    const noJoker: TileType[] = [
      'm1', 'm4', 'm5', 'p2', 'p3', 's7', 's8', 's9', 'north', 'north', 'north', 'east', 'east',
    ]
    expect(canTuiJingWinOnDiscard(true, noJoker, 'p4', 0, jokers, [])).toBe(false)
    expect(canTuiJingWinOnDiscard(true, noJoker, 'p4', 0, jokers, [], [], ['p9', 's1'])).toBe(false)
  })

  it('底座已拒绝的听任意，推精不会放行', () => {
    expect(canTuiJingWinOnDiscard(false, handWithJoker, 'p4', 0, jokers, [])).toBe(false)
  })
})

describe('德国：精全部还原', () => {
  const jokers = ['m2', 'm3'] as TileType[]
  // 正精 m2、副精 m3 都在一二三/四五六万里按本来的牌面用，没当万能牌。
  const restoredHand: TileType[] = [
    'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's7', 's8', 's9', 'east', 'east',
  ]

  it('手里有精但全部按本牌面成胡 → 算德国', () => {
    expect(isTuiJingDeutsch(restoredHand, jokers)).toBe(true)
    expect(isTuiJingDeutsch([...restoredHand.slice(0, 13), 'm2'], jokers)).toBe(false)
  })

  it('精还原的平胡不能点炮（点炮/抢杠只允许手牌无精，即使已博精）', () => {
    const hand13 = restoredHand.slice(0, 13)
    expect(canTuiJingWinOnDiscard(true, hand13, 'east', 0, jokers, [], [], ['m2'])).toBe(false)
  })

  it('手牌无精但点炮牌本身是精，同样不能抓炮', () => {
    const noJoker: TileType[] = [
      'm1', 'm4', 'm5', 'p2', 'p3', 's7', 's8', 's9', 'north', 'north', 'north', 'east', 'east',
    ]
    expect(canTuiJingWinOnDiscard(true, noJoker, 'm2', 0, jokers, [])).toBe(false)
  })

  it('副露里有精（杠精）也不能点炮', () => {
    const noJoker: TileType[] = [
      'm1', 'm4', 'm5', 'p2', 'p3', 's7', 's8', 's9', 'north', 'north', 'north', 'east', 'east',
    ]
    expect(canTuiJingWinOnDiscard(true, noJoker, 'p4', 0, jokers, [], ['m2', 'm2', 'm2', 'm2'])).toBe(false)
  })

  it('精还原不需要博精也能自摸', () => {
    expect(canTuiJingSelfDrawWin(restoredHand, 0, jokers, [])).toBe(true)
  })

  it('大七对里精按原牌面用（含精刻子/副露刻子）也算德国', () => {
    // 正精 m2 三张当 m2 刻子，其余三刻一将，按原牌面就是大七对（不是拿精当万能牌）。
    const closed: TileType[] = [
      'm2', 'm2', 'm2', 'p5', 'p5', 'p5', 's7', 's7', 's7', 'east', 'east', 'east', 'north', 'north',
    ]
    expect(isTuiJingDeutsch(closed, jokers)).toBe(true)
    expect(canTuiJingSelfDrawWin(closed, 0, jokers, [])).toBe(true)
    // 带两副刻子副露（全刻/杠）的大七对，精仍是原牌面。
    const open: TileType[] = ['m2', 'm2', 'm2', 'p5', 'p5', 'p5', 'north', 'north']
    expect(isTuiJingDeutsch(open, jokers, 2, 2)).toBe(true)
    expect(canTuiJingSelfDrawWin(open, 2, jokers, [], 2)).toBe(true)
  })

  it('精还原按德国结算：牌型得分（平胡 1 × 德国 2）算完 +5 底注 = 7 倍', () => {
    const score = scoreFan(restoredHand, 0, jokers, FLAGS)! as ReturnType<typeof scoreFan>
    expect(score).not.toBeNull()
    const deutsch = scoreFan(restoredHand, 0, jokers, FLAGS, [], [], undefined, isTuiJingDeutsch(restoredHand, jokers))!
    expect(deutsch.fan).toBe(7)
    expect(deutsch.patterns.some((item) => item.label === '德国')).toBe(true)
    expect(deutsch.patterns.some((item) => item.label === '德国 +5 底注（算完倍数后加）')).toBe(true)
    expect(score.settlement).toEqual({ H: 100, dealerPays: 200, nonDealerPays: 100, total: 500 })
    expect(deutsch.settlement).toEqual({
      H: 200, dealerPays: 400, nonDealerPays: 200, total: 2500, bonusPerPayer: 500,
    })
  })
})

describe('手牌有精不能胡：博精也不行，精还原可以', () => {
  const jokers = ['m2', 'm3'] as TileType[]
  const handWithJoker: TileType[] = [
    'm2', 'm4', 'm5', 'p2', 'p3', 's7', 's8', 's9', 'north', 'north', 'north', 'east', 'east',
  ]
  const winHand = [...handWithJoker, 'p4'] as TileType[]

  it('有精非精还原：不能自摸', () => {
    expect(canTuiJingSelfDrawWin(winHand, 0, jokers, [])).toBe(false)
  })

  it('牌河里留着打出去的精也不能让有精手牌胡牌', () => {
    expect(canTuiJingSelfDrawWin(winHand, 0, jokers, ['p9', 'm2'])).toBe(false)
  })

  it('无精牌面可以自摸', () => {
    const noJoker: TileType[] = [
      'm1', 'm4', 'm5', 'p2', 'p3', 'p4', 's7', 's8', 's9', 'north', 'north', 'north', 'east', 'east',
    ]
    expect(canTuiJingSelfDrawWin(noJoker, 0, jokers, [])).toBe(true)
  })

  it('精全部还原的自摸可以胡', () => {
    const restored: TileType[] = [
      'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's7', 's8', 's9', 'east', 'east',
    ]
    expect(canTuiJingSelfDrawWin(restored, 0, jokers, [])).toBe(true)
    expect(canTuiJingSelfDrawWin(restored, 0, jokers, ['p9', 'm3'])).toBe(true)
  })
})

describe('带精自摸：至少一家被封顶 300 才放行', () => {
  const jokers: TileType[] = ['m2', 'm3']
  // 七星十三烂（4 番）缺一张，用副精 m3 当万能牌补（带精非德国）。
  const qiXingWithJoker: TileType[] = [
    'east', 'south', 'west', 'north', 'red', 'green', 'white',
    'm1', 'm3', 'm7', 'p2', 'p5', 'p8', 's1',
  ]

  it('带精大牌自摸 + 博精够大，至少一家原本应付超过 300 → 放行', () => {
    expect(isTuiJingDeutsch(qiXingWithJoker, jokers)).toBe(false)
    // 七星 4 番 × 博精 2 正 1 副（×32）= 128 底；闲家自摸，庄家原本付 4×128=512 元 → 封顶 300。
    expect(jokerSelfDrawHitsCap({
      winHand: qiXingWithJoker,
      exposedMeldCount: 0,
      jokers,
      discards: ['m2', 'm2', 'm3'],
      isDealer: false,
    })).toBe(true)
  })

  it('同样大牌但博精不够、没人被打爆 → 不放行', () => {
    // 只博 1 张正精（×4）：七星 4 番 × 4 = 16 底，闲家自摸庄家只付 64 元，没人到 300。
    expect(jokerSelfDrawHitsCap({
      winHand: qiXingWithJoker,
      exposedMeldCount: 0,
      jokers,
      discards: ['m2'],
      isDealer: false,
    })).toBe(false)
    // 无博精、非庄自摸：七星 4 番，庄家付 16 元。
    expect(jokerSelfDrawHitsCap({
      winHand: qiXingWithJoker,
      exposedMeldCount: 0,
      jokers,
      discards: [],
      isDealer: false,
    })).toBe(false)
  })

  it('普通带精平胡自摸远不到 300，不放行', () => {
    const hand: TileType[] = [
      'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's7', 's8', 's9', 'east', 'm2',
    ]
    // 带精平胡（m1/m4 等按原样，最后一张精 m2 配 east?）——直接确认不代表大牌：无博精、非庄。
    expect(isTuiJingDeutsch(hand, jokers)).toBe(false)
    expect(jokerSelfDrawHitsCap({
      winHand: hand,
      exposedMeldCount: 0,
      jokers,
      discards: [],
      isDealer: false,
    })).toBe(false)
  })
})
