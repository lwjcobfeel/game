import { describe, expect, it } from 'vitest'
import type { TileType } from '../../core/contracts/types'
import { JIANAN_RULESET } from './jiananRules'
import { decideTurn } from './jiananAi'
import { createHandAiState, type HandAiState } from './aiHandSession'
import { JiananAiController, type JiananTurnContext } from './jiananControllers'

const HAND: TileType[] = [
  'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p2', 'p3', 'p4', 's6', 's7', 's8', 'east', 'south',
]

describe('AI 会话状态接入决策与控制器', () => {
  it('decideTurn 传入 aiState 后逐回合推进并回传新状态', () => {
    const state = createHandAiState(null, () => 0.5)
    const view = {
      hand: [...HAND],
      melds: [],
      exposedMelds: 0,
      kongBloom: false,
      jokers: [] as TileType[],
      visibleTiles: [...HAND],
      publicTiles: [] as TileType[],
      wallCount: 50,
      jokerSubstitutes: [] as TileType[],
      selfDiscards: [] as TileType[],
      opponents: [],
      aiState: state,
      ruleset: JIANAN_RULESET,
    }
    const first = decideTurn(view, () => 0.5)
    expect(first.kind).toBe('discard')
    expect(first.aiState?.turns).toBe(1)
    const second = decideTurn({ ...view, wallCount: 40, aiState: first.aiState }, () => 0.5)
    expect(second.kind).toBe('discard')
    expect(second.aiState?.turns).toBe(2)
    // 同一手牌会话应被带回，而不是每次新建
    expect(second.aiState?.intent).toBeDefined()
  })

  it('控制器换局（roundId 变化）会重置手牌会话，同一局内保留', async () => {
    const controller = new JiananAiController(
      { turn: 0, afterKong: 0, claim: 0 },
      (fn) => fn(),
      () => null,
    )
    const ctx: JiananTurnContext = {
      hand: [...HAND],
      melds: [],
      exposedMelds: 0,
      kongBloom: false,
      skipDraw: false,
      isDealer: false,
      jokers: [],
      visibleTiles: [...HAND],
      publicTiles: [],
      wallCount: 50,
      jokerSubstitutes: [],
      selfDiscards: [],
      opponents: [],
      roundId: 1,
      ruleset: JIANAN_RULESET,
    }
    await controller.requestTurn(ctx)
    const internal = controller as unknown as { handState: HandAiState | null }
    expect(internal.handState?.turns).toBe(1)
    await controller.requestTurn({ ...ctx, wallCount: 44 })
    expect(internal.handState?.turns).toBe(2)
    await controller.requestTurn({ ...ctx, roundId: 2 })
    expect(internal.handState?.turns).toBe(1)
  })
})
