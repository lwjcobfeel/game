import { describe, expect, it } from 'vitest'
import type { TileType } from '../../core/contracts/types'
import { chooseDiscardIndex, chooseFallbackDiscardIndex, jiananDiscardCandidates, decideClaim, decideRobKong, decideTurn } from './jiananAi'
import type { JiananClaimView, JiananTurnView } from './jiananAi'
import { canChi, waitingTiles, type ChiMeld } from './jiananRules'

const JOKERS: TileType[] = ['white', 'red']

describe('非精白板按牌效取舍', () => {
  const jokers: TileType[] = ['s8', 's9']
  it('允许丢白板保留两面听，早巡和中后巡一致', () => {
    const hand: TileType[] = ['m1','m2','m3','p2','p3','s5','s5','white']
    for (const wallCount of [90, 40]) {
      const index = chooseDiscardIndex(hand, jokers, () => 0, { exposedMelds: 2, wallCount })
      expect(hand[index]).toBe('white')
      expect(waitingTiles(hand.filter((_, i) => i !== index), 2, jokers)).toEqual(expect.arrayContaining(['p1','p4']))
    }
  })
  it('白板的受限替代能组成面子时保留它', () => {
    const hand: TileType[] = ['s6','s7','white','p2','p3','s5','s5','east']
    expect(hand[chooseDiscardIndex(hand, jokers, () => 0, { exposedMelds: 2 })]).toBe('east')
  })
  it('白板为精牌时保护，兜底仍可选非精白板', () => {
    const hand: TileType[] = ['white','m1','s8']
    expect(jiananDiscardCandidates(hand, jokers).map(c => c.tile)).toEqual(['white','m1'])
    expect(jiananDiscardCandidates(hand, ['white','red']).map(c => c.tile)).toEqual(['m1','s8'])
    expect(chooseFallbackDiscardIndex(hand, jokers, [0,2])).toBe(0)
  })
})

it('shares the original protective candidates and cheap score with restricted automatic fallbacks', () => {
  const hand:TileType[]=['m1','m2','m5','p9','red','white']
  expect(chooseFallbackDiscardIndex(hand,JOKERS)).toBe(chooseDiscardIndex(hand,JOKERS,()=>0))
  expect(jiananDiscardCandidates(hand,JOKERS,[4,1,5]).map(c=>c.index)).toEqual([1])
  expect(chooseFallbackDiscardIndex(hand,JOKERS,[4,5])).toBeGreaterThanOrEqual(4)
  expect(chooseFallbackDiscardIndex(hand,JOKERS,[])).toBe(-1)
  expect(jiananDiscardCandidates(hand,JOKERS,[-1,9,1,1])).toEqual([{index:1,tile:'m2'}])
})

function turnView(hand: TileType[], melds = [], exposedMelds = 0, kongBloom = false, jokers = JOKERS): JiananTurnView {
  return { hand, melds, exposedMelds, kongBloom, jokers }
}

