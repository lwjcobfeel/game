import { computed } from 'vue'
import { TILE_TYPES } from '../../core/rules/tiles'
import { MATCH_NAMES } from '../../core/local/localGameConfig'
import { createCommonGameSelectors, createRulePlayerSelectors, structuralMeldCount } from '../../shared/selectors/gameSelectors'
import { matchingCount, JIANAN_RULESET } from './jiananRules'
import { canTuiJingSelfDrawWin } from './tuijingRules'
import type { RuleSet } from '../../core/rules/ruleset'
import type { JiananGameState } from './jiananState'

export { structuralMeldCount }

export function createJiananSelectors(
  state: JiananGameState,
  ruleset: RuleSet = JIANAN_RULESET,
  options: { infiniteRounds?: boolean } = {},
) {
  const common = createCommonGameSelectors(state, MATCH_NAMES)
  // 无限局（单机金额模式）：没有东风场/半庄场，局号一直累计显示「第 N 局」。
  const roundLabel = options.infiniteRounds
    ? computed(() => `第${state.round.value}局`)
    : common.roundLabel
  const matchName = options.infiniteRounds
    ? computed(() => '无限局')
    : common.matchName
  // 推精大七对：带副露时副露须全为刻子/杠，需要把用户副露里的刻子数传进判定。
  const userExposedTripletMeldCount = () => (common.user.value?.melds ?? []).filter((meld) => (
    meld.type !== 'chi' && meld.type !== 'flower' && !meld.windKong
  )).length
  const playerSelectors = createRulePlayerSelectors({
    players: state.players,
    user: common.user,
    phase: state.phase,
    isUserTurn: common.isUserTurn,
    userDrewThisTurn: state.userDrewThisTurn,
    selectedIndex: state.selectedIndex,
    // 听口候选 = 全部 34 种（含精面：补入精面即增加癞子数，也是听口，与
    // jiananRules.waitingTiles 的候选池一致）。听全部时 any=true，提示显示「听任意」（与广麻一致）。
    availableWaitTiles: () => [...TILE_TYPES],
    isWinningHand: (hand, meldCount) => {
      const win = ruleset.win.isWinningHand(hand, meldCount, {
        jokers: state.jokerTiles.value,
        jokerSubstitutes: state.wildcardTiles.value,
        exposedTripletMeldCount: userExposedTripletMeldCount(),
      })
      if (!win) return false
      // 吉安推精：手牌有精当万能牌用（非精还原）不能胡；只有无精或精全部还原（德国）显示「胡」。
      return ruleset.id !== 'jianan-legacy'
        || canTuiJingSelfDrawWin(hand, meldCount, state.jokerTiles.value)
    },
    concealedKongs: (hand) => ruleset.win.concealedKongs(hand, { jokers: state.jokerTiles.value }),
    waitingTiles: (hand, meldCount) => {
      const waits = ruleset.win.waitingTiles(hand, meldCount, {
        jokers: state.jokerTiles.value,
        jokerSubstitutes: state.wildcardTiles.value,
        exposedTripletMeldCount: userExposedTripletMeldCount(),
      })
      // 吉安推精：听口只保留能合法胡的牌（手牌有精时须精全部还原）；靠精当万能牌才胡的张不算听口。
      return ruleset.id !== 'jianan-legacy'
        ? waits
        : waits.filter((tile) => canTuiJingSelfDrawWin([...hand, tile], meldCount, state.jokerTiles.value))
    },
    matchingCount,
  })
  return { ...common, roundLabel, matchName, ...playerSelectors }
}
