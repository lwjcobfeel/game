import { describe, expect, it } from 'vitest'
import { effectiveExploration, softmaxPickCandidate } from './aiSoftChoice'

const ITEMS = [
  { index: 1, netScore: 100 },
  { index: 2, netScore: 97 },
  { index: 3, netScore: 80 },
]

describe('候选软选择（softmax）', () => {
  it('温度 0 或候选不足时不软选；random()=0 时仍选最优候选', () => {
    expect(softmaxPickCandidate(ITEMS, 0, () => 0)).toBeNull()
    expect(softmaxPickCandidate(ITEMS.slice(0, 1), 0.8, () => 0.5)).toBeNull()
    expect(softmaxPickCandidate(ITEMS, 0.8, () => 0)?.index).toBe(1)
  })

  it('分差大的候选不会进入池子；分差小的高随机数可以选到次优', () => {
    // 100 与 80 差 20，在 temp=0.2 窗口 9.2 之外
    const far = softmaxPickCandidate(ITEMS, 0.2, () => 0.999)
    expect(far?.index).not.toBe(3)
    const close = softmaxPickCandidate(ITEMS, 0.8, () => 0.999)
    expect(close?.index).toBe(2)
  })

  it('有效探索温度随性格多变度提高，落后时更敢试、领先时更稳', () => {
    expect(effectiveExploration(0, 0.5)).toBe(0)
    expect(effectiveExploration(0.5, 0.9)).toBeGreaterThan(effectiveExploration(0.5, 0.2))
    expect(effectiveExploration(0.5, 0.5, -0.8)).toBeGreaterThan(effectiveExploration(0.5, 0.5, 0.8))
    expect(effectiveExploration(2, 2)).toBeLessThanOrEqual(1)
  })
})
