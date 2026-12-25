import { createTileFlowExecutor } from '../../shared/runtime/tileFlowExecutor'
import type { JiananController } from './jiananControllers'
import type { JiananGameState } from './jiananState'
import type { createJiananTurnOrchestrator } from './jiananTurnOrchestrator'
import { sortTilesWithJokers } from '../../core/rules/tiles'
import { takeJiananTailTile } from './jiananWall'
import type { FollowDealerTracker } from '../../shared/runtime/followDealer'
import type { GamePlayer } from '../../core/contracts/types'

interface JiananTileFlowOptions {
  state: JiananGameState
  controllers: JiananController[]
  getTurnOrchestrator(): ReturnType<typeof createJiananTurnOrchestrator>
  endDraw(): unknown
  playSound(name: string, volume?: number): unknown
  playSoundAndWait?: (name: string, volume?: number) => Promise<void>
  shouldAnnounceDiscard?: (playerIndex: number, player: GamePlayer) => boolean
  later(callback: () => void, delay: number): number
  stopCountdown(): void
  followDealer?: FollowDealerTracker
}

export function createJiananTileFlow(options: JiananTileFlowOptions) {
  return createTileFlowExecutor({
    ...options,
    sortHand: (hand) => sortTilesWithJokers(hand, options.state.jokerTiles.value),
    getTurnFlow: options.getTurnOrchestrator,
    takeTailTile: takeJiananTailTile,
  })
}
