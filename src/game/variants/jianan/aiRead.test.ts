import { describe, expect, it } from 'vitest'
import type { Meld, TileType } from '../../core/contracts/types'

import {
  boJingMultiplierFromRiver,
  dangerRateAgainst,
  dangerWeight,
  discardDanger,
  estimatedCappedWinYuan,
  estimatedRonPaymentYuan,

  handValueBonus,
  jokerFloatBonus,
  maxOpponentThreat,
  opponentThreat,
  patternPotentialInfo,
  progressValue,
  shapeValue,
  tileBaseDanger,
  wildcardCapLegal,
  type OpponentView,
  type ReadContext,
} from './aiRead'

const JOKERS: TileType[] = ['s8', 's9']

function peng(tile: TileType): Meld {
  return { type: 'peng', tile, tiles: [tile, tile, tile] }
}

function opponent(overrides: Partial<OpponentView> = {}): OpponentView {
  return { discards: [], melds: [], ...overrides }
}

describe('aiRead 读牌与危险度', () => {
  it('中张比幺九/字牌更危险', () => {
    expect(tileBaseDanger('m5')).toBeGreaterThan(tileBaseDanger('m3'))
    expect(tileBaseDanger('m3')).toBeGreaterThan(tileBaseDanger('m1'))
    expect(tileBaseDanger('m1')).toBeGreaterThan(tileBaseDanger('east'))
  })

  it('对手威胁随副露数、牌河长度与墙余上升', () => {
    const quiet = opponent({ discards: ['m1'], melds: [] })
    const river = opponent({ discards: ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9', 'p1'], melds: [] })
    const oneMeld = opponent({ discards: ['m1'], melds: [{ type: 'peng', tile: 'p1', tiles: ['p1', 'p1', 'p1'] }] })
    const twoMelds = opponent({
      discards: ['m1'],
      melds: [
        { type: 'peng', tile: 'p1', tiles: ['p1', 'p1', 'p1'] },
        { type: 'peng', tile: 'm9', tiles: ['m9', 'm9', 'm9'] },
      ],
    })
    expect(opponentThreat(twoMelds, 60)).toBeGreaterThan(opponentThreat(oneMeld, 60))
    expect(opponentThreat(oneMeld, 60)).toBeGreaterThan(opponentThreat(quiet, 60))
    expect(opponentThreat(river, 60)).toBeGreaterThan(opponentThreat(quiet, 60))
    expect(opponentThreat(twoMelds, 12)).toBeGreaterThan(opponentThreat(twoMelds, 60))
  })

  it('没有对手信息时不会凭空产生放炮危险', () => {
    expect(discardDanger('m5', {})).toBe(0)
  })

  
  it('对手打过的牌（现物）与幺九/字牌更安全，中张更危险', () => {
    const opp = opponent({
      discards: ['m5', 'p1', 'p2', 'p3', 'p4'],
      melds: [
        { type: 'peng', tile: 's1', tiles: ['s1', 's1', 's1'] },
        { type: 'peng', tile: 's2', tiles: ['s2', 's2', 's2'] },
      ],
    })
    const ctx: ReadContext = { opponents: [opp], visibleTiles: [], wallCount: 20 }
    expect(dangerRateAgainst('m5', opp, ctx)).toBeLessThan(dangerRateAgainst('m6', opp, ctx))
    expect(dangerRateAgainst('east', opp, ctx)).toBeLessThan(dangerRateAgainst('m6', opp, ctx))
    // 对手染筒子时，筒子比万/条更危险
    const flush = opponent({
      discards: ['m1', 'm2', 'm3', 's1', 's2', 's3'],
      melds: [
        { type: 'peng', tile: 'p5', tiles: ['p5', 'p5', 'p5'] },
        { type: 'peng', tile: 'p6', tiles: ['p6', 'p6', 'p6'] },
      ],
    })
    const flushCtx: ReadContext = { opponents: [flush], visibleTiles: [], wallCount: 30 }
    expect(dangerRateAgainst('p7', flush, flushCtx)).toBeGreaterThan(dangerRateAgainst('s7', flush, flushCtx))
  })

  it('读牌细化：筋、壁与弃牌花色倾向降低危险率', () => {
    const ctx: ReadContext = { visibleTiles: [], publicTiles: [], wallCount: 30 }
    // 筋：对手打过 m4，m1 / m7 危险下降（不是绝对安全，只是温和下调）
    const plain = opponent({ discards: ['m9', 'p9'] })
    const suji = opponent({ discards: ['m4', 'p9'] })
    expect(dangerRateAgainst('m1', suji, ctx)).toBeLessThan(dangerRateAgainst('m1', plain, ctx))
    expect(dangerRateAgainst('m1', suji, ctx)).toBeGreaterThan(0)
    // 壁：p2 四张全见后，p1 只能靠对子/单吊，危险明显下降
    const kabeCtx: ReadContext = { visibleTiles: ['p2', 'p2', 'p2', 'p2'], publicTiles: [], wallCount: 30 }
    expect(dangerRateAgainst('p1', opponent(), kabeCtx)).toBeLessThan(dangerRateAgainst('p1', opponent(), ctx))
    // 牌河很长且某门丢得特别多（≥5 张）：剩下该门的牌相对安全
    const lotsOfP = opponent({ discards: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'] })
    const lotsOfM = opponent({ discards: ['m1', 'm3', 'm4', 'm6', 'm7', 'm9', 'p1', 'p2'] })
    expect(dangerRateAgainst('m5', lotsOfM, ctx)).toBeLessThan(dangerRateAgainst('m5', lotsOfP, ctx))
  })

  it('在线行为档案：牌河读出的染手会抬高该门危险，且听牌信号会加重放炮代价', () => {
    const ctx: ReadContext = { visibleTiles: [], publicTiles: [], wallCount: 30 }
    // 没副露，但牌河一直打万/条、筒子一张没打 → 筒子按染手加重，条子按不要的花色减轻
    const riverFlush = opponent({ discards: ['m1', 'm2', 'm3', 's1', 's2', 's3'], melds: [] })
    const plain = opponent({ discards: ['m1', 'm2', 's1', 's2', 'p1', 'p2'], melds: [] })
    expect(dangerRateAgainst('p7', riverFlush, ctx)).toBeGreaterThan(dangerRateAgainst('p7', plain, ctx))
    expect(dangerRateAgainst('s7', riverFlush, ctx)).toBeLessThan(dangerRateAgainst('p7', riverFlush, ctx))

    // 同样 10 张牌河、同样博精×4：最后一张是字牌（整理完手牌）的那家威胁略高
    const fourMelds = [peng('p1'), peng('p2')]
    const riverA = opponent({ melds: fourMelds, discards: ['m1', 'm2', 'm3', 'p1', 'p2', 'p3', 's1', 's2', 's8', 'p4'] })
    const riverB = opponent({ melds: fourMelds, discards: ['m1', 'm2', 'm3', 'p1', 'p2', 'p3', 's1', 's2', 's8', 'east'] })
    const dangerA = discardDanger('m5', { opponents: [riverA], visibleTiles: [], wallCount: 30, jokers: JOKERS })
    const dangerB = discardDanger('m5', { opponents: [riverB], visibleTiles: [], wallCount: 30, jokers: JOKERS })
    expect(dangerB).toBeGreaterThan(dangerA)
  })

  it('最大对手威胁取三家最大值，无对手时为 0', () => {
    const quiet = opponent({ discards: ['m1'], melds: [] })
    const twoMelds = opponent({
      melds: [
        { type: 'peng', tile: 'p1', tiles: ['p1', 'p1', 'p1'] },
        { type: 'peng', tile: 'm9', tiles: ['m9', 'm9', 'm9'] },
      ],
    })
    expect(maxOpponentThreat([], 30)).toBe(0)
    expect(maxOpponentThreat([quiet, twoMelds, quiet], 30)).toBe(opponentThreat(twoMelds, 30))
  })

  it('听牌仍保留实质防守、未听且残局更保守', () => {

    expect(dangerWeight(true, 0, 40)).toBeLessThan(dangerWeight(false, 1, 40))
    expect(dangerWeight(true, 0, 40)).toBeGreaterThan(0.7)

    expect(dangerWeight(false, 2, 40)).toBeGreaterThan(dangerWeight(false, 1, 40))
    expect(dangerWeight(false, 1, 16)).toBeGreaterThan(dangerWeight(false, 1, 40))
    expect(dangerWeight(false, 1, 90)).toBeLessThan(dangerWeight(false, 1, 40))
  })



  it('推精点炮资格：未博精对手不能点炮，不计放炮危险', () => {

    const twoMelds: Meld[] = [

      { type: 'peng', tile: 'p1', tiles: ['p1', 'p1', 'p1'] },

      { type: 'peng', tile: 'p2', tiles: ['p2', 'p2', 'p2'] },

    ]

    const quiet = opponent({ discards: ['m1', 'm2', 'm3'], melds: twoMelds })

    const ctx: ReadContext = { opponents: [quiet], visibleTiles: [], wallCount: 24, jokers: JOKERS }

    expect(discardDanger('m5', ctx)).toBe(0)

    // 没传精牌时退回旧口径，防守不至于完全失效

    expect(discardDanger('m5', { opponents: [quiet], visibleTiles: [], wallCount: 24 })).toBeGreaterThan(0)

  })



  it('推精点炮赔付随博精倍数上升并在 300 元封顶，高博精危险足以抗衡听牌分', () => {

    const melds: Meld[] = [

      { type: 'peng', tile: 'p1', tiles: ['p1', 'p1', 'p1'] },

      { type: 'peng', tile: 'p2', tiles: ['p2', 'p2', 'p2'] },

    ]

    const base: { melds: Meld[]; discards: TileType[] } = { melds, discards: ['m1', 'm2', 'm3'] }

    const danger = (extraDiscards: TileType[]) => discardDanger('m5', {

      opponents: [opponent({ ...base, discards: [...base.discards, ...extraDiscards] })],

      visibleTiles: [], wallCount: 24, jokers: JOKERS,

    })

    expect(estimatedRonPaymentYuan(4)).toBe(48)

    expect(estimatedRonPaymentYuan(64)).toBe(300)

    expect(danger(['s9'])).toBeGreaterThan(0)

    expect(danger(['s8', 's9'])).toBeGreaterThan(danger(['s9']))

    expect(danger(['s8', 's8', 's8', 's8'])).toBeGreaterThan(danger(['s8', 's9']))

    // 高博精对手的放炮罚分（乘残局权重后）要能与听牌 +80 同量纲

    expect(danger(['s8', 's8', 's8', 's8']) * dangerWeight(false, 1, 24)).toBeGreaterThan(40)

  })
})

describe('aiRead 牌值与博精', () => {
  it('推精：无精（德国）有加成，带精未飘有隐形损失', () => {
    const deutsch = handValueBonus({ hand: ['m1', 'm2'], jokers: JOKERS })
    const withJoker = handValueBonus({ hand: ['s8', 'm2'], jokers: JOKERS })
    expect(deutsch).toBeGreaterThan(withJoker)
    expect(deutsch).toBeGreaterThan(0)
  })

  it('推精：飘出正精/副精按 4 倍、2 倍加值', () => {
    const none = handValueBonus({ hand: ['m1'], jokers: JOKERS, selfDiscards: [] })
    const vice = handValueBonus({ hand: ['m1'], jokers: JOKERS, selfDiscards: ['s9'] })
    const main = handValueBonus({ hand: ['m1'], jokers: JOKERS, selfDiscards: ['s8'] })
    expect(vice).toBeGreaterThan(none)
    expect(main).toBeGreaterThan(vice)
  })

  
  it('牌河博精倍率：正精 ×4、副精 ×2 连乘', () => {
    expect(boJingMultiplierFromRiver([], JOKERS)).toBe(1)
    expect(boJingMultiplierFromRiver(['s8'], JOKERS)).toBe(4)
    expect(boJingMultiplierFromRiver(['s9', 's9'], JOKERS)).toBe(4)
    expect(boJingMultiplierFromRiver(['s8', 's9'], JOKERS)).toBe(8)
    expect(boJingMultiplierFromRiver(['s8', 's8', 's8', 's9'], JOKERS)).toBe(128)
  })

  it('封顶感知：胡牌收入按每家最多 300 元估算，博精到封顶后再涨倍数不再增值', () => {
    const low = estimatedCappedWinYuan(1, true)
    const mid = estimatedCappedWinYuan(16, true)
    const capped64 = estimatedCappedWinYuan(64, true)
    const capped256 = estimatedCappedWinYuan(256, true)
    expect(low).toBeGreaterThan(0)
    expect(mid).toBeGreaterThan(low)
    expect(capped64).toBe(900)
    expect(capped256).toBe(900)
    // 牌值奖励同样在封顶后走平：3 张正精（64 倍）与 4 张正精（256 倍）同分
    const threeMain = handValueBonus({ hand: ['m1'], jokers: JOKERS, selfDiscards: ['s8', 's8', 's8'] })
    const fourMain = handValueBonus({ hand: ['m1'], jokers: JOKERS, selfDiscards: ['s8', 's8', 's8', 's8'] })
    const twoMain = handValueBonus({ hand: ['m1'], jokers: JOKERS, selfDiscards: ['s8', 's8'] })
    expect(fourMain).toBe(threeMain)
    expect(threeMain).toBeGreaterThan(twoMain)
  })

  it('博精奖励：听牌时飘 > 一向听飘 > 离听牌远', () => {
    const ready = jokerFloatBonus({
      handAfter: ['m1'], jokers: JOKERS,
      selfDiscardsAfter: ['s8'], postShanten: 0, postReady: true,
    })
    const near = jokerFloatBonus({
      handAfter: ['s8', 'm1'], jokers: JOKERS,
      selfDiscardsAfter: ['s8'], postShanten: 1, postReady: false,
    })
    const far = jokerFloatBonus({
      handAfter: ['s8', 'm1'], jokers: JOKERS,
      selfDiscardsAfter: ['s8'], postShanten: 2, postReady: false,
    })
    expect(ready).toBeGreaterThan(near)
    expect(near).toBeGreaterThan(far)
    expect(far).toBe(0)
  })

  it('有两张精时弃一张精的奖励调高（剩一张精仍加码，但低于打掉最后一张精的德国加成）', () => {
    const lastJokerReady = jokerFloatBonus({
      handAfter: ['m1'], jokers: JOKERS,
      selfDiscardsAfter: ['s8', 's8'], postShanten: 0, postReady: true,
    })
    const twoJokersReady = jokerFloatBonus({
      handAfter: ['s8', 'm1'], jokers: JOKERS,
      selfDiscardsAfter: ['s8'], postShanten: 0, postReady: true,
    })
    const twoJokersNear = jokerFloatBonus({
      handAfter: ['s8', 'm1'], jokers: JOKERS,
      selfDiscardsAfter: ['s8'], postShanten: 1, postReady: false,
    })
    expect(twoJokersReady).toBe(66)
    expect(twoJokersNear).toBe(50)
    expect(lastJokerReady).toBe(74)
    expect(twoJokersReady).toBeLessThan(lastJokerReady)
  })

  })

describe('aiRead 牌效与牌型', () => {
  it('向听越少牌效分越高', () => {
    const one = progressValue({ shanten: 1, waits: [], effectiveTiles: [], ukeire: 12, effectiveRemaining: 0 })
    const two = progressValue({ shanten: 2, waits: [], effectiveTiles: [], ukeire: 30, effectiveRemaining: 0 })
    const three = progressValue({ shanten: 3, waits: [], effectiveTiles: [], ukeire: 0, effectiveRemaining: 0 })
    expect(one).toBeGreaterThan(two)
    expect(two).toBeGreaterThan(three)
  })

  it('形状价值：连张搭子/对子高于孤立字牌', () => {
    const connected = shapeValue(['m2', 'm3', 'm4', 'p5', 'p5'] as TileType[], [])
    const scattered = shapeValue(['m2', 'p5', 's8', 'east', 'south'] as TileType[], [])
    expect(connected).toBeGreaterThan(scattered)
  })

  it('特殊牌型潜力：七对/十三烂方向会给额外加权', () => {
    const pairs = ['m1', 'm1', 'p2', 'p2', 's3', 's3', 'east', 'east', 'red', 'red', 'm5', 'm6', 'm7'] as TileType[]
    const info = patternPotentialInfo(pairs, 0, [])
    expect(info.specialScore).toBeGreaterThan(0)
    expect(info.weightedBonus).toBeGreaterThan(0)
  })

  it('有副露或手牌过短时不强行计特殊牌型', () => {
    expect(patternPotentialInfo(['m1', 'm2'], 0, []).specialScore).toBe(0)
    expect(patternPotentialInfo(['m1', 'm1', 'p2', 'p2', 's3', 's3', 'east', 'east'], 1, []).specialScore).toBe(0)
  })
})

describe('博精倍率封顶门槛', () => {
  it('带精万能平胡自摸要 4×倍率 > 300 才封顶放行：64 倍不够、128/256 倍可以', () => {
    expect(wildcardCapLegal(64)).toBe(false)
    expect(wildcardCapLegal(128)).toBe(true)
    expect(wildcardCapLegal(256)).toBe(true)
  })
})
