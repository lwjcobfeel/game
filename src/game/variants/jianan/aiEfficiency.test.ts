import { describe, expect, it } from 'vitest'
import type { TileType } from '../../core/contracts/types'
import { evaluateHandProgress } from '../../shared/ai/handProgress'
import { oneShantenQualityUkeire } from './jiananAi'
import { waitingTiles } from './jiananRules'

const hand: TileType[] = ['m1', 'm2', 'm3', 'p1', 'p2', 'p3', 's1', 's2', 's5', 's6', 'east', 'east', 'north']
const options = {
  exposedMelds: 0,
  wildcardTiles: [] as TileType[],
  visibleTiles: hand,
  waitingTiles: (tiles: TileType[], exposed: number) => waitingTiles(tiles, exposed, [], []),
  specialHands: true,
}

describe('精确牌效：一向听进张质量', () => {
  it('按摸进后的最终听口活张给进张加权，不再只数有效牌种类', () => {
    const progress = evaluateHandProgress([...hand], options)
    expect(progress.shanten).toBe(1)
    expect(progress.effectiveTiles.length).toBeGreaterThan(0)
    const weighted = oneShantenQualityUkeire(hand, progress, hand, 0, [], 'jianan-legacy', [])
    expect(weighted).toBeGreaterThan(0)
    expect(Number.isFinite(weighted)).toBe(true)
    // 进张质量与原始张数口径不同：有进张能听宽口时，加权值应高于简单计数的一半。
    expect(weighted).toBeGreaterThan(progress.ukeire * 0.5)
  })

  it('听牌或没有有效进张时不改变原值', () => {
    const ready = evaluateHandProgress([...hand], options)
    expect(oneShantenQualityUkeire(hand, { ...ready, shanten: 0, effectiveTiles: [] }, hand, 0, [], 'jianan-legacy', [])).toBe(ready.ukeire)
  })
})