describe('吉安麻将 AI 回合决策', () => {
  it('能胡自摸则胡', () => {
    const hand: TileType[] = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's7', 's7', 's7', 'east', 'east']
    expect(decideTurn(turnView(hand))).toEqual({ kind: 'win' })
  })
  it('补杠优先于暗杠与弃牌', () => {
    const hand: TileType[] = ['east', 'east', 'north']
    const melds = [{ type: 'peng', tile: 'east', tiles: ['east', 'east', 'east'] }]
    const decision = decideTurn(turnView(hand, melds))
    expect(decision.kind).toBe('added-kong')
  })
  it('暗杠（包含精牌）优先于弃牌', () => {
    const hand: TileType[] = ['m1', 'm1', 'm1', 'm1', 'm2', 'm3']
    const decision = decideTurn(turnView(hand))
    expect(decision).toEqual({ kind: 'concealed-kong', tile: 'm1' })
  })
  it('精牌可以按普通牌面暗杠', () => {
    const hand: TileType[] = ['white', 'white', 'white', 'white', 'm2', 'm3']
    const decision = decideTurn(turnView(hand, [], 0, false, ['north', 'white']))
    expect(decision).toEqual({ kind: 'concealed-kong', tile: 'white' })
  })

  it('公开牌河中已经出现较多的牌优先作为安全弃牌', () => {
    const hand: TileType[] = ['m1', 'm2', 'm3', 'p1', 'p2', 'p3', 's1', 's2', 's3', 'east', 'south', 'west', 'north', 'red']
    const index = chooseDiscardIndex(hand, ['white', 'red'], () => 0, {
      exposedMelds: 0,
      visibleTiles: [...hand, 'east'],
      publicTiles: ['east', 'east', 'east'],
    })
    expect(hand[index]).toBe('east')
  })

  it('上家刚打出的牌获得跟牌偏好', () => {
    const hand: TileType[] = ['m1', 'm2', 'm3', 'p1', 'p2', 'p3', 's1', 's2', 's3', 'east', 'south', 'west', 'north', 'red']
    const index = chooseDiscardIndex(hand, ['white', 'red'], () => 0, {
      exposedMelds: 0,
      visibleTiles: [...hand, 'east'],
      publicTiles: ['east'],
      upperLastDiscard: 'east',
    })
    expect(hand[index]).toBe('east')
  })

  it('四牌出现在牌河时，一七牌获得一四七软安全提示', () => {
    const hand: TileType[] = ['m1', 'p9', 'white', 'red', 'white', 'red', 'white', 'red', 'white', 'red', 'white', 'red', 'white', 'red']
    const index = chooseDiscardIndex(hand, ['white', 'red'], () => 0, {
      exposedMelds: 0,
      visibleTiles: [...hand, 'm1'],
      publicTiles: ['m4', 'm4', 'p9'],
    })
    expect(hand[index]).toBe('m1')
  })
})

describe('吉安麻将 AI 吃碰杠决策', () => {
  const claimView = (overrides: Partial<JiananClaimView> = {}): JiananClaimView => ({
    hand: [], exposedMelds: 0, canPeng: false, tile: 'm4', from: 1, canGang: false, chiOptions: [], jokers: JOKERS, ...overrides,
  })
  it('能杠必杠', () => {
    expect(decideClaim(claimView({ canGang: true }))).toEqual({ kind: 'gang' })
  })
  it('碰后没有提升听牌时选择过', () => {
    const decision = decideClaim(claimView({
      hand: ['m4', 'm4', 'm1', 'm2', 'm3', 'm7', 'm8', 'm9', 'p1', 'p2', 'p3', 'p5', 'p6'],
      canPeng: true,
    }))
    expect(decision).toEqual({ kind: 'pass' })
  })
  it('碰后能提升听牌时才碰并给出后续弃牌索引', () => {
    const decision = decideClaim(claimView({
      hand: ['m4', 'm4', 'm1', 'm2', 'm3', 'm7', 'm8', 'm9', 'p1', 'p2', 'p3', 'p5', 's5'],
      canPeng: true,
    }))
    expect(decision.kind).toBe('peng')
    if (decision.kind === 'peng') expect(decision.discardIndex).toBeGreaterThanOrEqual(0)
  })
  it('能吃则吃', () => {
    const chiOptions: ChiMeld[] = [{ kind: 'sequence', tiles: ['m2', 'm3', 'm4'] }]
    const decision = decideClaim(claimView({
      hand: ['m2', 'm3', 'm5', 'm6', 'm7', 'p1', 'p2', 'p3', 'p5', 'p6', 'p7', 's1', 's2'],
      chiOptions,
    }))
    expect(decision).toEqual({ kind: 'chi', meld: chiOptions[0] })
  })
  it('吃完不听牌时选择过', () => {
    const chiOptions: ChiMeld[] = [{ kind: 'sequence', tiles: ['m2', 'm3', 'm4'] }]
    expect(decideClaim(claimView({
      hand: ['m2', 'm3', 'p1', 'p5', 's2'],
      chiOptions,
    }))).toEqual({ kind: 'pass' })
  })
  it('多种吃法选择吃后听牌最多的组合', () => {
    const chiOptions: ChiMeld[] = [
      { kind: 'sequence', tiles: ['m2', 'm3', 'm4'] },
      { kind: 'sequence', tiles: ['m3', 'm4', 'm5'] },
    ]
    const hand: TileType[] = ['m2', 'm3', 'm5', 'p1', 'p2', 'p3', 'p5', 'p6', 'p7', 's1', 's2', 's3', 's5']
    const waitsAfterChi = (meld: ChiMeld) => {
      const remaining = [...hand]
      meld.tiles.forEach((meldTile) => {
        if (meldTile === 'm4') return
        remaining.splice(remaining.indexOf(meldTile), 1)
      })
      return Math.max(...remaining.map((_, index) => waitingTiles(
        remaining.filter((__, candidateIndex) => candidateIndex !== index),
        1,
        JOKERS,
      ).length))
    }
    const expected = waitsAfterChi(chiOptions[1]) > waitsAfterChi(chiOptions[0]) ? chiOptions[1] : chiOptions[0]
    const decision = decideClaim(claimView({ hand, chiOptions }))
    expect(decision.kind).toBe('chi')
    if (decision.kind === 'chi') expect(decision.meld).toEqual(expected)
  })
  it('没有任何可改善听牌的动作时过', () => {
    expect(decideClaim(claimView())).toEqual({ kind: 'pass' })
  })
  it('手牌已有四五六万时不会为了打安全张硬吃六万再打六万', () => {
    const hand: TileType[] = ['m6', 'm4', 'm5', 's7', 'm1', 'p5', 's8', 'm1', 's9', 'p7', 'm9', 'p6', 'm1']
    const chiOptions = canChi(hand, 'm6', JOKERS)
    expect(chiOptions.length).toBeGreaterThan(0)
    expect(decideClaim(claimView({
      hand, tile: 'm6', chiOptions, visibleTiles: hand, publicTiles: ['m6'],
    }))).toEqual({ kind: 'pass' })
  })
  it('手牌已听牌且吃六万只能换出同面牌时不硬吃', () => {
    const hand: TileType[] = ['m6', 'm4', 'm5', 's1', 'west', 'p7', 'east', 's7', 's1', 's8', 'p9', 's6', 'p8']
    const chiOptions = canChi(hand, 'm6', JOKERS)
    expect(decideClaim(claimView({
      hand, tile: 'm6', chiOptions, visibleTiles: hand, publicTiles: ['m6'],
    }))).toEqual({ kind: 'pass' })
  })
})

