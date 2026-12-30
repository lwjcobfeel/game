import { describe, expect, it } from 'vitest'
import type { TileType } from '../../core/contracts/types'
import type { PlayStyleTuning } from '../../shared/ai/playStyle'
import { JIANAN_RULESET } from './jiananRules'
import { decideTurn } from './jiananAi'
import { createHandAiState, type HandAiState } from './aiHandSession'
import { JiananAiController, type JiananTurnContext } from './jiananControllers'
import type { JiananAiExperiment } from './aiStrategyConfig'

const SYMMETRIC_HAND: TileType[] = [
  'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's6', 's7', 's8', 'east', 'north',
]

const GREEDY: PlayStyleTuning = { floatScale: 1.15, dangerScale: 1, efficiencyScale: 0.9, valueScale: 1.22, claimBias: 0 }

function turnView(overrides: Record<string, unknown> = {}) {
  return {
    hand: [...SYMMETRIC_HAND],
    melds: [],
    exposedMelds: 0,
    kongBloom: false,
    jokers: [] as TileType[],
    visibleTiles: [...SYMMETRIC_HAND],
    publicTiles: [] as TileType[],
    wallCount: 50,
    jokerSubstitutes: [] as TileType[],
    selfDiscards: [] as TileType[],
    opponents: [],
    ruleset: JIANAN_RULESET,
    emitThought: true,
    baseDelay: 0,
    ...overrides,
  }
}

describe('阶段 3 策略接入：软选择 / 原型 / 开关', () => {
  it('探索温度开启后，同分候选会按 softmax 给出不同选择；温度 0 时保持最优', () => {
    const state = createHandAiState(GREEDY, () => 0.5, { exploration: 0 })
    const best = decideTurn(turnView({
      aiState: state,
      strategy: { exploration: 0, bubbleMode: 'off' },
    }), () => 0)
    const bestAgain = decideTurn(turnView({
      aiState: state,
      strategy: { exploration: 0, bubbleMode: 'off' },
    }), () => 0.999)
    expect(best.kind).toBe('discard')
    expect(bestAgain.kind).toBe('discard')
    if (best.kind !== 'discard' || bestAgain.kind !== 'discard') return
    expect(bestAgain.handIndex).toBe(best.handIndex)

    const varied = decideTurn(turnView({
      aiState: state,
      strategy: { exploration: 1, bubbleMode: 'off' },
    }), () => 0.999)
    expect(varied.kind).toBe('discard')
    if (varied.kind !== 'discard') return
    expect(varied.handIndex).not.toBe(best.handIndex)
  })

  it('角色原型偏移意图：同一牌风开启原型时更贴近该原型，关闭时回到纯系数结果', () => {
    const withArchetype = createHandAiState(GREEDY, () => 0.5)
    const without = createHandAiState(GREEDY, () => 0.5, { archetype: false })
    expect(withArchetype.archetype).toBe('builder')
    expect(without.archetype).toBe('builder')
    expect(withArchetype.intent.value).toBeGreaterThan(without.intent.value)
    expect(withArchetype.intent.patience).toBeGreaterThan(without.intent.patience)
  })

  it('strategyV2 总开关关闭时控制器不建会话、不推进记忆；重新打开后从新一轮开始', async () => {
    let experiment: JiananAiExperiment = { strategyV2: false }
    const controller = new JiananAiController(
      { turn: 0, afterKong: 0, claim: 0 },
      (fn) => fn(),
      () => GREEDY,
      () => null,
      undefined,
      () => experiment,
    )
    const ctx: JiananTurnContext = {
      hand: [...SYMMETRIC_HAND],
      melds: [],
      exposedMelds: 0,
      kongBloom: false,
      skipDraw: false,
      isDealer: false,
      jokers: [],
      visibleTiles: [...SYMMETRIC_HAND],
      publicTiles: [],
      wallCount: 50,
      jokerSubstitutes: [],
      selfDiscards: [],
      opponents: [],
      roundId: 7,
      ruleset: JIANAN_RULESET,
    }
    await controller.requestTurn(ctx)
    const internal = controller as unknown as { handState: HandAiState | null }
    expect(internal.handState).toBeNull()

    experiment = { strategyV2: true, strategy: { bubbleMode: 'key', exploration: 0 } }
    await controller.requestTurn(ctx)
    expect(internal.handState?.turns).toBe(1)
    await controller.requestTurn({ ...ctx, wallCount: 44 })
    expect(internal.handState?.turns).toBe(2)
  })
})
