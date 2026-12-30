import { describe, expect, it } from 'vitest'
import { runAiBehaviorBenchmark } from './aiBehaviorEval'

function heavyMode(): boolean {
  const runtime = globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }
  return runtime.process?.env?.AI_EVAL === '1'
}

describe('AI 行为离线评测底座', () => {
  it('固定种子批量决策：可复现、路线有多样性、策略切换受控', () => {
    const report = runAiBehaviorBenchmark({ seed: 20261230, hands: 18, turnsPerHand: 4 })
    expect(report.decisions).toBeGreaterThan(20)
    expect(report.avgRoutesPerHand).toBeGreaterThan(1)
    const activeRoutes = Object.values(report.routeCounts).filter((count) => count > 0).length
    expect(activeRoutes).toBeGreaterThanOrEqual(2)
    expect(report.avgRouteConfidence).toBeGreaterThan(0.4)
    expect(report.routeSwitches).toBeLessThanOrEqual(report.routeTransitions)
    expect(report.routeSwitchRate).toBeLessThan(0.9)
    expect(report.p95DecisionMs).toBeLessThan(2000)

    const again = runAiBehaviorBenchmark({ seed: 20261230, hands: 18, turnsPerHand: 4 })
    expect(again.routeCounts).toEqual(report.routeCounts)
    expect(again.planCounts).toEqual(report.planCounts)
    expect(again.avgIntent).toEqual(report.avgIntent)
    expect(again.avgRoutesPerHand).toBe(report.avgRoutesPerHand)
  })

  it('大批量评测入口（AI_EVAL=1 时输出完整 JSON，供调参 A/B 对照）', () => {
    if (!heavyMode()) return
    const report = runAiBehaviorBenchmark({ seed: 20261230, hands: 80, turnsPerHand: 4 })
    console.log(`[AI_EVAL] ${JSON.stringify(report)}`)
    expect(report.decisions).toBeGreaterThan(100)
  }, 120_000)
})
