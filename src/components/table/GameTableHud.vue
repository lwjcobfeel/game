<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import MahjongTile from '../MahjongTile.vue'
import PlayerSeat from '../PlayerSeat.vue'
import TableActionCue from './TableActionCue.vue'
import PaintWarmup from './PaintWarmup.vue'
import { probeGpu } from './three/gpuProbe'
import TingIcon from './TingIcon.vue'
import DiscardWinCue from './DiscardWinCue.vue'
import { boJingBadgeFor, claimSourceHint } from './tableHudHints'
import { seatThoughts } from '../../game/variants/jianan/aiThoughts'
import { splitWinningTile } from '../../game/core/presentation/winEffect'
import { defaultAvatarForSeat } from '../../game/core/presentation/avatar'
import { tileName } from '../../game/core/rules/tiles'
import type { ActionPrompt, Announcement, DealAnimation, GamePhase, LastDiscard, OpeningStage, RoundResult, WaitInfo, WinEffect } from '../../game/core/contracts/gamePort'
import type { GamePlayer, ScoreFlowEvent, TableActionEvent, TileType, WinPresentation } from '../../game/core/contracts/types'
import type { TableThemeName } from './three/tableTheme'
import { useEffectPlayer } from '../../game/core/presentation/useAudio'
import { createKongWeatherTimeline, kongWeatherSound, type KongWeatherCue } from '../../game/core/presentation/kongWeather'
import { createTableLoadRetryController } from './tableLoadRetry'
import { displayImageSrc } from '../../game/core/presentation/imagePreload'
import {
  resolveRoundResultPresentation,
  scoreDirection,
} from '../../theme/themeEventPresentation'

const MahjongTable3D = defineAsyncComponent(() => import('../MahjongTable3D.vue'))
// 预热 3D 牌桌组件 chunk：首次开局时若等挂载才加载，WebGL 场景初始化会
// 与骰子动画竞争首帧，导致骰子动画被压缩/跳过。应用启动即预取。
void import('../MahjongTable3D.vue')

interface Props {
  themeName: TableThemeName
  players: GamePlayer[]
  user: GamePlayer
  phase: GamePhase
  wall: TileType[]
  wallHeadDrawn: number
  wallCount: number
  currentPlayer: number
  selectedIndex: number
  turnSeconds: number
  lastDiscard: LastDiscard | null
  actionPrompt: ActionPrompt | null
  announcement: Announcement | null
  tableActionEvent: TableActionEvent | null
  scoreFlowEvent: ScoreFlowEvent | null
  result: RoundResult | null
  winEffect: WinEffect | null
  winPresentation: WinPresentation | null
  revealHands: boolean
  matchFinished: boolean
  winningPlayerIndex: number
  dealer: number
  isUserTurn: boolean
  userCanHu: boolean
  matchName: string
  roundLabel: string
  dealAnimation: DealAnimation
  openingStage: OpeningStage | null
  diceValues: number[]
  diceThrowerIndex: number
  userCurrentWaits: WaitInfo | null
  userTingOptions: WaitInfo[]
  userDiscardWaits: WaitInfo | null
  userKongs: TileType[]
  rulesetId?: 'jianan-legacy'
  secondDice?: [number, number]
  /** 本局癞子集合（吉安麻将翻精），未传按白板癞子处理 */
  jokerTiles?: TileType[]
  wildcardTiles?: TileType[]
  /** 吉安麻将翻出的指示牌（精） */
  flipTile?: TileType | null
  /** 3D 牌山断点（吉安麻将由开局计算），未传按骰子计算 */
  wallBreakIndex?: number
  /** 翻精所在物理墩（0..67），供 3D 在牌山上翻出指示牌 */
  flipStack?: number
  /** 分数单位（单机金额模式传「元」）；不传保持裸数字。 */
  scoreUnit?: string
}

const props = defineProps<Props>()
const emit = defineEmits<{
  ready: []
  selectTile: [index: number]
  clearSelection: []
  discard: [index: number]
  pass: []
  peng: []
  chi: [chiIndex: number]
  gangFromDiscard: []
  gang: [tile: TileType]
  hu: []
  nextRound: []
  returnToLobby: []
}>()

const tableRevealHands = computed(() => props.revealHands)

async function handleTableReady() {
  tableLoadRetry.succeed()
  tableLoadError.value = ''
  const theme = props.themeName
  const attempt = tableLoadAttempt.value
  if (theme !== props.themeName || attempt !== tableLoadAttempt.value) return
  tableReady.value = true
  emit('ready')
}

function handleTableLoadError(message: string) {
  tableReady.value = false
  tableLoadRetry.fail(message)
}

function retryTableLoad() {
  tableReady.value = false
  tableLoadError.value = ''
  tableLoadRetry.manualRetry()
}

