import { describe, expect, it } from 'vitest'
import type { TileType } from '../../core/contracts/types'
import { sortTilesWithJokers } from '../../core/rules/tiles'
import {
  canChi,
  canPeng,
  canRobKong,
  canWinOnDiscard,
  computeBoJing,
  computeJokers,
  concealedKongs,
  evaluateBasePattern,
  isAnyWait,
  isQiXingShiSanLan,
  isSevenPairs,
  isShiSanLan,
  isWinningHand,
  JIANAN_RULESET,
  nextInSequence,
  scoreFan,
  tuijingPatternOptions,
  waitingTiles,
  winPayments,
} from './jiananRules'

// 通用癞子（避免出现在绝大多数构造手牌中）
const JOKERS: TileType[] = ['white', 'red']
const OTHER: TileType[] = ['north', 'west']

describe('癞子计算', () => {
  it('精牌在手牌排序中固定排在最左侧', () => {
    expect(sortTilesWithJokers(['m3', 'white', 'm1', 'red', 'p2'], ['white', 'red']))
      .toEqual(['red', 'white', 'm1', 'm3', 'p2'])
  })
  it('数牌 9 循环回 1', () => {
    expect(nextInSequence('m9')).toBe('m1')
    expect(nextInSequence('p3')).toBe('p4')
  })
  it('风牌循环：北 → 东', () => {
    expect(nextInSequence('north')).toBe('east')
  })
  it('箭牌循环：白 → 中', () => {
    expect(nextInSequence('white')).toBe('red')
  })
  it('翻精 = 指示牌 + 同序下一张', () => {
    expect(computeJokers('m5')).toEqual(['m5', 'm6'])
    expect(computeJokers('white')).toEqual(['white', 'red'])
    expect(sortTilesWithJokers(['white', 'm1', 'm5', 'm6'], computeJokers('m5')))
      .toEqual(['m5', 'm6', 'm1', 'white'])
  })
  it('白板翻精：精牌 = 白板 + 红中（白板作精，可替代任意牌）', () => {
    expect(computeJokers('white')).toEqual(['white', 'red'])
    // 绿发翻精：顺延到白板 → 白板也是精（替代任意牌）。
    expect(computeJokers('green')).toEqual(['green', 'white'])
  })
})

