// 「吉安麻将」本地引擎组装：把规则/开局/回合/杠/结算/人类/AI 拼成 GamePort。
// 结构仿 core/local/useGame.ts，但整体独立于「吉安麻将」，复用共享的计时/瞬态事件/音效模块。
import { computed, getCurrentInstance, onBeforeUnmount, ref, watch } from 'vue'
import type { TileType } from '../../core/contracts/types'
import { defineGamePort } from '../../core/contracts/gamePort'
import type { ReplayFrameSource, ReplayRecorderHooks } from '../../replay/types'
import { createLocalCountdownController } from '../../core/local/localCountdownController'
import { createLocalTransientEventPresenter } from '../../core/local/localTransientEventPresenter'
import { createMatchLifecycle } from '../../shared/runtime/matchLifecycle'
import { createTimerScheduler } from '../../shared/runtime/timerScheduler'
import type { PlayerSeed } from '../../shared/runtime/localOpening'
import { tileName } from '../../core/rules/tiles'
import type { JiananController, JiananHumanBridge } from './jiananControllers'
import { JiananAiController, JiananHumanController } from './jiananControllers'
import { rivalTuningByName } from '../../core/local/rivalProfiles'
import { createJiananHuman } from './jiananHuman'
import { createJiananKong } from './jiananKong'
import { sortTilesWithJokers } from '../../core/rules/tiles'
import { createJiananOpening } from './jiananOpening'
import { createJiananSelectors } from './jiananSelectors'
import { createJiananSettlement } from './jiananSettlement'
import { applyKongScoreWithMoney } from './jiananScoring'
import { convertDeltasToYuan, winCapAmount } from '../../core/local/tableMoney'
import { structuralMeldCount } from './jiananSelectors'
import { createJiananGameState, type JiananEndGameOptions } from './jiananState'
import { createJiananTileFlow } from './jiananTileFlow'
import { createJiananTurnOrchestrator } from './jiananTurnOrchestrator'
import { JIANAN_RULESET } from './jiananRules'
import type { RuleSet } from '../../core/rules/ruleset'
import { createFollowDealerTracker } from '../../shared/runtime/followDealer'
import {
  applyHandSnapshot,
  captureHandSnapshot,
  normalizeHandSnapshot,
  type JiananHandSnapshot,
} from './jiananHandSnapshot'

interface UseJiananGameOptions {
  playSound?: (name: string, volume?: number, onFinish?: () => void) => unknown
  playSoundAndWait?: (name: string, volume?: number) => Promise<void>
  controllers?: JiananController[]
  /** 单机人机：注入座位 1-3 的 AI 控制器；默认启发式 AI 玩家 */
  aiControllers?: JiananController[]
  /** 单机人机：座位 1-3 的玩家形象（昵称/头像） */
  aiPlayerSeeds?: Array<PlayerSeed | undefined>
  /** 单机本家座位 0 的展示形象。 */
  humanPlayerSeed?: PlayerSeed
  countdownEnabled?: boolean
  /** 开局即时发牌，开局表现由表现层播放。 */
  instantOpening?: boolean
  /** 无头模式跳过音效与结算动画；摸打节奏仍使用共享配置。 */
  headless?: boolean
  /** 第一手前等待牌桌完成开局表现。 */
  waitForOpeningReady?: () => Promise<void>
  ruleset?: RuleSet
  /** 对局回放录制钩子（可选；不传时零行为变化）。 */
  recorder?: ReplayRecorderHooks
  /** 一局发完牌时回调（账号断点续玩存进度用）。 */
  onHandStarted?: (info: import('./jiananOpening').JiananHandStartedInfo) => void
  /** 中局每到一个稳定恢复点（轮到某家决策 / 刚出牌待响应）时回调，用于保存精确盘面快照。 */
  onHandProgress?: (snapshot: JiananHandSnapshot) => void
  /**
   * 单机金额模式：当前底注（元 / 底分）取值函数。返回正数时，胡分/精分/杠分/跟庄
   * 都按底注换算成整数元（四舍五入、四家零和）写入引擎分数；返回 null 保持原始分。
   */
  getBaseAmount?: () => number | null | undefined
  /** 无限局（单机金额模式）：不按东风场/半庄场局数封顶，局号一直累计为「第 N 局」。 */
  infiniteRounds?: boolean
}