const userIdentity = ref<HTMLElement | null>(null)
const handRack = ref<HTMLElement | null>(null)
const identityBesideHand = ref(false)
const seatPosition = ['bottom', 'right', 'top', 'left']
const actionCueLabParams = import.meta.env.DEV ? new URLSearchParams(window.location.search) : null
const scoreFlowLabEnabled = actionCueLabParams?.get('scoreFlowLab') === '1'
const actionCueLabType = ref(actionCueLabParams?.get('actionCueLab') as TableActionEvent['type'] | null)
const actionCueLabActor = ref(Math.min(3, Math.max(0, Number(actionCueLabParams?.get('actionCueSeat') ?? 0) || 0)))
const actionCueLabId = ref(-1)
const actionCueLabTypes: ReadonlySet<TableActionEvent['type']> = new Set([
  'peng', 'chi', 'discard-gang', 'concealed-gang', 'added-gang', 'flower-gang', 'wind-kong',
  'self-draw', 'discard-win', 'robbed-kong-win',
])
const actionCueLabEvent = computed<TableActionEvent | null>(() => (
  actionCueLabType.value && actionCueLabTypes.has(actionCueLabType.value) && props.players[actionCueLabActor.value]
    ? { id: actionCueLabId.value, type: actionCueLabType.value, actorIndex: actionCueLabActor.value, sourceIndex: null, tile: 'p5', meldIndex: -1 }
    : null
))
const presentedTableActionEvent = computed(() => props.tableActionEvent ?? actionCueLabEvent.value)
const kongWeatherCues = shallowRef<readonly KongWeatherCue[]>([])
const kongWeatherTimeline = createKongWeatherTimeline(cue => effectPlayer?.(kongWeatherSound(cue.kind), .28))
const effectPlayer = useEffectPlayer()
watch(() => `${props.themeName}/${props.user.seat}/${props.roundLabel}`, () => {
  kongWeatherTimeline.reset()
  kongWeatherCues.value = []
}, { immediate: true })
watch([
  () => presentedTableActionEvent.value,
  () => props.players.map(player => player.melds.map(meld => `${meld.type}:${meld.added}:${meld.pending}`).join(',')).join('|'),
], () => {
  const event = presentedTableActionEvent.value
  kongWeatherCues.value = [...kongWeatherTimeline.sync(event, props.players, performance.now(),
    window.matchMedia('(prefers-reduced-motion: reduce)').matches)]
}, { immediate: true })
const presentedScoreFlowEvent = computed<ScoreFlowEvent | null>(() => props.scoreFlowEvent ?? (scoreFlowLabEnabled
  ? { id: -1, deltas: [{ playerIndex: 0, amount: 800 }, { playerIndex: 1, amount: -800 }] }
  : null))
const waitsOpen = ref(false)
const waitsHovered = ref(false)
const userNicknameOpen = ref(false)
const tableReady = ref(false)
// 软件渲染提示：360/旧 Chromium 关闭硬件加速时自动降画质，同时告诉用户怎么恢复满帧。
const gpuInfo = probeGpu()
const gpuNoticeDismissed = ref(false)
try { gpuNoticeDismissed.value = sessionStorage.getItem('gpu-notice-dismissed') === '1' } catch { /* 忽略 */ }
const softwareGpuNotice = computed(() => gpuInfo.software && !gpuNoticeDismissed.value)
function dismissGpuNotice() {
  gpuNoticeDismissed.value = true
  try { sessionStorage.setItem('gpu-notice-dismissed', '1') } catch { /* 忽略 */ }
}
// 首次绘制预热：加载遮罩盖着牌桌的这段时间里，把游戏中首次出现的浮层样式实际画一遍（见 PaintWarmup.vue）。
const paintWarmup = ref(true)
const paintWarmupTimer = window.setTimeout(() => { paintWarmup.value = false }, 1000)
const tableLoadError = ref('')
const tableLoadAttempt = ref(0)
const tableLoadRetry = createTableLoadRetryController({
  schedule: (callback, delayMs) => window.setTimeout(callback, delayMs),
  cancel: (timer) => window.clearTimeout(timer),
  onRetry: () => {
    tableLoadError.value = ''
    tableLoadAttempt.value += 1
  },
  onExhausted: (message) => {
    tableLoadError.value = message || '牌桌资源加载失败'
  },
})
const hoveredDiscard = ref<TileType | null>(null)
const kongPickerOpen = ref(false)
const chiPickerOpen = ref(false)

watch(() => props.themeName, () => {
  tableLoadRetry.reset()
  tableReady.value = false
  tableLoadError.value = ''
})
type ActionCueLabWindow = Window & {
  __setTableActionCueLab?: (type: TableActionEvent['type'] | null, actorIndex?: number) => void
}
const actionCueLabWindow = window as ActionCueLabWindow
const setTableActionCueLab = (type: TableActionEvent['type'] | null, actorIndex = 0) => {
  actionCueLabType.value = type && actionCueLabTypes.has(type) ? type : null
  actionCueLabActor.value = Math.min(3, Math.max(0, Math.trunc(actorIndex) || 0))
  actionCueLabId.value -= 1
}
if (import.meta.env.DEV) actionCueLabWindow.__setTableActionCueLab = setTableActionCueLab
onBeforeUnmount(() => {
  window.clearTimeout(paintWarmupTimer)
  tableLoadRetry.dispose()
  if (actionCueLabWindow.__setTableActionCueLab === setTableActionCueLab) {
    delete actionCueLabWindow.__setTableActionCueLab
  }
})
const touchStarts = new Map<number, { index: number; x: number; y: number; startedAt: number; onTile: boolean }>()
let lastTouchTap = { index: -1, time: 0 }
let lastPointerTap: { index: number; pointerId: number; handledAt: number } | null = null
let suppressTileClickUntil = 0

const roundResultPresentation = computed(() => props.result ? resolveRoundResultPresentation(props.result) : null)
const userAvatar = computed(() => displayImageSrc(props.user.avatar))
const scoreDeltaFor = (playerIndex: number) => presentedScoreFlowEvent.value?.deltas.find((delta) => delta.playerIndex === playerIndex)?.amount ?? 0
const scoreDirectionFor = (playerIndex: number) => scoreDirection(scoreDeltaFor(playerIndex))
const hoveredWaits = computed(() => hoveredDiscard.value
  ? props.userTingOptions.find((option) => option.discard === hoveredDiscard.value) ?? null
  : null)
