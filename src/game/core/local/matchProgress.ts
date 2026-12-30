import type { RoundResult } from '../contracts/gamePort'
import type { EndGameOptions, GamePlayer, MatchType } from '../contracts/types'
import { MATCH_HANDS } from './localGameConfig'

type MatchProgressResult = Pick<RoundResult, 'draw' | 'winnerIndex' | 'dealerTenpai'>

export function resolveWinTile(winner: GamePlayer, options: EndGameOptions = {}) {
  if (options.fourRed) return 'red' as const
  return options.winTile
    ?? winner.hand[winner.drawnTileIndex]
    ?? winner.hand[winner.hand.length - 1]
}

export function advanceMatchState({ round, dealer, honba, matchType, result, playerCount = 4, infinite = false }: {
  round: number
  dealer: number
  honba: number
  matchType: MatchType
  result: MatchProgressResult
  scores?: number[]
  playerCount?: number
  /** 无限局（单机金额模式）：不再按场次局数封顶，只有破产才会结束。 */
  infinite?: boolean
}) {
  // 庄家只有在自己和牌时连庄；流局（无论庄家是否听牌）一律下庄轮换。
  const dealerKeepsSeat = !result.draw && result.winnerIndex === dealer
  const next = dealerKeepsSeat
    ? { round, dealer, honba: honba + 1 }
    : { round: round + 1, dealer: (dealer + 1) % playerCount, honba: 0 }
  return {
    ...next,
    finished: infinite ? false : next.round > MATCH_HANDS[matchType],
  }
}