describe('抢杠', () => {
  it('能抢必抢', () => {
    expect(decideRobKong({ hand: [], exposedMelds: 0, tile: 'east', from: 0, jokers: JOKERS })).toBe('win')
  })
})

describe('弃牌启发式', () => {
  it('优先保留精，打出孤张', () => {
    const hand: TileType[] = ['m1', 'm2', 'north', 'white']
    const index = chooseDiscardIndex(hand, ['north', 'white'], () => 0)
    expect(hand[index]).toBe('m1')
  })
  it('精牌可以被 AI 作为普通牌打出', () => {
    const hand: TileType[] = ['north', 'white', 'east']
    const index = chooseDiscardIndex(hand, ['north', 'white'], () => 0)
    expect(hand[index]).toBe('east')
  })
  it('手里全是精牌时允许兜底打出精牌', () => {
    const hand: TileType[] = ['north', 'white']
    const index = chooseDiscardIndex(hand, ['north', 'white'], () => 0)
    expect(hand[index]).toBe('north')
  })

  it('开局阶段优先保留字牌，不因为孤张直接打出', () => {
    const hand: TileType[] = ['m1', 'm2', 'm3', 'm5', 'm6', 'm7', 'p1', 'p2', 'p3', 'p5', 'p6', 'east', 'south', 'white']
    const index = chooseDiscardIndex(hand, ['white'], () => 0, { exposedMelds: 0, earlyRound: true })
    expect(hand[index]).not.toBe('east')
    expect(hand[index]).not.toBe('south')
  })
})