const activeWaits = computed(() => hoveredWaits.value || props.userDiscardWaits
  || (props.selectedIndex < 0 && !props.isUserTurn ? props.userCurrentWaits : null))
// 悬停「听」时还没选牌/没悬停手牌时的默认听口：优先取第一种可听打法，否则取当前手牌听口。
const hoverWaits = computed(() => props.userTingOptions[0]
  ?? (props.selectedIndex < 0 ? props.userCurrentWaits : null))
const displayedWaits = computed(() => activeWaits.value ?? (waitsHovered.value ? hoverWaits.value : null))
// 操作按钮行与倒计时同行：任一方可见时整行出现。
const showTurnRow = computed(() => Boolean(props.actionPrompt || props.isUserTurn || props.userCurrentWaits))
const tingDiscardTiles = computed(() => new Set(props.userTingOptions.map((option) => option.discard)))
function isTingDiscard(_index: number, tile: TileType) {
  return props.isUserTurn && tingDiscardTiles.value.has(tile)
}
function toggleWaits(event?: MouseEvent) {
  // 桌面端悬停已经展开，鼠标点击不需要再加切换动作（否则点一下面板反而消失）；键盘回车与触屏仍走点击切换。
  if (usesFinePointer() && event && event.detail > 0) return
  if (waitsOpen.value) { waitsOpen.value = false; return }
  if (!activeWaits.value && props.userTingOptions.length) {
    const index = props.user.hand.indexOf(props.userTingOptions[0].discard!)
    if (index >= 0) emit('selectTile', index)
  }
  waitsOpen.value = true
}
const displayedUserHand = computed(() => {
  if (props.winPresentation?.winnerIndex !== 0) return props.user.hand
  return splitWinningTile(props.user.hand, props.winPresentation).hand
})
const tableSeatCounts = computed(() => [...props.players]
  .sort((left, right) => left.seat - right.seat)
  .map((player) => ({
    seat: player.seat,
    concealed: player.concealedTileCount ?? player.hand.length,
    // 只公开真实牌面张数，不公开牌值。结算亮牌时它必须追上 concealed；
    // 若仍为 0，说明协议只有 null 暗牌占位，3D 会把该家渲染成空手牌。
    faces: player.hand.length,
    discards: player.discards.length,
    meldTiles: player.melds.reduce((sum, meld) => sum + meld.tiles.length, 0),
  })))
const tableSeatsData = computed(() => tableSeatCounts.value.map((entry) => entry.seat).join(','))
const tableConcealedData = computed(() => tableSeatCounts.value.map((entry) => entry.concealed).join(','))
const tableFaceCountsData = computed(() => tableSeatCounts.value.map((entry) => entry.faces).join(','))
const tableDiscardsData = computed(() => tableSeatCounts.value.map((entry) => entry.discards).join(','))
const tableMeldTilesData = computed(() => tableSeatCounts.value.map((entry) => entry.meldTiles).join(','))
/** 翻精牌面只显示正精、副精两张牌（jokerTiles[0]=正精、[1]=副精）。 */
const flipJokerTiles = computed(() => (props.jokerTiles ?? []).slice(0, 2))
const flipTilesLabel = computed(() => {
  const names = flipJokerTiles.value.map(tileName)
  return props.rulesetId === 'jianan-legacy' && names.length >= 2
    ? `正精 ${names[0]}、副精 ${names[1]}`
    : `精牌 ${names.join('、')}`
})
// 推精（jianan-legacy）：牌右上角精牌角标区分「正」/「副」（jokerTiles[0]=正精、[1]=副精）。
const jokerRankEnabled = computed(() => props.rulesetId === 'jianan-legacy')
// 吉安推精：各座位博精倍数徽标（按牌河里留下的正/副精实时算，非推精规则为 null）。
const boJingBadges = computed(() => props.players.map((player) => boJingBadgeFor(player, props.jokerTiles, props.rulesetId)))
// 碰/吃/杠/抢杠提示时标明「哪家打出的什么牌」，与桌上的最新弃牌高亮对应。
const claimSource = computed(() => claimSourceHint(props.actionPrompt, props.players))
// 摸牌位：手牌比基准（13 - 3×非花副露数）多一张时，把多出的那张视为「摸牌」并留间隙。
// 与 3D 牌桌 tableTilePresenter 规则一致：drawnTileIndex 有效时用它，否则取末张。
// 覆盖 14/11/8/5/2 张（副露 0-4 副）场景——碰/杠后跳摸时 drawnTileIndex 为 -1，也要据此留间隙。
const userDrawnIndex = computed(() => {
  if (props.revealHands) return -1
  const hand = displayedUserHand.value
  const rawDrawn = props.user.drawnTileIndex
  const meldCount = props.user.melds.filter((meld) => meld.type !== 'flower').length
  const baseHand = 13 - 3 * meldCount
  if (rawDrawn >= 0 && rawDrawn < hand.length) return rawDrawn
  return hand.length > baseHand ? hand.length - 1 : -1
})