describe('平胡面子分解', () => {
  it('白板只能替代精牌或白板本身，不能替代普通牌', () => {
    const ordinaryGap: TileType[] = ['m1', 'm2', 'white', 'm4', 'm5', 'm6', 'p3', 'p4', 'p5', 's7', 's7', 's7', 'east', 'east']
    const jokerGap: TileType[] = ['m1', 'm2', 'white', 'm4', 'm5', 'm6', 'p3', 'p4', 's7', 's7', 's7', 'east', 'east', 'p1']
    expect(isWinningHand(ordinaryGap, 0, ['p1', 'p2'], [], ['white'])).toBe(false)
    expect(isWinningHand(jokerGap, 0, ['p1', 'p2'], [], ['white'])).toBe(true)
  })
  it('标准 4 面子 + 对子（无癞子）', () => {
    const hand: TileType[] = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's7', 's7', 's7', 'east', 'east']
    expect(isWinningHand(hand, 0, JOKERS)).toBe(true)
  })
  it('癞子补顺子缺张', () => {
    const hand: TileType[] = ['m1', 'm2', 'north', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's7', 's7', 's7', 's9', 's9']
    expect(isWinningHand(hand, 0, ['north', 'white'])).toBe(true)
  })
  it('癞子补刻子缺张', () => {
    const hand: TileType[] = ['east', 'east', 'north', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's7', 's7', 's7', 's9', 's9']
    expect(isWinningHand(hand, 0, ['north', 'white'])).toBe(true)
  })
  it('两张癞子做将牌', () => {
    const hand: TileType[] = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's7', 's7', 's7', 'north', 'white']
    expect(isWinningHand(hand, 0, ['north', 'white'])).toBe(true)
  })
  it('单张 + 1 癞子做将牌', () => {
    const hand: TileType[] = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's7', 's7', 's7', 'east', 'north']
    expect(isWinningHand(hand, 0, ['north', 'white'])).toBe(true)
  })
  it('乱风顺：东南西任意三种不同风', () => {
    const hand: TileType[] = ['east', 'south', 'west', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's7', 's7', 's7', 'north', 'north']
    expect(isWinningHand(hand, 0, JOKERS)).toBe(true)
  })
  it('乱风顺：东 + 2 癞子补另两风', () => {
    const hand: TileType[] = ['east', 'north', 'white', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's7', 's7', 's7', 's9', 's9']
    expect(isWinningHand(hand, 0, ['north', 'white'])).toBe(true)
  })
  it('东刻子与乱风顺共存（同一张不被重复计入）', () => {
    const hand: TileType[] = ['east', 'east', 'east', 'south', 'west', 'north', 'm1', 'm2', 'm3', 'p1', 'p2', 'p3', 's9', 's9']
    expect(isWinningHand(hand, 0, JOKERS)).toBe(true)
  })
  it('风牌不足以成刻子或乱风顺时不误判为胡', () => {
    // 东南西北各 1：最多组一组乱风顺，剩余单风与 s1,s5 无法再成面子/对子
    const hand: TileType[] = ['east', 'south', 'west', 'north', 'm1', 'm2', 'm3', 'p1', 'p2', 'p3', 's1', 's5', 's9', 's9']
    expect(isWinningHand(hand, 0, JOKERS)).toBe(false)
  })
  it('三元顺：中发白一组面子', () => {
    const hand: TileType[] = ['red', 'green', 'white', 'm1', 'm2', 'm3', 'p1', 'p2', 'p3', 's7', 's7', 's7', 's9', 's9']
    expect(isWinningHand(hand, 0, OTHER)).toBe(true)
  })
  it('三元顺：发白 + 1 癞子补中（锚定非红字牌）', () => {
    const hand: TileType[] = ['green', 'white', 'north', 'm1', 'm2', 'm3', 'p1', 'p2', 'p3', 's7', 's7', 's7', 's9', 's9']
    expect(isWinningHand(hand, 0, ['north', 'red'])).toBe(true)
  })
  it('有副露时按 11 张判定', () => {
    const hand: TileType[] = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 's7', 's7', 's7', 'east', 'east']
    expect(isWinningHand(hand, 1, JOKERS)).toBe(true)
  })
  it('副露数与实际张数不符则不胡', () => {
    const hand: TileType[] = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 's7', 's7', 's7', 'east', 'east', 'north', 'south']
    expect(isWinningHand(hand, 1, JOKERS)).toBe(false)
  })
})

describe('七对子', () => {
  it('7 个自然对', () => {
    const hand: TileType[] = ['m1', 'm1', 'm2', 'm2', 'm3', 'm3', 'p1', 'p1', 'p2', 'p2', 's7', 's7', 'east', 'east']
    expect(isSevenPairs(hand, JOKERS)).toBe(true)
  })
  it('6 对 + 2 癞子成对', () => {
    const hand: TileType[] = ['m1', 'm1', 'm2', 'm2', 'm3', 'm3', 'p1', 'p1', 'p2', 'p2', 's7', 's7', 'north', 'white']
    expect(isSevenPairs(hand, ['north', 'white'])).toBe(true)
  })
  it('6 对 + 单张 + 1 癞子配对', () => {
    const hand: TileType[] = ['m1', 'm1', 'm2', 'm2', 'm3', 'm3', 'p1', 'p1', 'p2', 'p2', 's7', 's7', 'east', 'north']
    expect(isSevenPairs(hand, ['north', 'white'])).toBe(true)
  })
  it('刻子拆成对 + 单张，需癞子补', () => {
    const hand: TileType[] = ['m1', 'm1', 'm1', 'm2', 'm2', 'p1', 'p1', 'p2', 'p2', 'p3', 'p3', 's7', 's7', 'north']
    expect(isSevenPairs(hand, ['north', 'white'])).toBe(true)
  })
  it('2 个单张无癞子则不成', () => {
    const hand: TileType[] = ['m1', 'm1', 'm2', 'm2', 'm3', 'm3', 'p1', 'p1', 'p2', 'p2', 's7', 's7', 'east', 'north']
    expect(isSevenPairs(hand, JOKERS)).toBe(false)
  })
  it('13 张不成七对', () => {
    const hand: TileType[] = ['m1', 'm1', 'm2', 'm2', 'm3', 'm3', 'p1', 'p1', 'p2', 'p2', 's7', 's7', 'east']
    expect(isSevenPairs(hand, JOKERS)).toBe(false)
  })
})