describe('吉安麻将 AI 杠决策评估', () => {
  it('四面听东南西北时不把风牌拆成风杠', () => {
    // 两副露后的摸牌态：打出 p9 后，3条4条5条 + 东南西北听任一风牌。
    const hand: TileType[] = ['s3', 's4', 's5', 'east', 'south', 'west', 'north', 'p9']
    const decision = decideTurn(turnView(hand, [], 2, false, []))
    expect(decision.kind).toBe('discard')
    if (decision.kind === 'discard') expect(hand[decision.handIndex]).toBe('p9')
  })

  it('已听牌但暗杠后仍保持听牌时积极开杠（+6B 且多一次杠上开花）', () => {
    // 手牌已是 3 面子 + 北单吊（听北）；暗杠东后 3 面子 + 北仍是听北，不破坏听牌，应开杠。
    const hand: TileType[] = ['east', 'east', 'east', 'east', 'm2', 'm3', 'm4', 'p1', 'p2', 'p3', 's1', 's2', 's3', 'north']
    const decision = decideTurn(turnView(hand))
    expect(decision).toEqual({ kind: 'concealed-kong', tile: 'east' })
  })
  it('已听牌且暗杠会拆散听牌/高番牌型时放弃暗杠', () => {
    // 七对听牌（m1 四张算两对 + 4 对 + 北/西单吊）：暗杠 m1 会把七对听牌拆没，放弃暗杠。
    const hand: TileType[] = ['m1', 'm1', 'm1', 'm1', 'p1', 'p1', 's1', 's1', 'east', 'east', 'm2', 'm2', 'north', 'west']
    const decision = decideTurn(turnView(hand))
    expect(decision.kind).not.toBe('concealed-kong')
  })
  it('未听牌时仍暗杠（+6B 收益）', () => {
    // 手牌松散，暗杠不破坏成形结构
    const hand: TileType[] = ['m1', 'm1', 'm1', 'm1', 'm5', 'm6', 'p3', 'p4', 's7', 's8', 'east', 'south', 'west', 'north']
    const decision = decideTurn(turnView(hand))
    expect(decision).toEqual({ kind: 'concealed-kong', tile: 'm1' })
  })
  it('已听牌时放弃补杠（暴露第 4 张有被抢杠风险）', () => {
    // 1 副露时手牌 11 张：打出 east 后 10 张听 north（north 成对作将）。
    const hand: TileType[] = ['east', 'm2', 'm3', 'm4', 'p1', 'p2', 'p3', 's1', 's2', 's3', 'north']
    const melds = [{ type: 'peng', tile: 'east', tiles: ['east', 'east', 'east'] }]
    const decision = decideTurn(turnView(hand, melds, 1))
    expect(decision.kind).not.toBe('added-kong')
  })
  it('未听牌且牌河已见该牌时补杠', () => {
    const hand: TileType[] = ['east', 'm5', 'm6', 'p3', 'p4', 's7', 's8', 's9', 'north', 'south', 'west', 'red', 'green']
    const melds = [{ type: 'peng', tile: 'east', tiles: ['east', 'east', 'east'] }]
    const publicTiles: TileType[] = ['east']
    const decision = decideTurn({ ...turnView(hand, melds, 1), publicTiles })
    expect(decision.kind).toBe('added-kong')
  })
})

describe('吉安麻将 AI 特殊牌型潜力', () => {
  it('持有多种幺九牌时弃牌保留（十三幺方向）', () => {
    // 13 种幺九 + 孤张 m4：打出 m4 后剩 13 种各 1 张 → 听任意幺九成对（13 张听口），应打 m4。
    const hand: TileType[] = ['m1', 'm9', 'p1', 'p9', 's1', 's9', 'east', 'south', 'west', 'north', 'red', 'green', 'white', 'm4']
    const index = chooseDiscardIndex(hand, [], () => 0, {
      exposedMelds: 0,
      visibleTiles: [...hand, 'm4'],
      publicTiles: ['m4', 'm4', 'm4'],
    })
    expect(hand[index]).toBe('m4')
  })
  it('字牌齐全且数牌间隔好时朝十三烂/七星方向保留字牌', () => {
    const hand: TileType[] = ['east', 'south', 'west', 'north', 'red', 'green', 'white', 'm1', 'm4', 'm7', 'p2', 'p5', 'p8', 's1']
    const index = chooseDiscardIndex(hand, [], () => 0, {
      exposedMelds: 0,
      visibleTiles: [...hand, 's1'],
      publicTiles: ['s1', 's1', 's1'],
    })
    expect(hand[index]).toBe('s1')
  })
})