watch([userIdentity, handRack], ([identity, rack], _, onCleanup) => {
  if (!identity || !rack) return
  const deferMeasurement = window.matchMedia('(hover: none) and (pointer: coarse)').matches
  let frame = 0
  let timer = 0
  const measure = () => {
    const firstTile = rack.firstElementChild
    identityBesideHand.value = Boolean(firstTile
      && identity.getBoundingClientRect().right + 8 <= firstTile.getBoundingClientRect().left)
  }
  const observer = new ResizeObserver(measure)
  observer.observe(identity)
  observer.observe(rack)
  const stop = watch([() => displayedUserHand.value.length, userDrawnIndex, () => props.user.melds.length], () => {
    if (!deferMeasurement) {
      measure()
      return
    }
    if (frame || timer) return
    // 先提交摸打造成的 DOM 变动，再读取手牌位置，避免在同一次更新里强制排版。
    frame = requestAnimationFrame(() => {
      frame = 0
      timer = window.setTimeout(() => {
        timer = 0
        measure()
      }, 0)
    })
  }, { immediate: true, flush: 'post' })
  onCleanup(() => {
    observer.disconnect()
    cancelAnimationFrame(frame)
    clearTimeout(timer)
    stop()
  })
}, { flush: 'post' })

watch(() => props.userDiscardWaits, (value) => { waitsOpen.value = Boolean(value) })
watch(() => props.isUserTurn, (value) => { if (!value) { waitsOpen.value = false; waitsHovered.value = false } })
watch(() => props.userKongs, (kongs) => { if (!kongs.length) kongPickerOpen.value = false })
watch(() => props.actionPrompt, () => { chiPickerOpen.value = false })

function usesFinePointer() {
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches
}

function hoverWaitsOpen() {
  if (!usesFinePointer()) return
  waitsHovered.value = true
  if (displayedWaits.value) waitsOpen.value = true
}

function hoverWaitsClose() {
  if (!usesFinePointer()) return
  waitsHovered.value = false
  waitsOpen.value = false
}

function previewDesktopWaits(tile: TileType, index: number) {
  if (!usesFinePointer() || !isTingDiscard(index, tile)) return
  hoveredDiscard.value = tile
  waitsOpen.value = true
}

function clearDesktopWaits() {
  if (!usesFinePointer() || !hoveredDiscard.value) return
  hoveredDiscard.value = null
  waitsOpen.value = false
}

function beginTileGesture(index: number, event: PointerEvent) {
  if (!['touch', 'pen'].includes(event.pointerType)) return
  touchStarts.set(event.pointerId, {
    index, x: event.clientX, y: event.clientY, startedAt: event.timeStamp,
    onTile: event.target instanceof Element && Boolean(event.target.closest('.mahjong-tile')),
  })
  ;(event.currentTarget as HTMLElement)?.setPointerCapture?.(event.pointerId)
}

function finishTileGesture(index: number, event: PointerEvent) {
  const start = touchStarts.get(event.pointerId)
  touchStarts.delete(event.pointerId)
  if (!start || start.index !== index || !props.isUserTurn) return
  const deltaX = event.clientX - start.x
  const upwardDistance = -(event.clientY - start.y)
  const duration = event.timeStamp - start.startedAt
  if (upwardDistance >= 28 && upwardDistance > Math.abs(deltaX) * 1.15 && duration < 700) {
    suppressTileClickUntil = performance.now() + 500
    lastTouchTap = { index: -1, time: 0 }
    hoveredDiscard.value = null
    waitsOpen.value = false
    emit('discard', index)
    return
  }
  if (start.onTile && Math.hypot(deltaX, upwardDistance) <= 12) {
    // 触屏抬起即可确认，兼容 click 可能要到下一帧才会派发。
    lastPointerTap = { index, pointerId: event.pointerId, handledAt: performance.now() }
    handleTileActivation(index, event)
  }
}

function cancelTileGesture(event: PointerEvent) {
  touchStarts.delete(event.pointerId)
}

function handleTileActivation(index: number, event?: PointerEvent) {
  if (!props.isUserTurn) return
  const now = performance.now()
  if (now < suppressTileClickUntil) return
  if (event?.type === 'click' && lastPointerTap?.index === index && now - lastPointerTap.handledAt < 500) {
    const samePointer = event.pointerId === lastPointerTap.pointerId &&
      (event.pointerType === 'touch' || event.pointerType === 'pen')
    const legacyTouchClick = !event.pointerType && event.detail > 0 && !usesFinePointer()
    if (samePointer || legacyTouchClick) {
      lastPointerTap = null
      return
    }
  }
  const isTouch = event?.pointerType === 'touch' || event?.pointerType === 'pen' || !usesFinePointer()
  if (!isTouch) {
    hoveredDiscard.value = null
    waitsOpen.value = false
    emit('discard', index)
    return
  }
  const tapTime = event?.timeStamp ?? now
  if (lastTouchTap.index === index && tapTime - lastTouchTap.time <= 360) {
    lastTouchTap = { index: -1, time: 0 }
    waitsOpen.value = false
    emit('discard', index)
    return
  }
  lastTouchTap = { index, time: tapTime }
  emit('selectTile', index)
}

function clearMobileSelection(event: PointerEvent) {
  if (usesFinePointer() || props.selectedIndex < 0 || event.pointerType === 'mouse') return
  const target = event.target as HTMLElement
  if (target.closest('.hand-tile-slot, .waiting-tip, .table-controls')) return
  emit('clearSelection')
  waitsOpen.value = false
  lastTouchTap = { index: -1, time: 0 }
}

function toggleKongPicker() {
  if (kongPickerOpen.value) return void (kongPickerOpen.value = false)
  if (props.userKongs.length === 1) emit('gang', props.userKongs[0])
  else if (props.userKongs.length > 1) kongPickerOpen.value = true
}