describe('十三烂 / 七星十三烂', () => {
  const validShiSanLan: TileType[] = ['m1', 'm4', 'm7', 'p2', 'p5', 'p8', 's1', 's4', 's7', 'east', 'south', 'west', 'north', 'red']
  it('同花色相邻至少差 3', () => {
    expect(isShiSanLan(validShiSanLan)).toBe(true)
  })
  it('同花色出现差 1 则不成立', () => {
    const hand: TileType[] = ['m1', 'm2', 'm7', 'p2', 'p5', 'p8', 's1', 's4', 's7', 'east', 'south', 'west', 'north', 'red']
    expect(isShiSanLan(hand)).toBe(false)
  })
  it('精牌可以替代冲突牌面', () => {
    const hand: TileType[] = ['m1', 'm2', 'm7', 'p2', 'p5', 'p8', 's1', 's4', 's7', 'east', 'south', 'west', 'north', 'white']
    expect(isShiSanLan(hand, ['m2', 'white'])).toBe(true)
    expect(isShiSanLan(hand)).toBe(false)
  })
  it('重复牌不成立', () => {
    const hand: TileType[] = ['m1', 'm1', 'm7', 'p2', 'p5', 'p8', 's1', 's4', 's7', 'east', 'south', 'west', 'north', 'red']
    expect(isShiSanLan(hand)).toBe(false)
  })
  it('字牌 south 不误判为数牌（s1-s3 差 2 应判不成立）', () => {
    const hand: TileType[] = ['m1', 'm4', 'm7', 'p2', 'p5', 'p8', 's1', 's3', 's6', 's9', 'east', 'south', 'red', 'green']
    expect(isShiSanLan(hand)).toBe(false)
  })
  it('七星十三烂：七字全有', () => {
    const hand: TileType[] = ['east', 'south', 'west', 'north', 'red', 'green', 'white', 'm1', 'm4', 'm7', 'p2', 'p5', 'p8', 's1']
    expect(isQiXingShiSanLan(hand)).toBe(true)
    expect(evaluateBasePattern(hand, 0, JOKERS)).toEqual({ pattern: 'qiXing', fan: 4 })
  })
  it('七星十三烂：精牌可替补冲突牌面', () => {
    const hand: TileType[] = ['east', 'south', 'west', 'north', 'red', 'green', 'white', 'm1', 'm2', 'm7', 'p2', 'p5', 'p8', 's1']
    const jokers: TileType[] = ['m2', 'm3']
    // m1-m2 差 1 冲突，但 m2 是精牌可替补 → 仍成立七星。
    expect(isQiXingShiSanLan(hand, jokers, [], ['white'])).toBe(true)
    expect(evaluateBasePattern(hand, 0, jokers, [], ['white'])).toEqual({ pattern: 'qiXing', fan: 4 })
  })
  it('七星十三烂：七字允许精牌替补（缺 white 由精牌替补）', () => {
    // 物理缺 white，但精牌 m2 可替补成 white → 仍成立七星。
    const hand: TileType[] = ['east', 'south', 'west', 'north', 'red', 'green', 'm1', 'm4', 'm7', 'p2', 'p5', 'p8', 's1', 'm2']
    const jokers: TileType[] = ['m2', 'm3']
    expect(isQiXingShiSanLan(hand, jokers, [], ['white'])).toBe(true)
    expect(evaluateBasePattern(hand, 0, jokers, [], ['white'])).toEqual({ pattern: 'qiXing', fan: 4 })
  })
  it('缺一字且无精可替补时仍算十三烂（2 番）', () => {
    // 物理缺 white；本局精牌为 red（红中在手上作精），替补只能补一个字，凑不齐七字。
    const hand: TileType[] = ['east', 'south', 'west', 'north', 'red', 'green', 'm1', 'm4', 'm7', 'p2', 'p5', 'p8', 's1', 's4']
    expect(isQiXingShiSanLan(hand)).toBe(false)
    expect(isShiSanLan(hand)).toBe(true)
    expect(evaluateBasePattern(hand, 0, JOKERS)).toEqual({ pattern: 'shiSanLan', fan: 2 })
  })
})

