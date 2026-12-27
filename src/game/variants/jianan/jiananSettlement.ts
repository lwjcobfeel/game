import type { RoundJingBreakdown, RoundResult, RoundScoreBreakdown } from '../../core/contracts/gamePort'
import type { TableActionType, TileType } from '../../core/contracts/types'
import { FAN_UNIT, JIANAN_RULESET, computeBoJing } from './jiananRules'
import {
  computeJingHoldings,
  computeJingDeltas,
  describeJingSettlement,
  isTuiJingDeutsch,
  canTuiJingWinOnDiscard,
  jingPaymentPerPayer,
  jokerSelfDrawHitsCap,
  type JingHolding,
} from './tuijingRules'
import type { RuleSet } from '../../core/rules/ruleset'
import { applyWinScore, capWinDeltasToYuan } from './jiananScoring'
import { removeLastDiscard } from '../../core/rules/actions'
import type { JiananEndGameOptions, JiananGameState } from './jiananState'
import { createSettlementTimeline, type SettlementWinContext } from '../../shared/settlement/settlementTimeline'
import { tableVoiceSound } from '../../core/presentation/voicePacks'

interface JiananSettlementOptions {
  state: JiananGameState
  clearTimers(): void
  later(callback: () => void, delay: number): number
  playSound(name: string, volume?: number): unknown
  playSoundAndWait?: (name: string, volume?: number) => Promise<void>
  showTableAction(
    type: TableActionType,
    actorIndex: number,
    sourceIndex: number | null,
    tile: TileType,
    meldIndex: number,
  ): void
  structuralMeldCount(playerIndex: number): number
  getRoundLabel(): string
  ruleset?: RuleSet
  /** 金额模式：把一手牌的原始分变动（胡分/精分）换算成整数元（四家零和）；不传保持原始分。 */
  convertDeltas?: (deltas: number[]) => number[]
  /** 金额模式：本局胡牌收付封顶（元，另外三家每家最多出这么多）；只封胡牌，精分照常另算。返回 null 不封顶。 */
  getWinCap?: () => number | null | undefined
}

/** 结算面板展示用的单家精牌明细（精分是「分」，与金额的换算在 settleJingScore 里做）。 */
function toJingBreakdown(holding?: JingHolding): RoundJingBreakdown {
  if (!holding) {
    return {
      mainCount: 0, viceCount: 0, jingScore: 0, perPayer: 0,
      chongGuan: false, soleHolder: false, gangJingPerPayer: 0, gangJingLabels: [],
    }
  }
  return {
    mainCount: holding.mainCount,
    viceCount: holding.viceCount,
    jingScore: holding.jingScore,
    perPayer: jingPaymentPerPayer(holding),
    chongGuan: holding.chongGuan,
    soleHolder: holding.soleHolder,
    gangJingPerPayer: holding.gangJingPerPayer,
    gangJingLabels: [...holding.gangJingLabels],
  }
}