function chooseKong(tile: TileType) {
  kongPickerOpen.value = false
  emit('gang', tile)
}

function toggleChiPicker() {
  const options = props.actionPrompt?.chiOptions ?? []
  if (options.length === 1) emit('chi', 0)
  else if (options.length > 1) chiPickerOpen.value = !chiPickerOpen.value
}

function chooseChi(index: number) {
  chiPickerOpen.value = false
  emit('chi', index)
}

function onAvatarError(entry: GamePlayer) {
  const fallback = defaultAvatarForSeat(entry.seat)
  if (entry.avatar !== fallback) entry.avatar = fallback
}
</script>

<template>
  <div
    class="game-table-hud"
    :data-table-theme="themeName"
    :data-phase="phase"
    :data-opening-stage="openingStage ?? ''"
    :data-dice-values="diceValues.join(',')"
    :data-dice-thrower-index="diceThrowerIndex"
    :data-wall-break-index="wallBreakIndex ?? -1"
    :data-flip-stack="flipStack ?? -1"
    :data-wall-count="wallCount"
    :data-wall-head-drawn="wallHeadDrawn"
    :data-deal-serial="dealAnimation.serial"
    :data-deal-count="dealAnimation.count"
    :data-win-effect-id="winEffect?.id ?? -1"
    :data-win-effect-winner="winEffect?.winnerIndex ?? -1"
    :data-win-effect-tile="winEffect?.tile ?? ''"
    :data-table-seats="tableSeatsData"
    :data-concealed-counts="tableConcealedData"
    :data-revealed-face-counts="tableFaceCountsData"
    :data-reveal-hands="tableRevealHands ? 1 : 0"
    :data-match-finished="matchFinished ? 1 : 0"
    :data-round-result-kind="roundResultPresentation?.kind ?? ''"
    :data-round-result-strength="roundResultPresentation?.strength ?? ''"
    :data-discard-counts="tableDiscardsData"
    :data-meld-tile-counts="tableMeldTilesData"
    @pointerdown="clearMobileSelection"
  >
    <MahjongTable3D
      :key="`${themeName}:${tableLoadAttempt}`"
      :theme-name="themeName"
      retain-discard-frame
      :players="players" :local-seat="user.seat" :current-player="currentPlayer" :last-discard="lastDiscard"
      :wall="wall" :wall-head-drawn="wallHeadDrawn" :wall-count="wallCount"
      :horses="result?.horses" :reveal-hands="tableRevealHands" :winner-index="winningPlayerIndex"
      :joker-tiles="jokerTiles" :wildcard-tiles="wildcardTiles" :joker-rank="jokerRankEnabled"
      :win-effect="winEffect" :win-presentation="winPresentation" :deal-animation="dealAnimation"
      :opening-stage="openingStage" :dice-values="diceValues" :dealer-index="dealer" :dice-thrower-index="diceThrowerIndex"
      :table-action-event="tableActionEvent"
      :kong-weather="kongWeatherCues"
      :wall-break-index="wallBreakIndex"
      :flip-tile="flipTile"
      :flip-stack="flipStack"
      @ready="handleTableReady"
      @load-error="handleTableLoadError"
    />
    <PaintWarmup v-if="paintWarmup" :theme-name="themeName" />
    <div v-if="softwareGpuNotice" class="gpu-software-notice" role="status">
      <strong>浏览器未启用硬件加速，已自动降画质</strong>
      <span>当前由 CPU 软件渲染，所以画面卡顿。请在 360 浏览器「设置 → 高级设置」勾选「使用硬件加速模式」并重启，或改用 Chrome / Edge，即可恢复流畅。</span>
      <button type="button" aria-label="关闭提示" @click="dismissGpuNotice">×</button>
    </div>
    <Transition name="table-loading">
      <div
        v-if="!tableReady" class="table-loading" :class="{ 'has-error': tableLoadError }"
        :role="tableLoadError ? 'alert' : 'status'" aria-live="polite"
      >
        <div class="table-loading-card" :class="{ error: tableLoadError }">
          <template v-if="tableLoadError">
            <strong>牌桌资源加载失败</strong>
            <span>请检查网络后重试</span>
            <button type="button" @click="retryTableLoad">重试</button>
          </template>
          <template v-else>
            <span class="table-loading-spinner" aria-hidden="true"></span>
            <span>牌桌资源加载中…</span>
          </template>
        </div>
      </div>
    </Transition>
    <Transition name="flip-cue">
      <div
        v-if="flipTile && flipJokerTiles.length" key="flip" class="flip-indicator"
        role="img" :aria-label="flipTilesLabel"
      >
        <MahjongTile
          v-for="(tile, index) in flipJokerTiles" :key="`${tile}-${index}`"
          :tile="tile" :joker-tiles="jokerTiles" :wildcard-tiles="wildcardTiles" :joker-rank="jokerRankEnabled" :theme-name="themeName" small disabled
        />
      </div>
    </Transition>
    <PlayerSeat
      v-for="(player, index) in players.slice(1)" :key="player.seat" :player="player"
      nickname-on-tap
      :position="seatPosition[index + 1]" :active="currentPlayer === index + 1"
      :action-active="tableActionEvent?.actorIndex === index + 1" :score-delta="scoreDeltaFor(index + 1)"
      :score-flow-id="presentedScoreFlowEvent?.id" :dealer="dealer === index + 1"
      :theme-name="themeName"
      :score-unit="scoreUnit ?? ''"
      :thought="seatThoughts[player.seat]?.text"
      :thought-tone="seatThoughts[player.seat]?.tone"
    >
      <template #footer>
        <span v-if="boJingBadges[index + 1]" class="bojing-badge" :class="{ 'is-active': boJingBadges[index + 1]!.active }"
          :data-bojing-seat="index + 1" :title="boJingBadges[index + 1]!.detail">{{ boJingBadges[index + 1]!.label }}</span>
      </template>
    </PlayerSeat>
    <DiscardWinCue
      v-if="tableReady && tableActionEvent
        && (tableActionEvent.type === 'discard-win' || tableActionEvent.type === 'robbed-kong-win')"
      :event="tableActionEvent" :players="players" :theme-name="themeName"
    />

    <Transition name="table-action" mode="out-in">
      <TableActionCue v-if="presentedTableActionEvent" :key="presentedTableActionEvent.id"
        :event="presentedTableActionEvent" :player="players[presentedTableActionEvent.actorIndex]"
        :position="seatPosition[presentedTableActionEvent.actorIndex]" :theme-name="themeName" />
    </Transition>
    <Transition name="announce">
      <div v-if="announcement" :key="announcement.id" class="announcement" :class="announcement.tone">
        <div v-if="announcement.rows?.length" class="announcement-rows">
          <div v-for="(row, index) in announcement.rows" :key="index" class="announcement-row">
            <span v-if="row.label" class="announcement-row-label">{{ row.label }}</span>
            <MahjongTile v-if="row.tile" :tile="row.tile" :theme-name="themeName" class="announcement-row-tile" small disabled />
          </div>
        </div>
        <span v-else>{{ announcement.text }}</span>
      </div>
    </Transition>
    <Transition name="opening-cue" mode="out-in">
      <div v-if="openingStage === 'start'" key="start" class="opening-overlay start-cue"><span>{{ matchName }} · {{ roundLabel }}</span><strong>对局开始</strong><i></i></div>
    </Transition>

    <section class="user-area">
      <div ref="userIdentity" class="user-identity" :data-table-seat="user.seat" :class="{ active: currentPlayer === 0, 'action-active': tableActionEvent?.actorIndex === 0, 'nickname-open': userNicknameOpen, 'beside-hand': identityBesideHand }">
        <span v-if="dealer === 0" class="dealer-badge">庄</span>
        <button type="button" class="avatar-button"
          :aria-label="`查看${user.name}的昵称`" :aria-expanded="userNicknameOpen"
          @click.stop="userNicknameOpen = !userNicknameOpen" @keydown.esc="userNicknameOpen = false" @blur="userNicknameOpen = false">
          <img class="avatar" :src="userAvatar" :alt="`${user.name}头像`" @error="onAvatarError(user)" />
        </button>
        <div class="player-info"><strong><span class="player-name">{{ user.name }}</span></strong><span>{{ user.score }}{{ scoreUnit ?? '' }}</span></div>
        <span v-if="boJingBadges[0]" class="bojing-badge user-bojing" :class="{ 'is-active': boJingBadges[0].active }"
          data-bojing-seat="0" :title="boJingBadges[0].detail">{{ boJingBadges[0].label }}</span>
        <Transition name="nickname-reveal">
          <div v-if="userNicknameOpen" class="nickname-popover user-nickname-popover" role="status" aria-live="polite">{{ user.name }}</div>
        </Transition>
      </div>
      <Transition name="score-flow">
        <strong
          v-if="scoreDeltaFor(0)"
          :key="`${presentedScoreFlowEvent?.id}-0`"
          class="score-delta user-score-delta"
          :class="scoreDirectionFor(0)"
          :data-score-direction="scoreDirectionFor(0)"
        >{{ scoreDeltaFor(0) > 0 ? '+' : '' }}{{ scoreDeltaFor(0) }}{{ scoreUnit ?? '' }}</strong>
      </Transition>
      <div ref="handRack" class="hand-rack" :class="{ playable: isUserTurn, dealing: phase === 'dealing', 'has-melds': user.melds.length }">
        <div
          v-for="(tile, index) in displayedUserHand" :key="`${tile}-${index}`" class="hand-tile-slot"
          :class="{ drawn: userDrawnIndex === index, 'ting-discard': isTingDiscard(index, tile) }"
          @mouseenter="previewDesktopWaits(tile, index)" @mouseleave="clearDesktopWaits"
          @pointerdown.stop="beginTileGesture(index, $event)" @pointerup.stop="finishTileGesture(index, $event)" @pointercancel="cancelTileGesture"
        >
          <span class="hand-hit-area" aria-hidden="true"></span>
          <span v-if="isTingDiscard(index, tile)" class="ting-arrow" aria-hidden="true"></span>
          <MahjongTile :tile="tile" :joker-tiles="jokerTiles" :wildcard-tiles="wildcardTiles" :joker-rank="jokerRankEnabled" :theme-name="themeName" :selected="selectedIndex === index" :drawn="userDrawnIndex === index" :disabled="!isUserTurn" @choose="handleTileActivation(index, $event)" />
        </div>
      </div>
    </section>

    <div v-if="showTurnRow" class="table-controls" :class="{ 'kong-picker-open': kongPickerOpen || chiPickerOpen }">
      <div v-if="showTurnRow" class="turn-action-row">
        <div v-if="claimSource" class="claim-source" data-testid="claim-source"
          :aria-label="`${claimSource.seatLabel} ${claimSource.playerName} 打出 ${tileName(claimSource.tile)}`">
          <span class="claim-source-from">{{ claimSource.seatLabel }}<template v-if="claimSource.playerName"> · {{ claimSource.playerName }}</template> 打出</span>
          <MahjongTile :tile="claimSource.tile" :joker-tiles="jokerTiles" :wildcard-tiles="wildcardTiles" :joker-rank="jokerRankEnabled" :theme-name="themeName" small disabled />
          <b>{{ tileName(claimSource.tile) }}</b>
        </div>
        <div class="action-bar">
          <div v-if="userCurrentWaits || userTingOptions.length" class="waiting-control">
            <button class="action waiting-action" :class="{ 'is-ting': userCurrentWaits }" data-action-role="secondary" aria-label="查看听牌提示" :title="userCurrentWaits ? '已听牌，查看听口' : '查看打哪张可听'" :aria-expanded="waitsOpen || waitsHovered" @mouseenter="hoverWaitsOpen" @mouseleave="hoverWaitsClose" @click="toggleWaits">
              <TingIcon />
            </button>
            <div v-if="displayedWaits && (waitsOpen || waitsHovered)" class="waiting-tip compact-waiting-tip">
              <template v-if="displayedWaits.any"><strong>听任意</strong><em v-if="rulesetId === 'jianan-legacy'">仅自摸</em><em>{{ displayedWaits.remaining }}张</em></template>
              <template v-else><div class="waiting-tiles"><div v-for="item in displayedWaits.tiles" :key="item.tile"><MahjongTile :tile="item.tile" :joker-tiles="jokerTiles" :wildcard-tiles="wildcardTiles" :joker-rank="jokerRankEnabled" :theme-name="themeName" small disabled /><small>{{ item.remaining }}张</small></div></div></template>
            </div>
          </div>
          <template v-if="actionPrompt?.type === 'claim'">
            <button v-if="actionPrompt.canHu" class="action hu" data-action-role="major" @click="$emit('hu')"><b>胡</b></button>
            <button v-if="actionPrompt.canPeng" class="action primary" data-action-role="primary" @click="$emit('peng')"><b>碰</b></button>
            <button v-if="actionPrompt.canGang" class="action primary" data-action-role="primary" @click="$emit('gangFromDiscard')"><b>杠</b></button>
            <button v-if="actionPrompt.chiOptions?.length" class="action primary" data-action-role="primary" @click="toggleChiPicker"><b>吃</b></button>
            <button class="action pass" data-action-role="danger" @click="$emit('pass')"><b>过</b></button>
          </template>
          <template v-else-if="actionPrompt?.type === 'response'">
            <button v-if="actionPrompt.canPeng" class="action primary" data-action-role="primary" @click="$emit('peng')"><b>碰</b></button>
            <button v-if="actionPrompt.canGang" class="action primary" data-action-role="primary" @click="$emit('gangFromDiscard')"><b>杠</b></button>
            <button v-if="actionPrompt.chiOptions?.length" class="action primary" data-action-role="primary" @click="toggleChiPicker"><b>吃</b></button>
            <button v-if="actionPrompt.canHu" class="action hu" data-action-role="major" @click="$emit('hu')"><b>胡</b></button>
            <button class="action pass" data-action-role="danger" @click="$emit('pass')"><b>过</b></button>
          </template>
          <template v-else-if="actionPrompt?.type === 'rob' || actionPrompt?.type === 'hu'">
            <button class="action hu" data-action-role="major" @click="$emit('hu')"><b>胡</b></button>
            <button class="action pass" data-action-role="danger" @click="$emit('pass')"><b>过</b></button>
          </template>
          <template v-else-if="actionPrompt?.type === 'chi'">
            <button class="action primary" data-action-role="primary" @click="toggleChiPicker"><b>吃</b></button>
            <button class="action pass" data-action-role="danger" @click="$emit('pass')"><b>过</b></button>
          </template>
          <template v-else>
            <button v-if="userKongs.length" class="action primary" data-action-role="primary" @click="toggleKongPicker"><b>{{ kongPickerOpen ? '取消' : '杠' }}</b></button>
            <button v-if="userCanHu" class="action hu" data-action-role="major" @click="$emit('hu')"><b>胡</b></button>
          </template>
        </div>
        <div v-if="(isUserTurn || actionPrompt) && turnSeconds > 0" class="turn-timer" :class="{ 'prompt-timer': actionPrompt }"><span>{{ turnSeconds }}</span></div>
      </div>
    </div>

    <Transition name="modal">
      <div v-if="kongPickerOpen && userKongs.length" class="result-backdrop kong-picker-backdrop" role="dialog" aria-modal="true" aria-labelledby="kong-picker-title" @click.self="kongPickerOpen = false">
        <section class="result-card kong-picker-card"><h2 id="kong-picker-title">请选择想要杠的牌</h2><div class="kong-picker-tiles"><MahjongTile v-for="tile in userKongs" :key="tile" :tile="tile" :joker-tiles="jokerTiles" :wildcard-tiles="wildcardTiles" :joker-rank="jokerRankEnabled" :theme-name="themeName" class="kong-picker-tile" @choose="chooseKong(tile)" /></div></section>
      </div>
    </Transition>
    <Transition name="modal">
      <div v-if="chiPickerOpen && actionPrompt?.chiOptions?.length" class="result-backdrop kong-picker-backdrop" role="dialog" aria-modal="true" aria-labelledby="chi-picker-title" @click.self="chiPickerOpen = false">
        <section class="result-card kong-picker-card">
          <h2 id="chi-picker-title">请选择吃牌组合</h2>
          <div class="kong-picker-tiles chi-picker-options">
            <button v-for="(option, chiIndex) in actionPrompt.chiOptions" :key="chiIndex" class="chi-picker-option" @click="chooseChi(chiIndex)">
              <MahjongTile v-for="tile in option.tiles" :key="tile" :tile="tile" :joker-tiles="jokerTiles" :wildcard-tiles="wildcardTiles" :joker-rank="jokerRankEnabled" :theme-name="themeName" small disabled />
            </button>
          </div>
        </section>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.game-table-hud { display: contents; }