describe('吉安麻将不设十三幺', () => {
  const terminals: TileType[] = ['m1', 'm9', 'p1', 'p9', 's1', 's9', 'east', 'south', 'west', 'north', 'red', 'green', 'white']
  it('13 种幺九/字牌全有且其一成对不再算胡牌', () => {
    expect(evaluateBasePattern([...terminals, 'm1'], 0, JOKERS)).toBeNull()
    expect(isWinningHand([...terminals, 'm1'], 0, JOKERS)).toBe(false)
  })
})

describe('番数与收付', () => {
  const pingHu: TileType[] = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's7', 's7', 's7', 'east', 'east']
  const sevenPairs: TileType[] = ['m1', 'm1', 'm2', 'm2', 'm3', 'm3', 'p1', 'p1', 'p2', 'p2', 's7', 's7', 'east', 'east']

  it('天胡：三家各付底分×200（1 元场每家 200 元），不计庄/自摸', () => {
    const score = scoreFan(pingHu, 0, JOKERS, {
      dealer: true, selfDraw: true, robbedKong: false, kongBloom: false, tianhu: true, dihu: false,
    })!
    expect(score.fan).toBe(200)
    expect(score.patterns).toEqual([{ label: '天胡', multiplier: 200 }])
    expect(score.settlement).toEqual({ H: 20000, dealerPays: 20000, nonDealerPays: 20000, total: 60000, flat: true })
  })
  it('地胡：三家各付 200 元，庄家那一笔也不翻倍（不计点炮者 ×2）', () => {
    const score = scoreFan(pingHu, 0, JOKERS, {
      dealer: false, selfDraw: false, robbedKong: false, kongBloom: false, tianhu: false, dihu: true,
    })!
    expect(score.fan).toBe(200)
    expect(score.patterns).toEqual([{ label: '地胡', multiplier: 200 }])
    expect(score.settlement).toEqual({ H: 20000, dealerPays: 20000, nonDealerPays: 20000, total: 60000, flat: true })
  })
  it('收付表四行', () => {
    expect(winPayments(1, { winnerIsDealer: false, selfDrawStyle: false })).toEqual({ H: 100, dealerPays: 200, nonDealerPays: 100, total: 500 })
    expect(winPayments(1, { winnerIsDealer: false, selfDrawStyle: false, discarderIsDealer: true })).toEqual({ H: 100, dealerPays: 200, nonDealerPays: 100, total: 600 })
    expect(winPayments(1, { winnerIsDealer: true, selfDrawStyle: false })).toEqual({ H: 100, dealerPays: 0, nonDealerPays: 200, total: 800 })
    expect(winPayments(1, { winnerIsDealer: false, selfDrawStyle: true })).toEqual({ H: 100, dealerPays: 400, nonDealerPays: 200, total: 800 })
    expect(winPayments(1, { winnerIsDealer: true, selfDrawStyle: true })).toEqual({ H: 100, dealerPays: 0, nonDealerPays: 400, total: 1200 })
  })
  it('闲家点闲家平胡：庄 2H + 点炮闲家 2H + 另一闲家 1H', () => {
    const score = scoreFan(pingHu, 0, JOKERS, {
      dealer: false, selfDraw: false, robbedKong: false, kongBloom: false, tianhu: false, dihu: false,
    })!
    expect(score.fan).toBe(1)
    expect(score.settlement).toEqual({ H: 100, dealerPays: 200, nonDealerPays: 100, total: 500 })
  })
  it('庄家自摸七对子（4 番）：×2(自摸)×2(庄) 且收 12H', () => {
    const score = scoreFan(sevenPairs, 0, JOKERS, {
      dealer: true, selfDraw: true, robbedKong: false, kongBloom: false, tianhu: false, dihu: false,
    })!
    expect(score.fan).toBe(16)
    expect(score.settlement.total).toBe(4800)
  })
  it('抢杠胡加计自摸：闲家平胡 → ×2(自摸)×2(抢杠)，收付同步 ×4（闲付 4H、庄付 8H）', () => {
    const score = scoreFan(pingHu, 0, JOKERS, {
      dealer: false, selfDraw: false, robbedKong: true, kongBloom: false, tianhu: false, dihu: false,
    })!
    expect(score.fan).toBe(4)
    expect(score.settlement).toEqual({ H: 200, dealerPays: 800, nonDealerPays: 400, total: 1600 })
    expect(score.patterns.map((item) => item.label)).toEqual(['平胡', '自摸', '抢杠胡'])
  })
  it('杠上开花加计自摸：收付同步 ×4', () => {
    const score = scoreFan(pingHu, 0, JOKERS, {
      dealer: false, selfDraw: false, robbedKong: false, kongBloom: true, tianhu: false, dihu: false,
    })!
    expect(score.fan).toBe(4)
    expect(score.settlement).toEqual({ H: 200, dealerPays: 800, nonDealerPays: 400, total: 1600 })
    expect(score.patterns.map((item) => item.label)).toEqual(['平胡', '自摸', '杠上开花'])
  })
})