export function createJiananSettlement(options: JiananSettlementOptions) {
  const { state } = options
  const ruleset = options.ruleset ?? JIANAN_RULESET

  /**
   * 吉安推精：精分每局必算（与胡不胡无关）。胡牌与荒庄都执行。
   * 局末计入精分 = 各家手牌 + 副露 + 牌河里仍留着的弃牌（打出去且没被吃碰杠拿走的精计精分）；
   * 被吃/碰/杠/胡拿走的牌已从牌河移除，不再属于打出者。杠精只按实际握在手里的牌（手牌+副露）判定。
   * 1 精分 = 1 个底分 = FAN_UNIT（100）原始分：正精 2 分即每家付 2 个底分。
   * 四家按 computeJingDeltas 净额互付，换算后直接写入分数（timeline 据此生成 scoreChanges）。
   */
  function settleJingScore(winnerIndex: number | null, winHand?: TileType[]): { holdings: JingHolding[]; deltas: number[] } {
    if (ruleset.id !== 'jianan-legacy') return { holdings: [], deltas: [] }
    const heldHands = state.players.map((player, index) => {
      const meldTiles = player.melds.flatMap((meld) => meld.tiles)
      const own = index === winnerIndex && winHand ? winHand : player.hand
      return [...own, ...meldTiles]
    })
    const hands = state.players.map((player, index) => [
      ...heldHands[index],
      ...player.discards,
    ])
    const holdings = computeJingHoldings(hands, state.jokerTiles.value, heldHands)
    // computeJingDeltas 的单位是精分：×FAN_UNIT 折成原始分（同胡分/杠分单位），再按底注换算成元。
    const rawDeltas = computeJingDeltas(holdings).map((delta) => delta * FAN_UNIT)
    const deltas = options.convertDeltas ? options.convertDeltas(rawDeltas) : rawDeltas
    deltas.forEach((delta, index) => { state.players[index].score += delta })
    return { holdings, deltas }
  }

  function takeRobbedKongTile(playerIndex: number | undefined, tile: TileType, winnerIndex: number) {
    const player = playerIndex == null ? undefined : state.players[playerIndex]
    const meldIndex = player?.melds.findIndex((meld) => (
      meld.type === 'gang' && meld.added && meld.pending && meld.tile === tile
    )) ?? -1
    if (!player || meldIndex < 0) return -1
    const { added: _added, pending: _pending, ...meld } = player.melds[meldIndex]
    player.melds[meldIndex] = { ...meld, type: 'peng', tiles: meld.tiles.slice(0, 3) }
    state.players[winnerIndex]?.hand.push(tile)
    return meldIndex
  }

  const timeline = createSettlementTimeline<JiananEndGameOptions>({
    ...options,
    playSound: (name, volume) => (volume === undefined
      ? options.playSound(name)
      : options.playSound(name, volume)),
    takeRobbedKongTile,
    settleWinningDiscard: (from, tile, winnerIndex) => {
      if (!Number.isInteger(from)) return
      const source = state.players[from]
      if (!source || source.discards[source.discards.length - 1] !== tile) return
      removeLastDiscard(source.discards, tile)
      state.lastDiscard.value = null
    },
    getSourceIndex: ({ endOptions, winner, winTile }) => (
      endOptions.robbedKong
        ? -1
        : (winner.drawnTileIndex >= 0 ? winner.drawnTileIndex : winner.hand.lastIndexOf(winTile))
    ),
    getTableAction: ({ endOptions }: SettlementWinContext<JiananEndGameOptions>) => ({
      type: endOptions.robbedKong
        ? 'robbed-kong-win'
        : (endOptions.selfDraw ? 'self-draw' : 'discard-win'),
      sourceIndex: endOptions.robbedKong
        ? (endOptions.robbedKongPlayerIndex ?? null)
        : (endOptions.sourceFrom ?? null),
    }),
    getWinSound: ({ endOptions, winnerIndex }) => tableVoiceSound(
      endOptions.selfDraw ? 'zimo.mp3' : 'hu.mp3',
      winnerIndex,
      state.players.map((item) => item.name),
    ),
    finalizeWin: ({ winnerIndex, winner, endOptions }: SettlementWinContext<JiananEndGameOptions>): RoundResult => {
      const winHand = endOptions.winHand ?? winner.hand
      const structural = options.structuralMeldCount(winnerIndex)
      const flags = {
        dealer: winnerIndex === state.dealer.value,
        discarderIsDealer: !endOptions.selfDraw
          && !endOptions.robbedKong
          && endOptions.sourceFrom === state.dealer.value,
        selfDraw: Boolean(endOptions.selfDraw),
        robbedKong: Boolean(endOptions.robbedKong),
        kongBloom: Boolean(endOptions.kongBloom),
        tianhu: Boolean(endOptions.tianhu),
        dihu: Boolean(endOptions.dihu),
      }
      const ordinaryJokers = !endOptions.selfDraw && endOptions.winTile
        && (state.jokerTiles.value.includes(endOptions.winTile) || state.wildcardTiles.value.includes(endOptions.winTile))
        ? [endOptions.winTile]
        : []
      // 吉安推精：正精2分/副精1分三家各付（每局必算，见 settleJingScore）；
      // 博精：胡牌者牌河里打出的正精每张 ×4、副精每张 ×2（连乘），叠加在胡分上（只加胡分，不决定能否胡）；
      // 德国（无精或精全部还原）胡分 ×2，牌型得分（含自摸/庄家/德国等倍数）算完后固定 +5 底注，最后整体乘博精倍数。
      const exposedTripletMeldCount = winner.melds.filter((meld) => (
        meld.type !== 'chi' && meld.type !== 'flower' && !meld.windKong
      )).length
      const tuiJingDeutsch = isTuiJingDeutsch(winHand, state.jokerTiles.value, structural, exposedTripletMeldCount)
      const boJing = computeBoJing(winner.discards, state.jokerTiles.value)
      const score = ruleset.fan?.scoreFan(
        winHand,
        structural,
        flags,
        {
          jokers: state.jokerTiles.value,
          ordinaryJokers,
          jokerSubstitutes: state.wildcardTiles.value,
          boJing,
          tuijingDeutsch: tuiJingDeutsch,
          // 推精大七对：统计赢家副露里真正的刻子/杠（碰、明杠、暗杠；吃、风杠不算）。
          exposedTripletMeldCount,
        },
      )
        ?? { fan: 1, baseFan: 1, patterns: [{ label: '平胡', multiplier: 1 }], settlement: { H: 100, dealerPays: 200, nonDealerPays: 100, total: 400 } }
      // 抢杠胡按自摸型结算；只有普通点炮才对出铳者的那一笔再翻倍。
      // 天胡/地胡走平收收付表（settlement.flat）：三家各付 200 元（底分×200），
      // 因此即便地胡的 sourceFrom 是庄家，也不会被再翻倍。
      const sourceIndex = !flags.selfDraw && !flags.robbedKong && !flags.kongBloom
        ? (endOptions.sourceFrom ?? null)
        : null
      const scoresBeforeWin = state.players.map((player) => player.score)
      const rawTotalWon = ruleset.score.applyWinSettlement
        ? ruleset.score.applyWinSettlement(state.players, winnerIndex, score.settlement, state.dealer.value, sourceIndex)
        : applyWinScore(state.players, winnerIndex, score.settlement, state.dealer.value, sourceIndex)
      let totalWon = rawTotalWon
      let winCapApplied: number | null = null
      let winCappedPlayerIndexes: number[] = []
      if (options.convertDeltas) {
        // 金额模式：按底注把这一笔胡分换算成整数元（四家零和），引擎分数直接就是余额（元）。
        const rawDeltas = state.players.map((player, index) => player.score - scoresBeforeWin[index])
        let moneyDeltas = options.convertDeltas(rawDeltas)
        // 胡牌封顶：另外三家每家胡牌最多出上限（超过部分不收），赢家实收 = 三家封顶后的支付之和，四家仍零和；精分在下面照常另算。
        const cap = options.getWinCap?.()
        if (typeof cap === 'number' && Number.isFinite(cap) && cap > 0) {
          const capped = capWinDeltasToYuan(moneyDeltas, winnerIndex, cap)
          if (capped[winnerIndex] !== moneyDeltas[winnerIndex]) {
            // 胡牌项原本应付超过封顶（被打爆）的输家：结算面板标「爆」。
            const perPayerCap = Math.floor(cap)
            winCappedPlayerIndexes = moneyDeltas
              .map((delta, index) => (index !== winnerIndex && delta < -perPayerCap ? index : -1))
              .filter((index) => index >= 0)
            moneyDeltas = capped
            winCapApplied = cap
          }
        }
        state.players.forEach((player, index) => { player.score = scoresBeforeWin[index] + moneyDeltas[index] })
        totalWon = moneyDeltas[winnerIndex]
      }
      // 精分每局必算：胡牌结算后再算四家精分净额，写入分数与明细。
      const scoresAfterWin = state.players.map((player) => player.score)
      const { holdings: jingHoldings, deltas: jingDeltas } = settleJingScore(winnerIndex, winHand)
      const scoreBreakdown: RoundScoreBreakdown[] = state.players.map((_, index) => ({
        playerIndex: index,
        cardDelta: scoresAfterWin[index] - scoresBeforeWin[index],
        jingDelta: jingDeltas[index],
        jing: toJingBreakdown(jingHoldings[index]),
      }))
      const winnerJing = jingHoldings[winnerIndex]
      const jingDetails = winnerJing
        ? describeJingSettlement(winnerJing).map(({ label, points }) => (
          points === undefined ? label : `${label}（${points}）`
        ))
        : []
      const winType = endOptions.tianhu ? 'tianhu'
        : endOptions.dihu ? 'dihu'
        : endOptions.robbedKong ? 'robbed-kong'
        : flags.selfDraw ? 'self-draw'
        : 'discard'
      return {
        winnerIndex,
        winner: winner.name,
        multiplier: score.fan,
        totalMultiplier: score.fan,
        points: score.settlement.H,
        details: [
          ...score.patterns,
          ...(winCapApplied !== null ? [{ label: `胡牌封顶（每家最多出 ${winCapApplied} 元）` }] : []),
          ...jingDetails.map((label) => ({ label })),
        ],
        scoreBreakdown,
        ...(winCappedPlayerIndexes.length ? { winCappedPlayerIndexes } : {}),
        totalWon,
        winType,
        ...endOptions,
      }
    },
    endDraw: (): RoundResult => {
      const tenpai = state.players
        .map((player, playerIndex) => ({
          playerIndex,
        waits: ruleset.win.waitingTiles(player.hand, options.structuralMeldCount(playerIndex), {
          jokers: state.jokerTiles.value,
          jokerSubstitutes: state.wildcardTiles.value,
          exposedTripletMeldCount: state.players[playerIndex]?.melds.filter((meld) => (
            meld.type !== 'chi' && meld.type !== 'flower' && !meld.windKong
          )).length ?? 0,
        }),
        }))
        .filter((item) => item.waits.length > 0)
        .map((item) => item.playerIndex)
      // 荒庄精分照算：四家按局末精牌净额互付。
      const { holdings: jingHoldings, deltas: jingDeltas } = settleJingScore(null)
      const scoreBreakdown: RoundScoreBreakdown[] = state.players.map((_, index) => ({
        playerIndex: index,
        cardDelta: 0,
        jingDelta: jingDeltas[index],
        jing: toJingBreakdown(jingHoldings[index]),
      }))
      const jingDetails = jingHoldings
        .map((holding, index) => ({ holding, index }))
        .filter(({ holding }) => holding.jingCount > 0 || holding.gangJingPerPayer > 0)
        .map(({ holding, index }) => ({
          label: describeJingSettlement(holding)
            .map(({ label, points }) => (points === undefined ? label : `${label}（${points}）`))
            .join('；'),
        }))
      return {
        draw: true,
        winner: '荒庄',
        multiplier: 0,
        points: 0,
        details: jingDetails,
        scoreBreakdown,
        tenpai,
        dealerTenpai: tenpai.includes(state.dealer.value),
      }
    },
  })

  function isLegalWin(winnerIndex: number, endOptions: JiananEndGameOptions) {
    const winner = state.players[winnerIndex]
    if (!winner) return false
    const winningHand = endOptions.robbedKong || !endOptions.selfDraw
      ? (endOptions.winTile ? [...winner.hand, endOptions.winTile] : null)
      : winner.hand
    if (winningHand === null) return false
    const structural = options.structuralMeldCount(winnerIndex)
    const exposedTripletMeldCount = winner.melds.filter((meld) => (
      meld.type !== 'chi' && meld.type !== 'flower' && !meld.windKong
    )).length
    const meldTiles = winner.melds.flatMap((meld) => meld.tiles)
    const baseWin = ruleset.win.isWinningHand(
      winningHand,
      structural,
      {
        jokers: state.jokerTiles.value,
        ordinaryJokers: endOptions.winTile
          && (state.jokerTiles.value.includes(endOptions.winTile) || state.wildcardTiles.value.includes(endOptions.winTile))
          ? [endOptions.winTile]
          : [],
        jokerSubstitutes: state.wildcardTiles.value,
        exposedTripletMeldCount,
      },
    )
    if (!baseWin) return false
    // 点炮 / 抢杠 / 地胡：任何情况都必须满足「手牌无精（无精德国）+ 自己已博精」，缺一只能自摸。
    // 在结算入口再兜一次底，避免绕过回合层（或旧入口）的无博精点炮蒙混过关。
    const discardLike = Boolean(endOptions.robbedKong) || Boolean(endOptions.dihu) || !endOptions.selfDraw
    if (discardLike) {
      if (!endOptions.winTile) return false
      return canTuiJingWinOnDiscard(
        true,
        winner.hand,
        endOptions.winTile,
        structural,
        state.jokerTiles.value,
        state.wildcardTiles.value,
        meldTiles,
        winner.discards,
      )
    }
    // 吉安推精胡牌资格：自摸、天胡、杠上开花默认只有德国
    //（手牌无精，或手里的精全部还原按原牌面使用）可以胡。
    if (isTuiJingDeutsch(winningHand, state.jokerTiles.value, structural, exposedTripletMeldCount)) return true
    // 带精自摸放行：仅自摸/杠上开花（含杠开），按带精牌自摸结算至少有一家输家原本应付
    // 超过封顶（300 元）时允许胡；点炮、抢杠、天胡/地胡仍要求德国。
    if (!endOptions.selfDraw || endOptions.tianhu) return false
    const cap = options.getWinCap?.()
    if (typeof cap !== 'number' || !Number.isFinite(cap) || cap <= 0) return false
    return jokerSelfDrawHitsCap({
      winHand: winningHand,
      exposedMeldCount: structural,
      exposedTripletMeldCount,
      jokers: state.jokerTiles.value,
      jokerSubstitutes: state.wildcardTiles.value,
      discards: winner.discards,
      isDealer: winnerIndex === state.dealer.value,
      kongBloom: Boolean(endOptions.kongBloom),
      ruleset,
      cap,
      convertDeltas: options.convertDeltas,
    })
  }

  return {
    ...timeline,
    endGame(winnerIndex: number, endOptions: JiananEndGameOptions = {}) {
      if (!isLegalWin(winnerIndex, endOptions)) return
      return timeline.endGame(winnerIndex, endOptions)
    },
  }
}