/* 吉安推精：各家博精倍数徽标（未博淡色，博了亮橙）。 */
.bojing-badge {
  position: absolute;
  z-index: 4;
  top: calc(100% + 4px);
  left: 50%;
  padding: 1px 8px 2px;
  border: 1px solid rgba(214, 196, 156, .28);
  border-radius: 999px;
  background: rgba(7, 17, 13, .82);
  color: #9fb3a7;
  font-size: 11px;
  font-weight: 700;
  line-height: 1.5;
  letter-spacing: .04em;
  white-space: nowrap;
  transform: translateX(-50%);
}
.bojing-badge.is-active {
  border-color: #ffb43c;
  background: linear-gradient(135deg, #7a2c0b, #d97816 62%, #a44a0a);
  color: #fff7e3;
  text-shadow: 0 1px 2px rgba(60, 20, 0, .8);
  box-shadow: 0 0 12px rgba(255, 150, 40, .45), 0 2px 6px rgba(0, 0, 0, .45);
}
/* 本家徽标挂在左下用户卡下方（不占据手牌与用户卡之间的高度）。 */
.user-identity > .user-bojing { top: calc(100% + 3px); }
/* 碰/吃/杠/胡提示时的出牌来源条：上家 · 玩家名 打出 [牌面] 五万 */
.claim-source {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
  padding: 4px 10px 4px 11px;
  border: 1px solid #f0b44a;
  border-radius: 999px;
  background: linear-gradient(135deg, rgba(70, 38, 8, .94), rgba(15, 28, 20, .94));
  color: #ffe7b3;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.2;
  white-space: nowrap;
  box-shadow: 0 0 0 2px rgba(240, 180, 74, .16), 0 4px 14px rgba(0, 0, 0, .5);
}
.claim-source-from { color: #ffd98a; }
.claim-source :deep(.mahjong-tile.small) { --tile-width: 24px; }
.claim-source b { color: #fff3cf; font-size: 13px; }
@container (max-width: 900px) or (max-height: 500px) {
  .bojing-badge { padding: 0 5px 1px; font-size: 9px; }
  .claim-source { gap: 4px; padding: 3px 7px; font-size: 10px; }
  .claim-source :deep(.mahjong-tile.small) { --tile-width: 20px; }
  .claim-source b { font-size: 11px; }
}
@media (hover: none) and (pointer: coarse) and (orientation: landscape),
       (orientation: landscape) and (max-width: 1024px) and (max-height: 460px) {
  .turn-action-row { position: relative; }
  /* 手机横屏：出牌来源条也浮到操作按钮上方，避免挤占按钮行宽度 */
  .claim-source { position: absolute; right: auto; bottom: calc(100% + 6px); left: 50%; width: max-content; transform: translateX(-50%); }
}

/* 吉安麻将翻精牌面（桌面左上角，对家头像在右上）：只显示正精、副精两张麻将牌 */
.flip-indicator {
  position: absolute;
  top: 50px;
  left: 18px;
  right: auto;
  z-index: 30;
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 5px 7px;
  border-radius: 10px;
  background: rgba(28, 20, 8, 0.72);
  border: 1px solid rgba(212, 175, 55, 0.6);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.4);
}

/* 移动端（窄屏/矮屏）：翻精牌面缩小为两张小牌，不遮挡任何座位 */
@media (hover: none) and (pointer: coarse) and (orientation: landscape),
       (orientation: landscape) and (max-width: 1024px) and (max-height: 460px) {
  .flip-indicator {
    top: calc(var(--safe-top) + var(--topbar-height) + var(--hud-gap));
    right: auto;
    left: calc(var(--safe-left) + 8px);
    box-sizing: border-box;
    min-width: 44px;
    min-height: 44px;
    max-width: calc(100cqw - var(--safe-left) - var(--safe-right) - 16px);
    gap: 3px;
    padding: 3px 5px;
    border-radius: 8px;
  }
  .flip-indicator > .mahjong-tile.small {
    --tile-width: clamp(20px, 5vw, 26px);
    top: 0;
  }
}

/* 平板（≥1024×768）：翻精牌面回到桌面常显位置与尺寸 */
@container (min-width: 1024px) and (min-height: 768px) {
  .flip-indicator {
    top: 50px;
    right: auto;
    left: 18px;
    min-width: 0;
    min-height: 0;
    max-width: none;
    gap: 5px;
    padding: 5px 7px;
    border-radius: 10px;
  }
  .flip-indicator > .mahjong-tile.small { --tile-width: clamp(22px, 2.3vw, 36px); }
}

.chi-picker-options { align-items: stretch; }
.chi-picker-option {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 10px 12px;
  border: 1px solid rgba(212, 175, 55, .5);
  border-radius: 10px;
  background: rgba(4, 39, 28, .92);
  cursor: pointer;
}
.chi-picker-option:hover,
.chi-picker-option:focus-visible {
  border-color: #f4cb63;
  background: rgba(13, 66, 45, .96);
  transform: translateY(-2px);
}
</style>