describe('吉安博精', () => {
  // jokers[0] = 正精（指示牌），jokers[1] = 副精（同序下一张）
  const jokers: TileType[] = ['m7', 'm8']
  const pingHu: TileType[] = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's7', 's7', 's7', 'east', 'east']
  const flags = { dealer: false, selfDraw: false, robbedKong: false, kongBloom: false, tianhu: false, dihu: false }

  it('未打出精牌：倍率 1，不产生博精明细', () => {
    expect(computeBoJing(['m3', 'p5', 'north'], jokers)).toEqual({ mainCount: 0, viceCount: 0, multiplier: 1 })
    const score = scoreFan(pingHu, 0, jokers, flags, [], [], computeBoJing(['m3', 'p5'], jokers))!
    expect(score.fan).toBe(1)
    expect(score.patterns.map((item) => item.label)).toEqual(['平胡'])
    expect(score.settlement.total).toBe(500)
  })

  it('打出一张正精：胡分 ×4，收付同步放大', () => {
    const bo = computeBoJing(['m7', 'p5'], jokers)
    expect(bo).toEqual({ mainCount: 1, viceCount: 0, multiplier: 4 })
    const score = scoreFan(pingHu, 0, jokers, flags, [], [], bo)!
    expect(score.fan).toBe(4)
    expect(score.patterns.map((item) => item.label)).toEqual(['平胡', '博精 正精1·副精0'])
    expect(score.settlement).toEqual({ H: 400, dealerPays: 800, nonDealerPays: 400, total: 2000 })
  })

  it('打出一张副精：胡分 ×2', () => {
    const bo = computeBoJing(['m8'], jokers)
    expect(bo).toEqual({ mainCount: 0, viceCount: 1, multiplier: 2 })
    const score = scoreFan(pingHu, 0, jokers, flags, [], [], bo)!
    expect(score.fan).toBe(2)
    expect(score.settlement.H).toBe(200)
  })

  it('正精副精多张连乘：2 正 + 1 副 = 4²×2 = 32', () => {
    const bo = computeBoJing(['m7', 'm7', 'm8'], jokers)
    expect(bo).toEqual({ mainCount: 2, viceCount: 1, multiplier: 32 })
    const score = scoreFan(pingHu, 0, jokers, flags, [], [], bo)!
    expect(score.fan).toBe(32)
    expect(score.settlement.H).toBe(3200)
  })

  it('博精与其它倍数叠加：庄家自摸七对（4 番）×2×2，再博一正精 ×4 = 64', () => {
    const sevenPairs: TileType[] = ['m1', 'm1', 'm2', 'm2', 'm3', 'm3', 'p1', 'p1', 'p2', 'p2', 's7', 's7', 'east', 'east']
    const bo = computeBoJing(['m7'], jokers)
    const score = scoreFan(sevenPairs, 0, jokers, { ...flags, dealer: true, selfDraw: true }, [], [], bo)!
    expect(score.fan).toBe(4 * 2 * 2 * 4)
    expect(score.patterns.map((item) => item.label)).toEqual(['七对子', '自摸', '庄家', '博精 正精1·副精0'])
  })

  it('德国 +5 在庄家/自摸/德国倍数算完后固定加，再乘博精：庄家自摸平胡无精博 1 副精 = (1×2×2×2+5)×2 = 26', () => {
    const bo = computeBoJing(['m8'], jokers) // 副精 1 张 → ×2
    const score = scoreFan(pingHu, 0, jokers, { ...flags, dealer: true, selfDraw: true }, [], [], bo, true)!
    expect(score.fan).toBe(26)
    expect(score.patterns.map((item) => item.label)).toEqual([
      '平胡', '自摸', '庄家', '德国', '德国 +5 底注（算完倍数后加）', '博精 正精0·副精1',
    ])
    // 庄家自摸：收付表基数 = 平胡 1 × 德国 2 × 博精 2 = 4（H=400），收付表按庄家自摸算 4H=1600；
    // 德国 +5 底注再乘博精 2 = 每家 1000 原始分固定加 → 每家实付 2600 原始分（26 元），赢家实收 7800。
    expect(score.settlement).toEqual({
      H: 400, dealerPays: 0, nonDealerPays: 1600, total: 7800, bonusPerPayer: 1000,
    })
  })

  it('天胡不叠加博精：固定每家 200 元平收', () => {
    const bo = computeBoJing(['m7', 'm7'], jokers)
    const score = scoreFan(pingHu, 0, jokers, { ...flags, tianhu: true }, [], [], bo)!
    expect(score.fan).toBe(200)
    expect(score.settlement.flat).toBe(true)
    expect(score.patterns).toEqual([{ label: '天胡', multiplier: 200 }])
  })
})

