// 「吉安麻将」杠执行：暗杠 / 加杠，杠分即时结算。
// 明杠（直杠）与碰复用 core/rules/actions 的 performDiscardGang / performPeng。
import type { ScoreDelta, TableActionType, TileType } from '../../core/contracts/types'
import { PACE_MS } from '../../core/local/localGameConfig'
import { applyKongScoreWithMoney } from './jiananScoring'
import type { JiananGameState } from './jiananState'
import { createKongActionExecutor } from '../../shared/runtime/kongActionExecutor'
import { sortTilesWithJokers } from '../../core/rules/tiles'
import { JIANAN_RULESET } from './jiananRules'
import type { RuleSet } from '../../core/rules/ruleset'


interface JiananKongOptions {
  state: JiananGameState
  showTableAction(type: TableActionType, actorIndex: number, sourceIndex: number | null, tile: TileType, meldIndex: number): void
  showScoreFlow(deltas: ScoreDelta[]): void
  playSound(name: string, volume?: number): unknown
  later(callback: () => void, delay: number): number
  beginTurn(playerIndex: number, options: { fromTail: true }): unknown
  ruleset?: RuleSet
  convertDeltas?: (deltas: number[]) => number[]
}

export function createJiananKong(options: JiananKongOptions) {
  const { state } = options
  const ruleset = options.ruleset ?? JIANAN_RULESET
  const common = createKongActionExecutor({
    ...options,
    sortHand: (hand) => sortTilesWithJokers(hand, state.jokerTiles.value),
    scoreKong: (players, playerIndex, kind, fromIndex) => applyKongScoreWithMoney(
      players, ruleset, playerIndex, kind, fromIndex ?? null, options.convertDeltas,
    ),
    addedKongDelay: PACE_MS.afterKongSettle,
  })

  return { ...common }
}
