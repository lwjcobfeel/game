import { computed } from 'vue'
import { TILE_TYPES } from '../../core/rules/tiles'
import { MATCH_NAMES } from '../../core/local/localGameConfig'
import { createCommonGameSelectors, createRulePlayerSelectors, structuralMeldCount } from '../../shared/selectors/gameSelectors'
import { matchingCount, JIANAN_RULESET } from './jiananRules'
import { canTuiJingSelfDrawWin, jokerSelfDrawHitsCap } from './tuijingRules'
import type { TileType } from '../../core/contracts/types'
import type { RuleSet } from '../../core/rules/ruleset'
import type { JiananGameState } from './jiananState'

export { structuralMeldCount }

export function createJiananSelectors(
  state: JiananGameState,
  ruleset: RuleSet = JIANAN_RULESET,
  options: { infiniteRounds?: boolean; isUserKongDraw?: () => boolean } = {},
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
  // 带精自摸放行：花手牌按自摸结算至少一家输家被封顶 300 元时，才算可胡/听口。
  const selfDrawAllowed = (hand: TileType[], meldCount: number, kongBloom: boolean) => {
    if (ruleset.id !== 'jianan-legacy') return true
    if (canTuiJingSelfDrawWin(hand, meldCount, state.jokerTiles.value, [], userExposedTripletMeldCount())) return true
    const user = common.user.value
    if (!user) return false
    return jokerSelfDrawHitsCap({
      winHand: hand,
      exposedMeldCount: meldCount,
      exposedTripletMeldCount: userExposedTripletMeldCount(),
      jokers: state.jokerTiles.value,
      jokerSubstitutes: state.wildcardTiles.value,
      discards: user.discards,
      isDealer: state.dealer.value === 0,
      kongBloom,
    })
  }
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
      // 吉安推精：手牌有精当万能牌用（非精还原）默认不显示「胡」；只有无精/精全部还原（德国），
      // 或带精自摸按结算至少一家被封顶 300 元时显示「胡」。
      return selfDrawAllowed(hand, meldCount, options.isUserKongDraw?.() ?? false)
    },
    concealedKongs: (hand) => ruleset.win.concealedKongs(hand, { jokers: state.jokerTiles.value }),
    waitingTiles: (hand, meldCount) => {
      const waits = ruleset.win.waitingTiles(hand, meldCount, {
        jokers: state.jokerTiles.value,
        jokerSubstitutes: state.wildcardTiles.value,
        exposedTripletMeldCount: userExposedTripletMeldCount(),
      })
      // 吉安推精：听口只保留能合法胡的牌（德国，或带精自摸按结算至少一家被 300 封顶才放行）。
      return ruleset.id !== 'jianan-legacy'
        ? waits
        : waits.filter((tile) => selfDrawAllowed([...hand, tile], meldCount, false))
    },
    matchingCount,
  })
  return { ...common, roundLabel, matchName, ...playerSelectors }
}