describe('吃 / 碰 / 杠合法性', () => {
  it('顺子吃：中张弃牌给出多个窗口', () => {
    const hand: TileType[] = ['m2', 'm3', 'm5', 'm6']
    const chi = canChi(hand, 'm4', JOKERS)
    expect(chi).toEqual([
      { kind: 'sequence', tiles: ['m2', 'm3', 'm4'] },
      { kind: 'sequence', tiles: ['m3', 'm4', 'm5'] },
      { kind: 'sequence', tiles: ['m4', 'm5', 'm6'] },
    ])
  })
  it('乱风吃：任意三种不同风', () => {
    const chi = canChi(['south', 'west', 'north'], 'east', JOKERS)
    expect(chi).toHaveLength(3)
    expect(chi[0]).toEqual({ kind: 'wind', tiles: ['east', 'south', 'west'] })
  })
  it('箭牌吃：中发白', () => {
    expect(canChi(['green', 'white'], 'red', OTHER)).toEqual([{ kind: 'dragon', tiles: ['red', 'green', 'white'] }])
  })
  it('精牌不能吃：打出的精牌或手牌里的精都不能参与吃', () => {
    expect(canChi(['south', 'west'], 'north', ['north', 'white'])).toEqual([])
    expect(canChi(['south', 'north'], 'east', ['north', 'white'])).toEqual([])
    expect(canChi(['m2', 'm3'], 'm4', ['m2', 'white'])).toEqual([])
    expect(canChi(['m2', 'm3'], 'm4', ['white', 'red'])).toEqual([
      { kind: 'sequence', tiles: ['m2', 'm3', 'm4'] },
    ])
  })
  it('碰：普通牌照常可碰，精牌不能碰', () => {
    expect(canPeng(['east', 'east'], 'east', JOKERS)).toBe(true)
    expect(canPeng(['east'], 'east', JOKERS)).toBe(false)
    expect(canPeng(['north', 'north'], 'north', ['north', 'white'])).toBe(false)
  })
  it('暗杠允许精牌按普通牌面使用', () => {
    expect(concealedKongs(['white', 'white', 'white', 'white', 'm1'], ['north', 'white'])).toEqual(['white'])
    expect(concealedKongs(['m1', 'm1', 'm1', 'm1'], ['north', 'white'])).toEqual(['m1'])
  })
  it('抢杠判定复用胡牌逻辑', () => {
    const hand: TileType[] = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's7', 's7', 's7', 'east']
    expect(canRobKong(hand, 'east', 0, JOKERS)).toBe(true)
  })

  it('白板可替代精牌，但不进入精牌集合', () => {
    const hand: TileType[] = ['m1', 'm2', 'white', 'm5', 'm6', 'm7', 'p2', 'p3', 'p4', 's7', 's7', 's7', 'east', 'east']
    expect(isWinningHand(hand, 0, ['m3', 'm4'], [], ['white'])).toBe(true)
    expect(isWinningHand(hand, 0, ['m3', 'm4'])).toBe(false)
  })

  it('外部进来的精牌只能按普通牌参与胡牌', () => {
    const hand: TileType[] = [
      'm1', 'm2', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's7', 's7', 's7', 'east', 'north',
    ]
    expect(isWinningHand([...hand, 'white'], 0, ['north', 'white'])).toBe(true)
    expect(isWinningHand([...hand, 'white'], 0, ['north', 'white'], ['white'])).toBe(false)
  })
})

