import { describe, expect, it } from 'vitest'
import type { PlayStyleTuning } from '../../shared/ai/playStyle'
import { applyPlanToStyle, choosePlan, traitsFromTuning } from './aiPlan'

const NEUTRAL: PlayStyleTuning = {
  floatScale: 1, dangerScale: 1, efficiencyScale: 1, valueScale: 1, claimBias: 0,
}

function tuning(overrides: Partial<PlayStyleTuning>): PlayStyleTuning {
  return { ...NEUTRAL, ...overrides }
}

describe('aiPlan 性格与局内计划', () => {
  it('牌风系数换算成可感知性格：贪大牌/保守/求快/爱碰', () => {
    const greedy = traitsFromTuning(tuning({ valueScale: 1.25, floatScale: 1.18, efficiencyScale: 0.9, claimBias: 2 }))
    const cautious = traitsFromTuning(tuning({ dangerScale: 1.18, claimBias: 8, efficiencyScale: 0.96 }))
    const fastClaim = traitsFromTuning(tuning({ efficiencyScale: 1.16, claimBias: -10, dangerScale: 0.9 }))
    expect(greedy.greedy).toBeGreaterThan(0.85)
    expect(cautious.cautious).toBeGreaterThan(0.8)
    expect(cautious.aggressive).toBeLessThan(0.3)
    expect(fastClaim.fast).toBeGreaterThan(0.8)
    expect(fastClaim.aggressive).toBeGreaterThan(0.7)
    expect(traitsFromTuning(null)).toMatchObject({ greedy: 0.5, cautious: 0.5, aggressive: 0.5, fast: 0.5 })
  })

  it('已听牌不弃胡：威胁再大也继续抢听', () => {
    const plan = choosePlan({ ready: true, shanten: 0, threat: 0.95, wallCount: 12 })
    expect(plan.id).toBe('quick')
  })

  it('手牌差、对手威胁大、接近残局时转入防守', () => {
    const plan = choosePlan({ ready: false, shanten: 2, threat: 0.9, wallCount: 14 })
    expect(plan.id).toBe('guard')
    expect(plan.dangerScale).toBeGreaterThan(1.3)
    expect(plan.claimBias).toBeGreaterThan(10)
  })

  it('安全局面劣手不防守：正常按抢听打', () => {
    const plan = choosePlan({ ready: false, shanten: 2, threat: 0.1, wallCount: 70 })
    expect(plan.id).toBe('quick')
  })

  it('贪大牌性格在有牌型基础时选择做大牌', () => {
    const plan = choosePlan({
      ready: false,
      shanten: 1,
      specialScore: 8,
      exposedMelds: 0,
      style: tuning({ valueScale: 1.22, floatScale: 1.18, efficiencyScale: 0.9 }),
      threat: 0.1,
      wallCount: 50,
    })
    expect(plan.id).toBe('big')
    expect(plan.valueScale).toBeGreaterThan(1.1)
  })

  it('领先想守住、落后想搏一把（桌面分差影响残局选择）', () => {
    const base = { ready: false, shanten: 1, specialScore: 2, exposedMelds: 1, threat: 0.55, wallCount: 24, style: NEUTRAL }
    const leading = choosePlan({ ...base, situation: { myScore: 1300, opponentScores: [900, 1000, 1000] } })
    const trailing = choosePlan({ ...base, situation: { myScore: 700, opponentScores: [1100, 1100, 1100] } })
    expect(leading.id).toBe('guard')
    expect(trailing.id).not.toBe('guard')
  })

  it('落后且手牌有一向听+牌型潜力时选择搏大牌', () => {
    const plan = choosePlan({
      ready: false,
      shanten: 1,
      specialScore: 6,
      exposedMelds: 0,
      threat: 0.2,
      wallCount: 30,
      style: NEUTRAL,
      situation: { myScore: 650, opponentScores: [1100, 1100, 1100] },
    })
    expect(plan.id).toBe('big')
  })

  it('计划倍率叠到牌风上：系数相乘、副露门槛相加；都没有时返回 null', () => {
    const style = tuning({ valueScale: 1.1, dangerScale: 1.05, claimBias: -4 })
    const plan = choosePlan({ ready: false, shanten: 1, style, threat: 0.9, wallCount: 12 })
    expect(plan.id).toBe('guard')
    const merged = applyPlanToStyle(style, plan)!
    expect(merged.valueScale).toBeCloseTo(1.1 * 0.85)
    expect(merged.dangerScale).toBeCloseTo(1.05 * 1.45)
    expect(merged.claimBias).toBe(-4 + 14)
    expect(applyPlanToStyle(null, null)).toBeNull()
  })
})
