// 对手本局行为档案（在线更新、纯函数、可 JSON 克隆）。
//
// 不查暗手、不依赖记忆库：每次决策只从对手当前公开的牌河与副露重新算出一份小档案，
// 让 AI 像人一样读「桌面上正在发生的事」：
//   1. 做花色/染手：不只看副露，也从牌河判断——最近连续只打另外两门，说明在留某一门；
//      只有一门像在留时才敢当染手，两门都没打（信息不足/对倒）时视为看不出，不乱猜；
//   2. 听牌信号：中后盘突然打出生张字牌、副露后牌河继续拉长、门清长牌河，都略微上调威胁；
//   3. 花色保留度：某门打得越少越可疑（该门相对危险），打得越多（该门不要）相对安全。
import type { Meld, TileType } from '../../core/contracts/types'

export type SuitKey = 'm' | 'p' | 's'

export interface OpponentProfile {
  /** 最可能在做/保留的花色；null 表示没有明显集中。 */
  focusSuit: SuitKey | null
  /** 0~1 对该判断的置信度。 */
  focusConfidence: number
  /** 0~1 从牌河/副露读出的额外听牌信号（叠加在基础威胁上，调用方封顶）。 */
  tenpaiTell: number
  /** 各花色「没怎么打」程度（0~1，越高越像在留这门）。 */
  suitHold: Record<SuitKey, number>
  /** 牌河弃牌张数。 */
  turns: number
}

const SUITS: readonly SuitKey[] = ['m', 'p', 's']

function suitOf(tile: string): SuitKey | null {
  const head = tile[0]
  return head === 'm' || head === 'p' || head === 's' ? head : null
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1, value))
}

export function buildOpponentProfile(discards: readonly TileType[], melds: readonly Meld[]): OpponentProfile {
  const turns = discards.length
  const discardCount: Record<SuitKey, number> = { m: 0, p: 0, s: 0 }
  let honorDiscards = 0
  for (const tile of discards) {
    const suit = suitOf(tile)
    if (suit) discardCount[suit] += 1
    else honorDiscards += 1
  }
  const meldCount: Record<SuitKey, number> = { m: 0, p: 0, s: 0 }
  for (const meld of melds) {
    const suit = suitOf(meld.tile)
    if (suit) meldCount[suit] += 1
  }

  // 1) 副露集中：≥2 副露且同一门占 70% 以上，强信号。
  let focusSuit: SuitKey | null = null
  let focusConfidence = 0
  if (melds.length >= 2) {
    for (const suit of SUITS) {
      const share = meldCount[suit] / melds.length
      if (share >= 0.7) {
        focusSuit = suit
        focusConfidence = Math.min(0.9, 0.75 + (share - 0.7) * 0.5)
      }
    }
  }

  // 2) 牌河读染手：打了 6 张以上、某一门几乎没打（≤1 张）而另外两门合计打了 ≥4 张。
  //    必须唯一一门符合；两门都没打说明信息不足（可能是字牌多/对倒），不硬猜。
  const suitDiscards = discardCount.m + discardCount.p + discardCount.s
  if (!focusSuit && turns >= 6 && suitDiscards >= 4) {
    const candidates = SUITS.filter((suit) => discardCount[suit] <= 1 && suitDiscards - discardCount[suit] >= 4)
    if (candidates.length === 1) {
      const keptSuit = candidates[0]
      // 只靠牌河只能算「疑似」：置信度刻意压低，避免把「没摸到某门」误判成染手。
      let confidence = Math.min(0.65, 0.3 + (turns - 6) * 0.04 + (discardCount[keptSuit] === 0 ? 0.06 : 0))
      const aligned = meldCount[keptSuit]
      const misaligned = melds.length - aligned
      if (aligned > 0) confidence = Math.min(0.9, confidence + 0.2)
      else if (misaligned > 0) confidence *= 0.5
      focusSuit = keptSuit
      focusConfidence = confidence
    }
  }

  // 3) 听牌信号（都取得很轻，只作微调）：
  //    - 牌河 ≥8 张且最后一张是字牌、此前字牌只打过 ≤1 张：像整理完手牌后打出的废张；
  //    - 副露后牌河仍在拉长（≥2 副露且 ≥6 张）；
  //    - 门清长牌河（≥10 张）可能默听/憋大牌。
  let tenpaiTell = 0
  if (turns >= 8) {
    const last = discards[turns - 1]
    if (!suitOf(last) && honorDiscards <= 1) tenpaiTell += 0.03
  }
  if (melds.length >= 2 && turns >= 6) tenpaiTell += 0.02
  else if (melds.length === 0 && turns >= 10) tenpaiTell += 0.015
  tenpaiTell = Math.min(0.06, tenpaiTell)

  // 4) 花色保留度：基于「数牌弃牌」的占比，字牌弃得多不代表不要哪一门。
  const suitHold: Record<SuitKey, number> = { m: 0.5, p: 0.5, s: 0.5 }
  if (suitDiscards >= 3) {
    for (const suit of SUITS) {
      const share = discardCount[suit] / suitDiscards
      suitHold[suit] = clamp01((0.45 - share) / 0.45)
    }
  }

  return { focusSuit, focusConfidence, tenpaiTell, suitHold, turns }
}