describe('听牌', () => {
  it('截图手牌在白板受限替代下的听口', () => {
    const hand: TileType[] = ['m3', 'm4', 'm5', 's2', 's3', 's4', 'east', 'south', 'red', 'white', 's5']
    expect(waitingTiles(hand.filter((_, index) => index !== 3), 1, ['p1', 'p2'], ['white'])).toEqual([])
    expect(waitingTiles(hand.filter((_, index) => index !== 8), 1, ['p1', 'p2'], ['white'])).toEqual([])
    expect(waitingTiles(hand.filter((_, index) => index !== 10), 1, ['p1', 'p2'], ['white'])).toEqual([])
  })
  it('列出补入后能胡的牌（单骑听东，或补入癞子与东成对）', () => {
    const hand: TileType[] = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's7', 's7', 's7', 'east']
    expect(waitingTiles(hand, 0, JOKERS)).toEqual(['east', 'red', 'white'])
  })
  it('癞子面也可以是听口（补入增加癞子数）', () => {
    const hand: TileType[] = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's7', 's7', 's7', 'north']
    expect(waitingTiles(hand, 0, ['north', 'white'])).toContain('north')
  })
})

// 听任意只能自摸（2026-10 规则）：听口覆盖全部 34 种（典型是单吊精）时，
// 点炮胡（含地胡）与抢杠胡均不成立，仅摸牌成胡可胡。
describe('听任意仅自摸', () => {
  const FAN_JOKERS = computeJokers('m5')   // ['m5', 'm6']
  // 4 面子 + 单吊精 m5：补任意牌都能与精成对 → 听全部 34 种。
  const ANY_WAIT: TileType[] = [
    'm1', 'm2', 'm3', 's1', 's2', 's3', 'p1', 'p2', 'p3',
    'east', 'east', 'east', 'm5',
  ]
  // 同型但单骑 s7：普通听口（s7 + 两张精面），远未全听。
  const PLAIN_TENPAI: TileType[] = [
    'm1', 'm2', 'm3', 's1', 's2', 's3', 'p1', 'p2', 'p3',
    'east', 'east', 'east', 's7',
  ]

  it('单吊精覆盖全部 34 种听口 → isAnyWait；普通单骑不是', () => {
    expect(isAnyWait(ANY_WAIT, 0, FAN_JOKERS)).toBe(true)
    expect(waitingTiles(ANY_WAIT, 0, FAN_JOKERS)).toHaveLength(34)
    expect(isAnyWait(PLAIN_TENPAI, 0, FAN_JOKERS)).toBe(false)
  })

  it('听任意：弃牌补进成胡，但不提供点炮胡（自摸判定不受影响）', () => {
    expect(isWinningHand([...ANY_WAIT, 's7'], 0, FAN_JOKERS, [], ['white'])).toBe(true)
    expect(canWinOnDiscard(ANY_WAIT, 's7', 0, FAN_JOKERS)).toBe(false)
    expect(canWinOnDiscard(ANY_WAIT, 'white', 0, FAN_JOKERS)).toBe(false)
  })

  it('普通单骑：点炮胡照常提供', () => {
    expect(canWinOnDiscard(PLAIN_TENPAI, 's7', 0, FAN_JOKERS)).toBe(true)
    expect(canWinOnDiscard(PLAIN_TENPAI, 'p4', 0, FAN_JOKERS)).toBe(false)
  })

  it('听任意不可抢杠胡；普通听口抢杠照旧', () => {
    expect(canRobKong(ANY_WAIT, 's7', 0, FAN_JOKERS, ['white'])).toBe(false)
    expect(canRobKong(ANY_WAIT, 'm5', 0, FAN_JOKERS, ['white'])).toBe(false)
    expect(canRobKong(PLAIN_TENPAI, 's7', 0, FAN_JOKERS, ['white'])).toBe(true)
    expect(canRobKong(PLAIN_TENPAI, 'p4', 0, FAN_JOKERS, ['white'])).toBe(false)
  })
})


