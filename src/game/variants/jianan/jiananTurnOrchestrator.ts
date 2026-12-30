// 「吉安麻将」回合/响应编排。弃牌响应优先级：胡 > 杠 > 碰 > 吃（仅下家），单响拦胡。
import { removeLastDiscard } from '../../core/rules/actions'
import { performDiscardGang, performPeng, type ActionContext } from '../../core/rules/actions'
import { sortTilesWithJokers } from '../../core/rules/tiles'
import { tableVoiceSound } from '../../core/presentation/voicePacks'
import { PACE_MS } from '../../core/local/localGameConfig'
import type { GamePlayer, TileType } from '../../core/contracts/types'
import type { JiananController, JiananHuAction, JiananTurnContext } from './jiananControllers'
import {
  canChi,
  canPeng,
  canWinOnDiscard,
  computeBoJing,
  matchingCount,
  tuijingPatternOptions,
  type ChiMeld,
  JIANAN_RULESET,
} from './jiananRules'
import {
  canHuAfterTuiJingPass,
  canTuiJingSelfDrawWin,
  canTuiJingWinOnDiscard,
  createTuiJingPassState,
  isTuiJingDeutsch,
  jokerSelfDrawHitsCap,
  noteTuiJingPassedHu,
  noteTuiJingPassedPeng,
  resetTuiJingPassState,
  type TuiJingPassState,
} from './tuijingRules'
import type { JiananEndGameOptions, JiananGameState } from './jiananState'
import type { JiananTurnAction } from './jiananControllers'
import { createTurnRunner, type TurnOptions } from '../../shared/runtime/turnRunner'
import type { RuleSet } from '../../core/rules/ruleset'
import type { FollowDealerTracker } from '../../shared/runtime/followDealer'
import type { JiananResumePoint } from './jiananHandSnapshot'

interface ClaimCandidate {
  playerIndex: number
  canPeng: boolean
  canGang: boolean
  chiOptions: ChiMeld[]
}

interface JiananTurnOrchestratorOptions {
  state: JiananGameState
  controllers: JiananController[]
  tableContext: ActionContext
  structuralMeldCount(playerIndex: number): number
  drawFor(playerIndex: number, fromTail?: boolean): Promise<boolean>
  performConcealedKong(playerIndex: number, tile: TileType, options?: { noContinue?: boolean }): Promise<void>
  declareAddedKong(playerIndex: number, meldIndex: number, tile: TileType): void
  settleAddedKong(playerIndex: number): unknown
  discardTile(playerIndex: number, handIndex: number): unknown
  endDraw(): unknown
  endGame(winnerIndex: number, options?: JiananEndGameOptions): unknown
  announce(text: string, tone?: string): void
  later(callback: () => void, delay: number): number
  ruleset?: RuleSet
  /** 跟庄跟踪器：吃/碰/杠/胡等打断第一圈的动作发生时使其失效。 */
  followDealer?: FollowDealerTracker
  /** 账号断点续玩：到达稳定可恢复点（轮到某家决策 / 刚打出弃牌待响应）时回调。 */
  onProgress?: (resume: JiananResumePoint, passStates: TuiJingPassState[], passStateRound: number) => void
  /** 金额模式：胡牌封顶（元）；用于判断带精自摸是否因最少一家被封顶而放行。 */
  getWinCap?: () => number | null | undefined
  /** 金额模式：原始分 → 元换算（与结算同一套，带精自摸封顶判定复用）。 */
  convertDeltas?: (deltas: number[]) => number[]
}

