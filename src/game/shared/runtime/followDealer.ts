// 「跟庄」规则：开局第一圈，庄家打出的第一张牌，三个闲家在第一圈各出一张同牌，
// 则庄家向其他三家各给付 10 个底分（1 元场即庄家 −30 元、三家各 +10 元；不影响牌局进行）。
// 窗口失效：闲家出牌不同 / 庄家再次出牌 / 同一闲家重复出牌 / 发生吃、碰、杠等打断动作。
import type { GamePlayer, ScoreDelta, TileType } from '../../core/contracts/types'

export interface FollowDealerSnapshot {
  started: boolean
  active: boolean
  tile: TileType | null
  followed: number[]
}

export interface FollowDealerTracker {
  /** 每次正常出牌后调用；触发跟庄给付时返回 true（由 onTrigger 完成给付展示）。 */
  onDiscard(playerIndex: number, tile: TileType): boolean
  /** 吃/碰/杠等打断第一圈的动作发生时调用，窗口立即失效。 */
  interrupt(): void
  /** 每局开局时重置。 */
  reset(): void
  /** 断点续玩：保存 / 恢复跟庄窗口状态。 */
  snapshot(): FollowDealerSnapshot
  restore(snapshot: FollowDealerSnapshot): void
}

export interface FollowDealerTrackerOptions {
  players: GamePlayer[]
  dealerIndex(): number
  baseScore: number
  onTrigger(deltas: ScoreDelta[]): void
  /** 金额模式：把原始分变动换算成整数元（保持零和）；不传则按原始分。 */
  convertDeltas?: (deltas: number[]) => number[]
}

export function createFollowDealerTracker(options: FollowDealerTrackerOptions): FollowDealerTracker {
  const { players, dealerIndex, baseScore, onTrigger, convertDeltas } = options
  let started = false
  let active = false
  let tile: TileType | null = null
  const followed: number[] = []

  function onDiscard(playerIndex: number, discarded: TileType): boolean {
    if (!started) {
      // 开局第一张出牌者必须是庄家（首弃），进入跟庄窗口。
      if (playerIndex !== dealerIndex()) return false
      started = true
      active = true
      tile = discarded
      followed.length = 0
      return false
    }
    if (!active) return false
    if (playerIndex === dealerIndex() || followed.includes(playerIndex) || discarded !== tile) {
      active = false
      return false
    }
    followed.push(playerIndex)
    if (followed.length === 3) {
      active = false
      onTrigger(applyFollowDealerScore(players, dealerIndex(), baseScore, convertDeltas))
      return true
    }
    return false
  }

  function interrupt() {
    active = false
  }

  function reset() {
    started = false
    active = false
    tile = null
    followed.length = 0
  }

  function snapshot(): FollowDealerSnapshot {
    return { started, active, tile, followed: [...followed] }
  }

  function restore(saved: FollowDealerSnapshot) {
    started = Boolean(saved?.started)
    active = Boolean(saved?.active)
    tile = saved?.tile ?? null
    followed.length = 0
    followed.push(...(Array.isArray(saved?.followed) ? saved.followed : []))
  }

  return { onDiscard, interrupt, reset, snapshot, restore }
}

/** 跟庄给付倍数：每家 10 个底分，庄家共付 30 个底分。 */
export const FOLLOW_DEALER_UNITS = 10

/** 庄家向其他三家各付 FOLLOW_DEALER_UNITS 个底分：庄家 −3×10B，三家各 +10B（金额模式下按底注换算成整数元）。 */
export function applyFollowDealerScore(
  players: GamePlayer[],
  dealerIndex: number,
  baseScore: number,
  convertDeltas?: (deltas: number[]) => number[],
): ScoreDelta[] {
  const unit = baseScore * FOLLOW_DEALER_UNITS
  const rawDeltas = players.map((_, index) => (index === dealerIndex ? -unit * 3 : unit))
  const amounts = convertDeltas ? convertDeltas(rawDeltas) : rawDeltas
  const deltas: ScoreDelta[] = [{ playerIndex: dealerIndex, amount: amounts[dealerIndex] }]
  players.forEach((player, index) => {
    player.score += amounts[index]
    if (index !== dealerIndex) deltas.push({ playerIndex: index, amount: amounts[index] })
  })
  return deltas.filter((delta) => delta.amount !== 0)
}