export function useJiananGame({
  playSound = () => {},
  playSoundAndWait = async () => {},
  controllers: suppliedControllers,
  aiControllers,
  aiPlayerSeeds,
  humanPlayerSeed,
  countdownEnabled = true,
  instantOpening = false,
  headless = false,
  waitForOpeningReady,
  ruleset = JIANAN_RULESET,
  recorder,
  onHandStarted,
  onHandProgress,
  getBaseAmount,
  infiniteRounds = false,
}: UseJiananGameOptions = {}) {
  const sound = headless ? () => {} : playSound
  const soundAndWait = headless ? async () => {} : playSoundAndWait
  const openingInstant = headless || instantOpening

  const state = createJiananGameState()
  const selectors = createJiananSelectors(state, ruleset, {
    infiniteRounds,
    isUserKongDraw: () => Boolean(turnOrchestrator?.isKongDraw(0)),
  })
  const convertDeltas = getBaseAmount
    ? (deltas: number[]) => {
      const baseAmount = getBaseAmount()
      return typeof baseAmount === 'number' && Number.isFinite(baseAmount) && baseAmount > 0
        ? convertDeltasToYuan(deltas, baseAmount, ruleset.baseScore)
        : deltas
    }
    : undefined
  const getWinCap = convertDeltas
    ? () => {
      const baseAmount = getBaseAmount?.()
      return typeof baseAmount === 'number' && Number.isFinite(baseAmount) && baseAmount > 0
        ? winCapAmount()
        : null
    }
    : undefined

  // ── 对局回放录制 ──
  // 比广麻多带翻精结果（指示牌/精牌/替身/断点），回放才能还原牌山与牌面标记。
  const replayFrame = (): ReplayFrameSource => ({
    players: state.players,
    wallLeft: state.wall.value.length,
    headDrawn: state.wallHeadDrawn.value,
    currentPlayer: state.currentPlayer.value,
    round: state.round.value,
    dealer: state.dealer.value,
    honba: state.honba.value,
    matchType: state.matchType.value,
    diceValues: [...state.diceValues.value],
    firstDice: state.firstDice.value ? [...state.firstDice.value] : undefined,
    diceThrowerIndex: state.diceThrowerIndex.value,
    wallBreakIndex: state.wallBreakIndex.value,
    flipTile: state.flipTile.value,
    jokerTiles: [...state.jokerTiles.value],
    wildcardTiles: [...state.wildcardTiles.value],
    flipStack: state.flipStack.value,
  })

  let openingTimeline!: ReturnType<typeof createJiananOpening>
  let settlementTimeline!: ReturnType<typeof createJiananSettlement>
  let kong!: ReturnType<typeof createJiananKong>
  let turnOrchestrator!: ReturnType<typeof createJiananTurnOrchestrator>
  let tileFlowExecutor!: ReturnType<typeof createJiananTileFlow>
  let playerActions!: ReturnType<typeof createJiananHuman>
  let countdown!: ReturnType<typeof createLocalCountdownController>
  let transient!: ReturnType<typeof createLocalTransientEventPresenter>

  const playPresentationSound = (name: string, volume?: number, onFinish?: () => void) => {
    if (onFinish !== undefined) return sound(name, volume, onFinish)
    if (volume !== undefined) return sound(name, volume)
    return sound(name)
  }
  const playPresentationSoundAndWait = (name: string, volume?: number) => soundAndWait(name, volume)

  const humanBridge: JiananHumanBridge = {
    isTurn: ref(false),
    canHu: ref(false),
    canKong: ref<TileType[]>([]),
    actionPrompt: state.actionPrompt,
    selectedIndex: state.selectedIndex,
    drawnThisTurn: state.userDrewThisTurn,
    turnSeconds: state.turnSeconds,
    activateTurn() {
      state.phase.value = 'discard'
      countdown.startTurn()
    },
    activateHu() {
      state.phase.value = 'prompt'
      countdown.startPrompt()
    },
    activateClaim() {
      state.phase.value = 'prompt'
      countdown.startPrompt()
    },
    activateChi() {
      state.phase.value = 'prompt'
      countdown.startPrompt()
    },
    activateRobKong() {
      state.phase.value = 'prompt'
      transient.announce('可抢杠胡', 'red')
      countdown.startPrompt()
    },
    deactivate() {
      countdown?.stop()
    },
  }
  const humanController = new JiananHumanController(humanBridge)
  // 默认 AI 控制器按座位名取调参：对手自带牌风 × 大厅 AI 打法风格（模仿/针对）。
  // 名字在开局/换人时才会写入 state.players，所以用取值函数在每次决策时读取。
  const defaultAiController = (seat: number) => new JiananAiController(
    undefined,
    undefined,
    () => rivalTuningByName(state.players[seat]?.name),
  )
  // 复制一份：避免写穿调用方传进来的数组。
  const controllers: JiananController[] = suppliedControllers ? [...suppliedControllers] : [
    humanController,
    aiControllers?.[0] ?? defaultAiController(1),
    aiControllers?.[1] ?? defaultAiController(2),
    aiControllers?.[2] ?? defaultAiController(3),
  ]

  // 设置页只在大厅开放；保存后替换内部数组，使下一次开局读取新的 AI 控制器。
  // 调用方不能直接替换 aiControllers 参数，因为下游编排器持有的是这个数组的引用。
  function replaceAiControllers(nextControllers?: JiananController[] | null) {
    const replacement = nextControllers && nextControllers.length
      ? nextControllers
      : [defaultAiController(1), defaultAiController(2), defaultAiController(3)]
    controllers.splice(1, Math.max(0, controllers.length - 1), ...replacement)
  }

  const timer = createTimerScheduler({
    controllers,
    stopCountdown: () => countdown?.stop(),
    cancelOpening: () => openingTimeline?.cancel(),
  })
  const clearPresentation = () => {
    timer.clear()
  }
  const settlementLater = headless
    ? (callback: () => void) => timer.later(callback, 0)
    : timer.later
  transient = createLocalTransientEventPresenter({
    state,
    later: timer.later,
  })
  if (recorder) {
    // 碰/吃/杠/胡的唯一统一出口。
    const baseShowTableAction = transient.showTableAction
    transient.showTableAction = (type, actorIndex, sourceIndex, tile, meldIndex) => {
      baseShowTableAction(type, actorIndex, sourceIndex, tile, meldIndex)
      recorder.tableAction({ type, actorIndex, sourceIndex, tile, meldIndex }, replayFrame())
    }
  }
  // 跟庄：开局第一圈，庄家首弃后三闲家各出一张同牌 → 庄家向三家各付底分。
  const followDealer = createFollowDealerTracker({
    players: state.players,
    dealerIndex: () => state.dealer.value,
    baseScore: ruleset.baseScore,
    convertDeltas,
    onTrigger: (deltas) => {
      transient.showScoreFlow(deltas)
      transient.announce('跟庄')
    },
  })

  function endGame(winnerIndex: number, options: JiananEndGameOptions = {}) {
    return settlementTimeline.endGame(winnerIndex, options)
  }

  function endDraw() {
    return settlementTimeline.endDraw()
  }

  function beginTurn(playerIndex: number, options: { skipDraw?: boolean; fromTail?: boolean } = {}) {
    return turnOrchestrator.beginTurn(playerIndex, options)
  }

  settlementTimeline = createJiananSettlement({
    state,
    clearTimers: clearPresentation,
    later: settlementLater,
    playSound: playPresentationSound,
    playSoundAndWait: playPresentationSoundAndWait,
    showTableAction: transient.showTableAction,
    structuralMeldCount: (playerIndex) => structuralMeldCount(state.players[playerIndex]),
    getRoundLabel: () => selectors.roundLabel.value,
    ruleset,
    convertDeltas,
    getWinCap,
  })

  countdown = createLocalCountdownController({
    state,
    playSound: playPresentationSound,
    enabled: countdownEnabled,
    onDiscard: () => playerActions.userDiscard(),
    onPass: () => playerActions.userPass(),
  })

  tileFlowExecutor = createJiananTileFlow({
    state,
    controllers,
    getTurnOrchestrator: () => turnOrchestrator,
    endDraw,
    playSound: playPresentationSound,
    playSoundAndWait: playPresentationSoundAndWait,
    later: timer.later,
    stopCountdown: countdown.stop,
    followDealer,
  })
  if (recorder) {
    // 必须在创建编排器/动作控制器之前包装：它们按引用捕获这两个函数。
    const baseDrawFor = tileFlowExecutor.drawFor
    tileFlowExecutor.drawFor = async (playerIndex: number, fromTail = false) => {
      const drawn = await baseDrawFor(playerIndex, fromTail)
      if (drawn) {
        const player = state.players[playerIndex]
        const tile = player?.hand[player.drawnTileIndex] ?? player?.hand[player.hand.length - 1]
        if (tile) recorder.draw({ seat: playerIndex, tile, fromTail }, replayFrame())
      }
      return drawn
    }
    const baseDiscardTile = tileFlowExecutor.discardTile
    tileFlowExecutor.discardTile = (playerIndex: number, requestedIndex: number) => {
      const before = state.players[playerIndex]?.discards.length ?? 0
      baseDiscardTile(playerIndex, requestedIndex)
      const player = state.players[playerIndex]
      const tile = player && player.discards.length > before ? player.discards[player.discards.length - 1] : null
      if (!tile) return
      const last = state.lastDiscard.value
      recorder.discard({
        seat: playerIndex,
        tile,
        id: last && last.from === playerIndex ? last.id : Date.now(),
      }, replayFrame())
    }
  }

  openingTimeline = createJiananOpening({
    state,
    clearTimers: clearPresentation,
    takeTile: tileFlowExecutor.takeTile,
    wait: openingInstant ? async () => {} : timer.wait,
    later: timer.later,
    playSound: playPresentationSound,
    playSoundAndWait: openingInstant ? async () => {} : playPresentationSoundAndWait,
    announce: transient.announce,
    getRoundLabel: () => selectors.roundLabel.value,
    beginTurn,
    ruleset,
    endGame,
    playerSeeds: aiPlayerSeeds,
    humanPlayerSeed,
    onHandStarted,
  })
  // 每局开局先复位跟庄窗口，再走开局时间线。
  const startGame = (
    mode?: Parameters<typeof openingTimeline.start>[0],
    startOptions?: Parameters<typeof openingTimeline.start>[1],
  ) => {
    followDealer.reset()
    return openingTimeline.start(mode, {
      ...startOptions,
      waitForOpeningReady: startOptions?.waitForOpeningReady ?? waitForOpeningReady,
    })
  }

  const tableContext = {
    players: state.players,
    currentPlayer: state.currentPlayer,
    sortHand: (hand) => sortTilesWithJokers(hand, state.jokerTiles.value),
    showTableAction: transient.showTableAction,
    showScoreFlow: transient.showScoreFlow,
    playSound: playPresentationSound,
    // 明杠/补杠只由放杠者单独出 30 底分（30 元），暗杠三家各出 20 底分（每家 20 元），并在金额模式下换算成元。
    scoreKong: (players: typeof state.players, kongPlayerIndex: number, type: 'discard' | 'concealed' | 'added', fromIndex?: number | null) => (
      applyKongScoreWithMoney(players, ruleset, kongPlayerIndex, type, fromIndex ?? null, convertDeltas)
    ),
  }

  kong = createJiananKong({
    state,
    showTableAction: transient.showTableAction,
    showScoreFlow: transient.showScoreFlow,
    playSound: playPresentationSound,
    later: timer.later,
    ruleset,
    convertDeltas,
    beginTurn,
  })
  turnOrchestrator = createJiananTurnOrchestrator({
    state,
    controllers,
    tableContext,
    structuralMeldCount: (playerIndex) => structuralMeldCount(state.players[playerIndex]),
    drawFor: tileFlowExecutor.drawFor,
    performConcealedKong: kong.performConcealedKong,
    declareAddedKong: kong.declareAddedKong,
    settleAddedKong: kong.settleAddedKong,
    discardTile: tileFlowExecutor.discardTile,
    endDraw,
    endGame,
    announce: transient.announce,
    later: timer.later,
    ruleset,
    followDealer,
    getWinCap,
    convertDeltas,
    onProgress: (resume, passStates, passStateRound) => {
      if (!onHandProgress) return
      try {
        onHandProgress(captureHandSnapshot(state, resume, {
          passStates,
          passStateRound,
          followDealer: followDealer.snapshot(),
        }))
      } catch {
        // 快照失败不得影响对局
      }
    },
  })

  playerActions = createJiananHuman({
    state,
    humanController,
    tableContext,
    turnOrchestrator,
    kong,
    getUser: () => selectors.user.value,
    isUserTurn: () => selectors.isUserTurn.value,
    canUserHu: () => selectors.userCanHu.value,
    getUserKongs: () => selectors.userKongs.value,
    stopCountdown: countdown.stop,
    startTurnCountdown: countdown.startTurn,
    discardTile: tileFlowExecutor.discardTile,
    beginTurn: (playerIndex, options) => beginTurn(playerIndex, options),
    endGame,
    announce: transient.announce,
    playSound: playPresentationSound,
    later: timer.later,
  })

  const matchLifecycle = createMatchLifecycle({ state, clearTimers: clearPresentation, startGame, infiniteRounds })
  const returnToLobby = () => {
    matchLifecycle.returnToLobby()
  }

  /**
   * 账号断点续玩：恢复到保存的中局盘面，并从稳定恢复点继续（不重新洗牌/发牌）。
   * 返回 false 表示快照不合法（调用方走旧逻辑兜底）。
   */
  function resumeHand(
    rawSnapshot: JiananHandSnapshot,
    resumeOptions: { waitForTableReady?: () => Promise<void> } = {},
  ): boolean {
    const snapshot = normalizeHandSnapshot(rawSnapshot)
    if (!snapshot) return false
    clearPresentation()
    applyHandSnapshot(state, snapshot)
    followDealer.restore(snapshot.followDealer)
    turnOrchestrator.restorePassStates(snapshot.passStates, snapshot.passStateRound)
    const start = () => {
      if (snapshot.resume.kind === 'turn') {
        void turnOrchestrator.resumeTurn(
          snapshot.resume.playerIndex,
          snapshot.resume.turnOptions,
          snapshot.resume.kongDrawIndex,
        )
      } else {
        void turnOrchestrator.routeDiscard(snapshot.resume.from, snapshot.resume.tile)
      }
    }
    if (resumeOptions.waitForTableReady) {
      // 盘面已就位（phase 非 lobby）牌桌会挂载并 ready；等牌桌就绪再恢复行动，避免倒计时在加载时流逝。
      void resumeOptions.waitForTableReady().then(start)
    } else {
      start()
    }
    return true
  }
  const capabilities = computed(() => ({
    chi: { choose: playerActions.userChi },
    jiananTable: {
      flipTile: state.flipTile.value,
      jokerTiles: state.jokerTiles.value,
      wildcardTiles: state.wildcardTiles.value,
      wallBreakIndex: state.wallBreakIndex.value,
      flipStack: state.flipStack.value,
    },
  }))

  // 对局回放：开局锚点（发牌/翻精完成）与局末亮牌快照，用 sync 刷新确保取到当下局面。
  if (recorder) {
    watch(state.phase, (phase) => {
      if (phase === 'opening') recorder.roundStart(replayFrame())
    }, { flush: 'sync' })
    watch(state.result, (result) => {
      if (result) recorder.roundEnd(result, replayFrame())
    }, { flush: 'sync' })
  }

  // 模拟测试里没有组件实例  // 模拟测试里没有组件实例，直接注册会触发 Vue 警告；与 useRemoteGame.ts 同款守卫。
  if (getCurrentInstance()) onBeforeUnmount(clearPresentation)

  return defineGamePort({
    phase: state.phase,
    players: state.players,
    wall: state.wall,
    wallHeadDrawn: state.wallHeadDrawn,
    wallCount: selectors.wallCount,
    currentPlayer: state.currentPlayer,
    selectedIndex: state.selectedIndex,
    turnSeconds: state.turnSeconds,
    lastDiscard: state.lastDiscard,
    actionPrompt: state.actionPrompt,
    announcement: state.announcement,
    tableActionEvent: state.tableActionEvent,
    scoreFlowEvent: state.scoreFlowEvent,
    result: state.result,
    winEffect: state.winEffect,
    winPresentation: state.winPresentation,
    revealHands: state.revealHands,
    winningPlayerIndex: state.winningPlayerIndex,
    round: state.round,
    dealer: state.dealer,
    user: selectors.user,
    isUserTurn: selectors.isUserTurn,
    userCanHu: selectors.userCanHu,
    matchType: state.matchType,
    matchName: selectors.matchName,
    matchFinished: state.matchFinished,
    honba: state.honba,
    roundLabel: selectors.roundLabel,
    standings: selectors.standings,
    dealAnimation: state.dealAnimation,
    openingStage: state.openingStage,
    diceValues: state.diceValues,
    diceThrowerIndex: state.diceThrowerIndex,
    firstDice: state.firstDice,
    secondDice: state.secondDice,
    userCurrentWaits: selectors.userCurrentWaits,
    userTingOptions: selectors.userTingOptions,
    userDiscardWaits: selectors.userDiscardWaits,
    userKongs: selectors.userKongs,
    capabilities,
    // 吉安麻将专属
    flipTile: state.flipTile,
    jokerTiles: state.jokerTiles,
    wildcardTiles: state.wildcardTiles,
    wallBreakIndex: state.wallBreakIndex,
    flipStack: state.flipStack,
    flipSeat: state.flipSeat,
    startGame,
    ...playerActions,
    ...matchLifecycle,
    returnToLobby,
    resumeHand,
    tileName,
    humanController,
    replaceAiControllers,
  })
}

export type JiananGame = ReturnType<typeof useJiananGame>
