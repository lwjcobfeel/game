import { describe, expect, it } from 'vitest'
import type { TileType } from '../../core/contracts/types'
import { chooseDiscardIndex, decideTurn, type JiananTurnView } from './jiananAi'
import type { OpponentView } from './aiRead'
import type { PlayStyleTuning } from '../../shared/ai/playStyle'

// 四组顺子（m123 m456 m789 p123）+ p5 + east：
//   打 east → 听 p5（明面已见 2 张，还剩 2 张）；打 p5 → 听 east（明面只见手里 1 张，还剩 3 张）。
// 也就是：打 p5 听口更好，但 p5 是中张危险牌；打 east 安全，但听口少一张。
const HAND: TileType[] = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9', 'p1', 'p2', 'p3', 'p5', 'east']

/** 三家都碰了两组（不同花色，不构成染手），残局：威胁高。 */
const OPPONENTS: OpponentView[] = Array.from({ length: 3 }, () => ({
  discards: [],
  melds: [
    { type: 'peng', tile: 'm1', tiles: ['m1', 'm1', 'm1'] },
    { type: 'peng', tile: 's2', tiles: ['s2', 's2', 's2'] },
  ],
}))

function view(style?: PlayStyleTuning | null): JiananTurnView {
  return {
    hand: [...HAND],
    melds: [],
    exposedMelds: 0,
    kongBloom: false,
    jokers: [],
    jokerSubstitutes: [],
    // 明面：手里 14 张 + 额外见过一张 p5；牌河（publicTiles）只算手里这些，避免安全分偏袒 p5。
    visibleTiles: [...HAND, 'p5'],
    publicTiles: [...HAND],
    wallCount: 20,
    opponents: OPPONENTS,
    style: style ?? null,
  }
}

function tuning(overrides: Partial<PlayStyleTuning>): PlayStyleTuning {
  return { floatScale: 1, dangerScale: 1, efficiencyScale: 1, valueScale: 1, claimBias: 0, ...overrides }
}

function chosenTile(style?: PlayStyleTuning | null): TileType {
  const decision = decideTurn(view(style), () => 0)
  expect(decision.kind).toBe('discard')
  return HAND[(decision as { kind: 'discard'; handIndex: number }).handIndex]
}

describe('AI 打法风格调参接入', () => {
  it('放炮危险权重调低（更敢冲）时宁可打危险中张保听口，调高（更保守）时打字牌', () => {
    // 原版：打 east（安全），听 p5 剩 2 张。
    expect(chosenTile(null)).toBe('east')
    // dangerScale 0.3：更敢冲，打 p5（危险），保住 east 的 3 张听口。
    expect(chosenTile(tuning({ dangerScale: 0.3 }))).toBe('p5')
    // dangerScale 1.5：更保守，坚持打字牌 east。
    expect(chosenTile(tuning({ dangerScale: 1.5 }))).toBe('east')
  })

  it('不传 style 与传默认倍率结果一致（原版行为不变）', () => {
    expect(chosenTile(undefined)).toBe(chosenTile(tuning({})))
  })

  it('失误率：低档位偶尔在分差很小的候选里换一张，失误率为 0 时永不换', () => {
    const hand: TileType[] = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 'p7', 'p8', 's5', 'east', 'south']
    const options = {
      exposedMelds: 0,
      persona: true as const,
      plan: null,
      visibleTiles: [...hand],
      publicTiles: [...hand],
      wallCount: 40,
      style: { floatScale: 1, dangerScale: 1, efficiencyScale: 1, valueScale: 1, claimBias: 0, mistakeChance: 1 },
    }
    const best = chooseDiscardIndex([...hand], [], () => 0, options)
    const slipped = chooseDiscardIndex([...hand], [], () => 1, options)
    expect(slipped).not.toBe(best)
    // 只在「状态相同、分差不大」的候选中换：换完仍是打孤张字牌，不会乱拆搭子
    expect(['east', 'south']).toContain(hand[slipped])
    // 高赛区/高档位 mistakeChance 为 0：同样随机数也永远选最优
    const precise = chooseDiscardIndex([...hand], [], () => 1, {
      ...options,
      style: { ...options.style, mistakeChance: 0 },
    })
    expect(precise).toBe(best)
  })
})