describe('拟人积极 AI：主动博精', () => {
  const jokers: TileType[] = ['s8', 's9']
  const hand: TileType[] = ['m1', 'm2', 'm3', 'p1', 'p2', 'p3', 's1', 's2', 's3', 'p5', 'p6', 'east', 'east', 's8']

  it('推精：多带一张精且打掉后仍听牌，就主动博精（转德国听牌）', () => {
    const view: JiananTurnView = {
      hand, melds: [], exposedMelds: 0, kongBloom: false, jokers, jokerSubstitutes: [], selfDiscards: [],
    }
    const decision = decideTurn(view, () => 0)
    expect(decision.kind).toBe('discard')
    if (decision.kind === 'discard') expect(hand[decision.handIndex]).toBe('s8')
  })

  
  it('推精：刚碰完未摸牌（skipDraw）时不能把完整牌形当自摸胡', () => {
    const complete: TileType[] = ['m1', 'm2', 'm3', 'p1', 'p2', 'p3', 's1', 's2', 's3', 'east', 'east']
    const normal = decideTurn({ hand: complete, melds: [], exposedMelds: 1, kongBloom: false, jokers: [] }, () => 0)
    expect(normal).toEqual({ kind: 'win' })
    const afterClaim = decideTurn({ hand: complete, melds: [], exposedMelds: 1, kongBloom: false, jokers: [], skipDraw: true }, () => 0)
    expect(afterClaim.kind).not.toBe('win')
  })
})

describe('拟人积极 AI：防守读牌', () => {
  it('残局对手两副露时，放弃危险中张改打安全字牌/现物', () => {
    const hand: TileType[] = ['m1', 'm2', 'm3', 'p1', 'p2', 'p3', 's1', 's2', 's3', 'm5', 'east', 'p9', 'north', 'west']
    const discards: TileType[] = ['east', 'm8', 'm9', 'p4', 'p5', 'p6', 'p7', 'p8', 's5', 's6']
    const melds = [
      { type: 'peng' as const, tile: 's7' as TileType, tiles: ['s7', 's7', 's7'] as TileType[] },
      { type: 'peng' as const, tile: 's9' as TileType, tiles: ['s9', 's9', 's9'] as TileType[] },
    ]
    const publicTiles = [...discards, ...melds.flatMap((meld) => meld.tiles)]
    const index = chooseDiscardIndex(hand, [], () => 0, {
      exposedMelds: 0,
      persona: true,
      visibleTiles: [...hand, ...publicTiles],
      publicTiles,
      wallCount: 14,
      opponents: [{ discards, melds }],
      selfDiscards: [],
      jokerSubstitutes: [],
    })
    expect(hand[index]).not.toBe('m5')
    expect(['east', 'north', 'west', 'p9']).toContain(hand[index])
  })
})

describe('拟人积极 AI：更积极吃碰与高番取舍', () => {
  it('二向听时吃牌降到一向听（仍有有效进张）就吃，旧口径会过', () => {
    const hand: TileType[] = ['m1', 'm2', 'm3', 'p1', 'p2', 'p3', 's4', 's5', 'east', 'east', 'north', 'west', 's9']
    const chiOptions: ChiMeld[] = [{ kind: 'sequence', tiles: ['s3', 's4', 's5'] }]
    const decision = decideClaim({
      hand,
      exposedMelds: 0,
      canPeng: false,
      canGang: false,
      tile: 's3',
      from: 1,
      chiOptions,
      jokers: [],
      jokerSubstitutes: [],
      selfDiscards: [],
    })
    expect(decision.kind).toBe('chi')
  })

  it('做七对等高番门清牌型时不轻易碰牌', () => {
    const hand: TileType[] = ['m1', 'm1', 'p2', 'p2', 's3', 's3', 'east', 'east', 'red', 'red', 'm5', 'm6', 'm7']
    const decision = decideClaim({
      hand,
      exposedMelds: 0,
      canPeng: true,
      canGang: false,
      tile: 'm1',
      from: 1,
      chiOptions: [],
      jokers: [],
      jokerSubstitutes: [],
      selfDiscards: [],
    })
    expect(decision).toEqual({ kind: 'pass' })
  })
})