export function createJiananTurnOrchestrator(options: JiananTurnOrchestratorOptions) {
  const { state } = options
  const ruleset = options.ruleset ?? JIANAN_RULESET
  const isTuiJing = ruleset.id === 'jianan-legacy'
  // 推精「过手」（失碰 / 漏胡）：按家各存一份，自己的下一次回合开始即清零。
  // 编排器跨局复用 → 用 state.round 跟踪局次，换局时全部清零避免上局限制带入新局。
  const passStates: TuiJingPassState[] = []
  let passStateRound = state.round.value
  function passStateFor(playerIndex: number): TuiJingPassState {
    if (!passStates[playerIndex]) passStates[playerIndex] = createTuiJingPassState()
    return passStates[playerIndex]
  }
  function syncPassStateRound() {
    if (state.round.value === passStateRound) return
    passStateRound = state.round.value
    passStates.forEach((passState) => resetTuiJingPassState(passState))
  }
  function snapshotPassStates(): TuiJingPassState[] {
    return [0, 1, 2, 3].map((seat) => {
      const passState = passStates[seat]
      return passState
        ? { pengLocked: passState.pengLocked, huFloor: passState.huFloor }
        : createTuiJingPassState()
    })
  }
  function restorePassStates(saved: TuiJingPassState[], round: number) {
    for (let seat = 0; seat < 4; seat += 1) {
      const item = saved[seat]
      passStates[seat] = item
        ? { pengLocked: Boolean(item.pengLocked), huFloor: typeof item.huFloor === 'number' ? item.huFloor : null }
        : createTuiJingPassState()
    }
    passStateRound = Number.isInteger(round) && round >= 1 ? round : state.round.value
  }
  function emitProgress(resume: JiananResumePoint) {
    if (!options.onProgress) return
    try {
      options.onProgress(resume, snapshotPassStates(), passStateRound)
    } catch {
      // 断点保存失败不得影响正常对局
    }
  }
  let runner!: ReturnType<typeof createTurnRunner<JiananGameState, JiananController, JiananTurnAction>>

  function hasSettled() {
    return state.phase.value === 'settled'
  }

  function interruptFollow() {
    options.followDealer?.interrupt()
  }

  function seatDistance(from: number, to: number) {
    return (to - from + state.players.length) % state.players.length
  }

  function exposedTripletMeldCount(playerIndex: number) {
    return state.players[playerIndex]?.melds.filter((meld) => (
      meld.type !== 'chi' && meld.type !== 'flower' && !meld.windKong
    )).length ?? 0
  }

  /** 带精自摸（非德国）是否因至少一家输家触发封顶而允许胡。 */
  function jokerSelfDrawCapFor(playerIndex: number, player: GamePlayer, kongBloom: boolean): boolean {
    if (!isTuiJing) return false
    const cap = options.getWinCap?.()
    if (typeof cap !== 'number' || !Number.isFinite(cap) || cap <= 0) return false
    return jokerSelfDrawHitsCap({
      winHand: player.hand,
      exposedMeldCount: options.structuralMeldCount(playerIndex),
      exposedTripletMeldCount: exposedTripletMeldCount(playerIndex),
      jokers: state.jokerTiles.value,
      jokerSubstitutes: state.wildcardTiles.value,
      discards: player.discards,
      isDealer: playerIndex === state.dealer.value,
      kongBloom,
      ruleset,
      cap,
      convertDeltas: options.convertDeltas,
    })
  }

  /** 能碰且没有被「失碰」过手锁住。 */
  function effectiveCanPeng(playerIndex: number, tile: TileType): boolean {
    const player = state.players[playerIndex]
    if (!player || !canPeng(player.hand, tile, state.jokerTiles.value)) return false
    return !(isTuiJing && passStateFor(playerIndex).pengLocked)
  }

  /**
   * 按实际结算口径估算某家胡这张牌/抢杠的胡分（仅用于推精漏胡「胡大不胡小」比较）。
   * 与 jiananSettlement.finalizeWin 的番数口径保持一致：牌型（含大七对）、博精、德国（点炮/抢杠必德国）。
   */
  function computeTuiJingHuFan(
    playerIndex: number,
    tile: TileType,
    opts: { robbedKong?: boolean; dihu?: boolean; winHand?: TileType[] } = {},
  ): number {
    const player = state.players[playerIndex]
    if (!player) return 0
    const structural = options.structuralMeldCount(playerIndex)
    const winHand = opts.winHand ?? [...player.hand, tile]
    const flags = {
      dealer: playerIndex === state.dealer.value,
      selfDraw: false,
      robbedKong: Boolean(opts.robbedKong),
      kongBloom: false,
      tianhu: false,
      dihu: Boolean(opts.dihu),
    }
    const ordinaryJokers = state.jokerTiles.value.includes(tile) || state.wildcardTiles.value.includes(tile)
      ? [tile]
      : []
    const score = ruleset.fan?.scoreFan(winHand, structural, flags, {
      jokers: state.jokerTiles.value,
      ordinaryJokers,
      jokerSubstitutes: state.wildcardTiles.value,
      boJing: computeBoJing(player.discards, state.jokerTiles.value),
      tuijingDeutsch: isTuiJingDeutsch(winHand, state.jokerTiles.value, structural, exposedTripletMeldCount(playerIndex)),
      exposedTripletMeldCount: exposedTripletMeldCount(playerIndex),
    })
    return score?.fan ?? 0
  }

  function canWinDiscard(playerIndex: number, tile: TileType, opts: { dihu?: boolean } = {}) {
    const player = state.players[playerIndex]
    if (!player) return false
    // 听任意只能自摸：全听口（单吊精）不提供点炮胡（地胡依附点炮一并失效）。
    const baseAllowed = canWinOnDiscard(
      player.hand,
      tile,
      options.structuralMeldCount(playerIndex),
      state.jokerTiles.value,
      (state.jokerTiles.value.includes(tile) || state.wildcardTiles.value.includes(tile)) ? [tile] : [],
      state.wildcardTiles.value,
      tuijingPatternOptions(exposedTripletMeldCount(playerIndex)),
    )
    // 吉安推精：点炮要求手牌无精（无精德国）且自己已经博精；有精（含精还原）或没博精都只能自摸。
    if (isTuiJing && baseAllowed) {
      if (!canTuiJingWinOnDiscard(
        baseAllowed,
        player.hand,
        tile,
        options.structuralMeldCount(playerIndex),
        state.jokerTiles.value,
        state.wildcardTiles.value,
        player.melds.flatMap((meld) => meld.tiles),
        player.discards,
      )) return false
      // 过手漏胡：本次胡分没有严格高于之前放弃的胡分 → 过手前不能再胡。
      const passState = passStateFor(playerIndex)
      if (passState.huFloor === null) return true
      return canHuAfterTuiJingPass(passState, computeTuiJingHuFan(playerIndex, tile, { dihu: opts.dihu }))
    }
    return baseAllowed
  }

  function canRobKong(playerIndex: number, tile: TileType) {
    const player = state.players[playerIndex]
    if (!player) return false
    const base = ruleset.win.canRobKong(
      player.hand,
      tile,
      options.structuralMeldCount(playerIndex),
      {
        jokers: state.jokerTiles.value,
        jokerSubstitutes: state.wildcardTiles.value,
        exposedTripletMeldCount: exposedTripletMeldCount(playerIndex),
      },
    )
    // 吉安推精：抢杠视同他家出张，同样要求手牌无精且自己已经博精；否则只能自摸。
    if (isTuiJing && base) {
      if (!canTuiJingWinOnDiscard(
        base,
        player.hand,
        tile,
        options.structuralMeldCount(playerIndex),
        state.jokerTiles.value,
        state.wildcardTiles.value,
        player.melds.flatMap((meld) => meld.tiles),
        player.discards,
      )) return false
      const passState = passStateFor(playerIndex)
      if (passState.huFloor === null) return true
      return canHuAfterTuiJingPass(passState, computeTuiJingHuFan(playerIndex, tile, { robbedKong: true }))
    }
    return base
  }

  function beginTurn(playerIndex: number, turnOptions: TurnOptions = {}) {
    syncPassStateRound()
    // 过手：轮到自己的下一个回合（摸牌或吃碰杠后接手），失碰/漏胡限制清零。
    if (isTuiJing) resetTuiJingPassState(passStateFor(playerIndex))
    return runner.beginTurn(playerIndex, turnOptions)
  }

  // ── 弃牌响应：胡 > 杠 > 碰 > 吃（仅下家），单响 ─────────────────────────

  function findHu(from: number, tile: TileType, isFirstDiscard = false): number[] {
    const dihu = isFirstDiscard && from === state.dealer.value
    return state.players
      .map((player, playerIndex) => ({
        playerIndex,
        distance: seatDistance(from, playerIndex),
        canHu: playerIndex !== from && canWinDiscard(playerIndex, tile, { dihu }),
      }))
      .filter(({ canHu }) => canHu)
      .sort((a, b) => a.distance - b.distance)
      .map(({ playerIndex }) => playerIndex)
  }

  function routeDiscard(from: number, tile: TileType) {
    syncPassStateRound()
    emitProgress({ kind: 'claims', from, tile })
    const isFirstDiscard = state.roundFirstDiscard.value
    state.roundFirstDiscard.value = false
    const huPlayers = findHu(from, tile, isFirstDiscard)
    if (huPlayers.length) {
      void offerHu(huPlayers, from, tile, isFirstDiscard, new Map())
      return
    }
    continueClaims(from, tile)
  }

  async function offerHu(
    list: number[],
    from: number,
    tile: TileType,
    isFirstDiscard: boolean,
    decisions: Map<number, JiananHuAction>,
  ) {
    const [playerIndex, ...remaining] = list
    if (playerIndex === undefined) {
      continueClaims(from, tile, decisions)
      return
    }
    const player = state.players[playerIndex]
    const count = matchingCount(player.hand, tile)
    const chiOptions = playerIndex === (from + 1) % state.players.length
      ? canChi(player.hand, tile, state.jokerTiles.value)
      : []
    const dihu = isFirstDiscard && from === state.dealer.value
    const ctx = {
      hand: player.hand,
      exposedMelds: options.structuralMeldCount(playerIndex),
      exposedTripletMeldCount: exposedTripletMeldCount(playerIndex),
      tile,
      from,
      dihu,
      jokers: state.jokerTiles.value,
      canPeng: effectiveCanPeng(playerIndex, tile),
      canGang: count >= 3,
      chiOptions,
      visibleTiles: visibleTilesFor(playerIndex),
      jokerSubstitutes: state.wildcardTiles.value,
      melds: player.melds,
      selfDiscards: [...player.discards],
      ruleset,
    }
    const allowed = canWinDiscard(playerIndex, tile, { dihu })
    const action = await options.controllers[playerIndex].requestDiscardHu(ctx)
    if (hasSettled()) return
    if (action.kind !== 'win' || !allowed) {
      // 漏胡：能胡却放过 → 过手前只能胡胡分严格更高的牌（胡前不胡后、胡大不胡小）。
      if (isTuiJing && action.kind === 'pass' && allowed) {
        noteTuiJingPassedHu(passStateFor(playerIndex), computeTuiJingHuFan(playerIndex, tile, { dihu }))
      }
      decisions.set(playerIndex, action)
      if (action.kind === 'win') decisions.set(playerIndex, { kind: 'pass' })
      void offerHu(remaining, from, tile, isFirstDiscard, decisions)
      return
    }
    interruptFollow()
    options.announce(`${player.name} 胡!`, 'red')
    options.endGame(playerIndex, { winTile: tile, dihu, winHand: [...player.hand, tile], sourceFrom: from })
  }

  /** 精牌弃出后按普通牌面参与杠 → 碰 → 吃（下家）响应。 */
  function continueClaims(from: number, tile: TileType, decisions = new Map<number, JiananHuAction>()) {
    const claimants = findClaims(from, tile)
    if (claimants.length) {
      void offerNextClaim(claimants, tile, from, decisions)
      return
    }
    options.later(() => { void beginTurn((from + 1) % state.players.length) }, PACE_MS.afterDiscardToNextTurn)
  }

  function findClaims(from: number, tile: TileType): ClaimCandidate[] {
    return state.players
      .map((player, playerIndex) => {
        const count = matchingCount(player.hand, tile)
        return {
          playerIndex,
          canPeng: effectiveCanPeng(playerIndex, tile),
          canGang: count >= 3,
          chiOptions: playerIndex === (from + 1) % state.players.length
            ? canChi(player.hand, tile, state.jokerTiles.value)
            : [],
          distance: seatDistance(from, playerIndex),
        }
      })
      .filter(({ playerIndex, canPeng: pung, canGang, chiOptions }) => (
        playerIndex !== from && (pung || canGang || chiOptions.length > 0)
      ))
      // 全局优先级：杠(1) > 碰(2) > 吃(3)，同级再按座位距离（对齐后端 find_claims）。
      .sort((a, b) => {
        const pa = a.canGang ? 1 : a.canPeng ? 2 : 3
        const pb = b.canGang ? 1 : b.canPeng ? 2 : 3
        return pa !== pb ? pa - pb : a.distance - b.distance
      })
  }

  function visibleTilesFor(playerIndex: number) {
    return state.players.flatMap((player, index) => index === playerIndex
      ? [...player.hand, ...player.melds.flatMap((meld) => meld.tiles), ...player.discards]
      : [...player.discards, ...player.melds.flatMap((meld) => meld.tiles)])
  }

  /** 其余三家的公开信息（牌河 + 副露）：AI 只读这些公共牌估算威胁与放炮危险。 */
  function opponentsFor(playerIndex: number) {
    return state.players
      .map((player, index) => ({
        index,
        discards: [...player.discards],
        melds: player.melds.map((meld) => ({ ...meld, tiles: [...meld.tiles] })),
      }))
      .filter(({ index }) => index !== playerIndex)
      .map(({ discards, melds }) => ({ discards, melds }))
  }

  function publicTilesFor(_playerIndex: number) {
    return state.players.flatMap((player) => [
      ...player.discards,
      ...player.melds.flatMap((meld) => meld.tiles),
    ])
  }

  function upperLastDiscardFor(playerIndex: number) {
    const upperIndex = (playerIndex - 1 + state.players.length) % state.players.length
    return state.players[upperIndex]?.discards.at(-1)
  }

  function earlyRoundFor(playerIndex: number) {
    return state.players[playerIndex]?.discards.length < 2
  }

  async function offerNextClaim(
    claimants: ClaimCandidate[],
    tile: TileType,
    from: number,
    decisions = new Map<number, JiananHuAction>(),
  ) {
    const [claimant, ...remainingClaims] = claimants
    if (!claimant) {
      options.later(() => { void beginTurn((from + 1) % state.players.length) }, PACE_MS.afterDiscardToNextTurn)
      return
    }
    const player = state.players[claimant.playerIndex]
    const decided = decisions.get(claimant.playerIndex)
    if (decided) {
      if (isTuiJing && claimant.canPeng && decided.kind !== 'peng' && decided.kind !== 'gang') {
        noteTuiJingPassedPeng(passStateFor(claimant.playerIndex))
      }
      if (decided.kind === 'gang' && claimant.canGang) {
        interruptFollow()
        performDiscardGang(options.tableContext, claimant.playerIndex, tile, from)
        options.later(() => { void beginTurn(claimant.playerIndex, { fromTail: true }) }, PACE_MS.afterClaimGang)
        return
      }
      if (decided.kind === 'peng' && claimant.canPeng) {
        interruptFollow()
        performPeng(options.tableContext, claimant.playerIndex, tile, from)
        options.later(() => { void beginTurn(claimant.playerIndex, { skipDraw: true, afterClaim: 'peng' }) }, PACE_MS.skipDrawPengDelay)
        return
      }
      if (decided.kind === 'chi' && claimant.chiOptions.some((option) => option.tiles.join(',') === decided.meld.tiles.join(','))) {
        performChi(claimant.playerIndex, decided.meld, tile, from)
        options.later(() => { void beginTurn(claimant.playerIndex, { skipDraw: true, afterClaim: 'chi' }) }, PACE_MS.afterClaimPeng)
        return
      }
      return offerNextClaim(remainingClaims, tile, from, decisions)
    }
      const ctx = {
        hand: player.hand,
        exposedMelds: options.structuralMeldCount(claimant.playerIndex),
        canPeng: claimant.canPeng,
        canGang: claimant.canGang,
        tile,
        from,
        chiOptions: claimant.chiOptions,
        jokers: state.jokerTiles.value,
        visibleTiles: visibleTilesFor(claimant.playerIndex),
        publicTiles: publicTilesFor(claimant.playerIndex),
        upperLastDiscard: upperLastDiscardFor(claimant.playerIndex),
        earlyRound: earlyRoundFor(claimant.playerIndex),
        wallCount: state.wall.value.length,
        melds: player.melds,
        jokerSubstitutes: state.wildcardTiles.value,
        selfDiscards: [...player.discards],
        opponents: opponentsFor(claimant.playerIndex),
        roundId: state.round.value,
        ruleset,
      }
    const action = await options.controllers[claimant.playerIndex].requestClaim(ctx)
    if (hasSettled()) return

    switch (action.kind) {
      case 'pass':
        // 失碰：能碰却放过 → 过手前不能再碰其他玩家的弃牌。
        if (isTuiJing && claimant.canPeng) noteTuiJingPassedPeng(passStateFor(claimant.playerIndex))
        return offerNextClaim(remainingClaims, tile, from, decisions)
      case 'gang':
        if (!claimant.canGang) return offerNextClaim(remainingClaims, tile, from, decisions)
        interruptFollow()
        performDiscardGang(options.tableContext, claimant.playerIndex, tile, from)
        options.later(
          () => { void beginTurn(claimant.playerIndex, { fromTail: true }) },
          PACE_MS.afterClaimGang,
        )
        return
      case 'peng':
        if (!claimant.canPeng) return offerNextClaim(remainingClaims, tile, from, decisions)
        interruptFollow()
        performPeng(options.tableContext, claimant.playerIndex, tile, from)
        if (action.discardIndex !== undefined) {
          options.later(
            () => { options.discardTile(claimant.playerIndex, action.discardIndex!) },
            PACE_MS.afterClaimPeng,
          )
        } else {
          options.later(
            () => { void beginTurn(claimant.playerIndex, { skipDraw: true, afterClaim: 'peng' }) },
            PACE_MS.skipDrawPengDelay,
          )
        }
        return
      case 'chi':
        if (!claimant.chiOptions.some((option) => option.tiles.join(',') === action.meld.tiles.join(','))) {
          return offerNextClaim(remainingClaims, tile, from, decisions)
        }
        // 能碰却改吃、没碰：同属失碰，过手前不能再碰别家弃牌。
        if (isTuiJing && claimant.canPeng) noteTuiJingPassedPeng(passStateFor(claimant.playerIndex))
        performChi(claimant.playerIndex, action.meld, tile, from)
        options.later(
          () => { void beginTurn(claimant.playerIndex, { skipDraw: true, afterClaim: 'chi' }) },
          PACE_MS.afterClaimPeng,
        )
        return
    }
  }

  function performChi(playerIndex: number, meld: ChiMeld, tile: TileType, from: number) {
    interruptFollow()
    const player = state.players[playerIndex]
    player.drawnTileIndex = -1
    removeLastDiscard(state.players[from].discards, tile)
    meld.tiles.forEach((item) => {
      if (item === tile) return
      const index = player.hand.indexOf(item)
      if (index >= 0) player.hand.splice(index, 1)
    })
    player.hand = sortTilesWithJokers(player.hand, state.jokerTiles.value)
    player.melds.push({ type: 'chi', tile, from, tiles: meld.tiles })
    state.currentPlayer.value = playerIndex
    options.tableContext.showTableAction('chi', playerIndex, from, tile, player.melds.length - 1)
    options.tableContext.playSound(tableVoiceSound('chi.mp3', playerIndex, state.players.map((item) => item.name)))
  }

  // ── 加杠 / 抢杠 ────────────────────────────────────────────────

  function findRobbers(kongPlayerIndex: number, tile: TileType) {
    return state.players
      .map((player, playerIndex) => ({
        playerIndex,
        distance: seatDistance(kongPlayerIndex, playerIndex),
        canRob: playerIndex !== kongPlayerIndex && canRobKong(playerIndex, tile),
      }))
      .filter(({ canRob }) => canRob)
      .sort((a, b) => a.distance - b.distance)
      .map(({ playerIndex }) => playerIndex)
  }

  function requestAddedKong(playerIndex: number, meldIndex: number, tile: TileType) {
    const [robberIndex, ...remainingRobbers] = findRobbers(playerIndex, tile)
    options.declareAddedKong(playerIndex, meldIndex, tile)
    if (robberIndex === undefined) {
      options.later(() => { options.settleAddedKong(playerIndex) }, PACE_MS.beforeRobKong)
      return
    }
    state.pendingKong.value = { playerIndex, meldIndex, tile, remainingRobbers }
    options.later(() => { void offerRobKong(robberIndex) }, PACE_MS.beforeRobKong)
  }

  async function offerRobKong(robberIndex: number) {
    const kong = state.pendingKong.value
    if (!kong || hasSettled()) return
    const robber = state.players[robberIndex]
    const action = await options.controllers[robberIndex].requestRobKong({
      hand: robber.hand,
      exposedMelds: options.structuralMeldCount(robberIndex),
      exposedTripletMeldCount: exposedTripletMeldCount(robberIndex),
      tile: kong.tile,
      from: kong.playerIndex,
      jokers: state.jokerTiles.value,
      jokerSubstitutes: state.wildcardTiles.value,
      melds: robber.melds,
      selfDiscards: [...robber.discards],
      ruleset,
    })
    if (hasSettled() || state.pendingKong.value !== kong) return
    // 抢杠响应来自远端客户端，必须在收到 hu 后再次用房主状态验牌。
    const canRob = canRobKong(robberIndex, kong.tile)
    if (action === 'pass' && isTuiJing && canRob) {
      // 漏胡同样约束抢杠：放过可抢的杠，过手前只能胡胡分严格更高的牌。
      noteTuiJingPassedHu(passStateFor(robberIndex), computeTuiJingHuFan(robberIndex, kong.tile, { robbedKong: true }))
    }
    if (action === 'pass' || !canRob) {
      const [nextRobber, ...remaining] = kong.remainingRobbers
      if (nextRobber === undefined) return options.settleAddedKong(kong.playerIndex)
      state.pendingKong.value = { ...kong, remainingRobbers: remaining }
      options.later(() => { void offerRobKong(nextRobber) }, PACE_MS.betweenRobKongs)
      return
    }
    options.announce(`${state.players[robberIndex].name} 抢杠胡!`, 'red')
    state.pendingKong.value = null
    options.later(() => {
      options.endGame(robberIndex, {
        robbedKong: true,
        robbedKongPlayerIndex: kong.playerIndex,
        winTile: kong.tile,
        winHand: [...robber.hand, kong.tile],
        sourceFrom: kong.playerIndex,
      })
    }, PACE_MS.betweenRobKongs)
  }

  // ── 杠后补摸来源标记（杠上开花） ─────────────────────────────

  function markDrawSource(playerIndex: number, fromTail: boolean) {
    runner.markDrawSource(playerIndex, fromTail)
  }

  function clearDrawSource() {
    runner.clearDrawSource()
  }

  function isKongDraw(playerIndex: number) {
    return runner.isKongDraw(playerIndex)
  }

  runner = createTurnRunner<JiananGameState, JiananController, JiananTurnAction>({
    state,
    controllers: options.controllers,
    drawFor: options.drawFor,
    endDraw: options.endDraw,
    buildContext: (player, playerIndex, turnOptions, kongBloom) => ({
      hand: player.hand,
      melds: player.melds,
      exposedMelds: options.structuralMeldCount(playerIndex),
      kongBloom,
      // 庄家首回合 preDrawn：引擎跳摸，但对远端视作已摸牌（天胡判定）。
      skipDraw: Boolean(turnOptions.skipDraw) && !Boolean(turnOptions.preDrawn),
      isDealer: playerIndex === state.dealer.value,
      jokers: state.jokerTiles.value,
      visibleTiles: visibleTilesFor(playerIndex),
      publicTiles: publicTilesFor(playerIndex),
      upperLastDiscard: upperLastDiscardFor(playerIndex),
      earlyRound: earlyRoundFor(playerIndex),
      wallCount: state.wall.value.length,
      afterKong: Boolean(turnOptions.fromTail),
      turnOrigin: turnOptions.fromTail ? 'kong-draw'
        : turnOptions.afterClaim ?? (turnOptions.preDrawn ? 'opening' : 'draw'),
      drawnTile: !turnOptions.skipDraw && player.drawnTileIndex >= 0
        ? player.hand[player.drawnTileIndex] ?? null : null,
      jokerSubstitutes: state.wildcardTiles.value,
      // 带精自摸放行：手牌有精且非德国时，自摸结算至少一家输家被封顶 300 才可胡。
      jokerSelfDrawCap: isTuiJing && jokerSelfDrawCapFor(playerIndex, player, Boolean(kongBloom)),
      // 自己的牌河（含本局打出的精，用于结算博精倍数；被吃碰杠拿走的牌已不在里面）。
      selfDiscards: [...player.discards],
      opponents: opponentsFor(playerIndex),
      roundId: state.round.value,
      ruleset,
    }),
    requestTurn: (controller, context) => controller.requestTurn(context as JiananTurnContext),
    onTurnReady: (playerIndex, turnOptions, kongDrawIndex) => {
      emitProgress({ kind: 'turn', playerIndex, turnOptions, kongDrawIndex })
    },
    handleAction: async (action, playerIndex, player, _turnOptions, api) => {
        switch (action.kind) {
          case 'win': {
            const tripletMeldCount = exposedTripletMeldCount(playerIndex)
            const structuralWin = ruleset.win.isWinningHand(player.hand, options.structuralMeldCount(playerIndex), {
              jokers: state.jokerTiles.value,
              jokerSubstitutes: state.wildcardTiles.value,
              exposedTripletMeldCount: tripletMeldCount,
            })
            // 吉安推精：手牌有精当万能牌用（非精还原）默认不能胡；只有德国（无精或精全部还原）可胡，
            // 或按带精自摸结算至少一家输家被封顶 300 元时放行。
            const eligibleWin = structuralWin && (
              canTuiJingSelfDrawWin(
                player.hand,
                options.structuralMeldCount(playerIndex),
                state.jokerTiles.value,
                player.discards,
                tripletMeldCount,
              )
              || jokerSelfDrawCapFor(playerIndex, player, api.isKongDraw(playerIndex))
            )
            if (!eligibleWin) {
              return options.discardTile(playerIndex, player.hand.length - 1)
            }
            interruptFollow()
            const winHand = [...player.hand]
            return options.endGame(playerIndex, {
              selfDraw: true,
              kongBloom: api.isKongDraw(playerIndex),
              winHand,
            })
          }
          case 'added-kong':
            if (!Number.isInteger(action.meldIndex)
              || !player.melds[action.meldIndex]
              || player.melds[action.meldIndex].type !== 'peng'
              || !player.hand.includes(player.melds[action.meldIndex].tile)) {
              return options.discardTile(playerIndex, player.hand.length - 1)
            }
            interruptFollow()
          return requestAddedKong(playerIndex, action.meldIndex, player.melds[action.meldIndex].tile)
          case 'concealed-kong':
            if (!ruleset.win.concealedKongs(player.hand, { jokers: state.jokerTiles.value }).includes(action.tile)) {
              return options.discardTile(playerIndex, player.hand.length - 1)
            }
            interruptFollow()
          await options.performConcealedKong(playerIndex, action.tile, { noContinue: true })
          if (api.hasSettled()) return
          return beginTurn(playerIndex, { fromTail: true })
          case 'discard':
            return options.discardTile(
              playerIndex,
              Number.isInteger(action.handIndex)
                && action.handIndex >= 0
                && action.handIndex < player.hand.length
                ? action.handIndex
                : player.hand.length - 1,
            )
      }
    },
  })

  function resumeTurn(playerIndex: number, turnOptions: TurnOptions, kongDrawIndex: number) {
    runner.restoreKongDraw(kongDrawIndex)
    return runner.resumeTurn(playerIndex, turnOptions)
  }

  return {
    beginTurn,
    resumeTurn,
    restorePassStates,
    routeDiscard,
    performChi,
    requestAddedKong,
    markDrawSource,
    clearDrawSource,
    isKongDraw,
  }
}
