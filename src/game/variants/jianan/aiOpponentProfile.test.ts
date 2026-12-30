import { describe, expect, it } from 'vitest'
import type { Meld, TileType } from '../../core/contracts/types'
import { buildOpponentProfile } from './aiOpponentProfile'

function peng(tile: TileType): Meld {
  return { type: 'peng', tile, tiles: [tile, tile, tile] }
}

describe('aiOpponentProfile 本局行为档案', () => {
  it('副露集中：两副以上同花色视为染手，置信度较高', () => {
    const profile = buildOpponentProfile(['m1', 'm2'], [peng('p5'), peng('p6')])
    expect(profile.focusSuit).toBe('p')
    expect(profile.focusConfidence).toBeGreaterThan(0.7)
  })

  it('牌河也能读出染手：打了 6 张以上且唯一一门几乎没打', () => {
    // 一直打万和条，筒子一张没打 → 在做/留筒子
    const profile = buildOpponentProfile(['m1', 'm2', 'm3', 's1', 's2', 's3'], [])
    expect(profile.focusSuit).toBe('p')
    expect(profile.focusConfidence).toBeGreaterThan(0.3)
    // 两门都没打（只打万和字牌）→ 信息不足，不硬猜
    const ambiguous = buildOpponentProfile(['m1', 'm2', 'm3', 'm4', 'east', 'south', 'west'], [])
    expect(ambiguous.focusSuit).toBeNull()
  })

  it('副露在别的花色时，牌河染手判断要大幅折让', () => {
    const riverOnly = buildOpponentProfile(['m1', 'm2', 'm3', 's1', 's2', 's3'], [])
    const crossed = buildOpponentProfile(['m1', 'm2', 'm3', 's1', 's2', 's3'], [peng('m7')])
    expect(riverOnly.focusSuit).toBe('p')
    // 副露万子却在牌河留筒子：多半只是巧合，不当真染手
    expect(crossed.focusConfidence).toBeLessThan(riverOnly.focusConfidence * 0.6)
  })

  it('听牌信号很轻：中后盘突然打出生张字牌、或副露后牌河拉长才略升', () => {
    const quiet = buildOpponentProfile(['m1', 'm2', 'm3'], [])
    expect(quiet.tenpaiTell).toBe(0)
    const lateHonor = buildOpponentProfile(['m1', 'm2', 'm3', 'p1', 'p2', 'p3', 's1', 's2', 'east'], [])
    expect(lateHonor.tenpaiTell).toBeGreaterThan(0)
    const melded = buildOpponentProfile(['m1', 'm2', 'm3', 'p1', 'p2', 'p3'], [peng('s5'), peng('s6')])
    expect(melded.tenpaiTell).toBeGreaterThan(0)
    expect(melded.tenpaiTell).toBeLessThanOrEqual(0.06)
  })

  it('花色保留度：某门一张没打最高，打得占比高最低', () => {
    const profile = buildOpponentProfile(['m1', 'm2', 'm3', 'm4', 'p1', 'p2'], [])
    expect(profile.suitHold.s).toBe(1)
    expect(profile.suitHold.m).toBeLessThan(0.1)
    expect(profile.suitHold.p).toBeLessThan(0.9)
    // 字牌区不算「数牌占比」，短牌河给中性值
    const honors = buildOpponentProfile(['east', 'south'], [])
    expect(honors.suitHold.m).toBe(0.5)
  })
})