describe('推精牌型：大七对 4 番', () => {
  const flags = { dealer: false, selfDraw: false, robbedKong: false, kongBloom: false, tianhu: false, dihu: false }
  const jokers: TileType[] = ['p9', 's9']

  it('四刻一将（门前清）判大七对 4 番，不再按平胡 1 番', () => {
    const hand: TileType[] = [
      'm1', 'm1', 'm1', 'p2', 'p2', 'p2', 's3', 's3', 's3', 'm4', 'm4', 'm4', 'east', 'east',
    ]
    // 基础判定默认不开大七对（吉水/广麻旧口径），推精口径开启。
    expect(evaluateBasePattern(hand, 0, jokers)).toEqual({ pattern: 'pinghu', fan: 1 })
    expect(evaluateBasePattern(hand, 0, jokers, [], ['white'], tuijingPatternOptions())).toEqual({ pattern: 'bigSevenPairs', fan: 4 })
    expect(JIANAN_RULESET.win.evaluatePattern?.(hand, 0, { jokers })).toEqual({ pattern: 'bigSevenPairs', fan: 4 })
    const score = scoreFan(hand, 0, jokers, flags)!
    expect(score.fan).toBe(4)
    expect(score.patterns).toEqual([{ label: '大七对', multiplier: 4 }])
    expect(score.settlement.H).toBe(400)
  })

  it('带副露也算大七对，但副露必须全是刻子/杠（吃出来的顺子不算）', () => {
    // 手里 2 刻 + 将（8 张），另有 2 副露。
    const hand: TileType[] = ['m1', 'm1', 'm1', 'p2', 'p2', 'p2', 'east', 'east']
    expect(JIANAN_RULESET.win.evaluatePattern?.(hand, 2, { jokers, exposedTripletMeldCount: 2 }))
      .toEqual({ pattern: 'bigSevenPairs', fan: 4 })
    // 副露里有吃（刻子/杠副露数 1 < 副露数 2）→ 不判大七对，按平胡。
    expect(JIANAN_RULESET.win.evaluatePattern?.(hand, 2, { jokers, exposedTripletMeldCount: 1 }))
      .toEqual({ pattern: 'pinghu', fan: 1 })
  })
})

