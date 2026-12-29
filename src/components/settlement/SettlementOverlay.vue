<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import MahjongTile from '../MahjongTile.vue'
import { clampSettlementDragOffset } from './settlementDrag'
import { isHorseForSeat } from '../../game/core/rules/tiles'
import { defaultAvatarForSeat } from '../../game/core/presentation/avatar'
import { startingBalance } from '../../game/core/local/tableMoney'
import type { RoundResult } from '../../game/core/contracts/gamePort'
import type { GamePlayer, TileType } from '../../game/core/contracts/types'
import type { TableThemeName } from '../table/three/tableTheme'
import { displayImageSrc } from '../../game/core/presentation/imagePreload'
import {
  resolveRoundResultPresentation,
  type RoundResultPresentationKind,
} from '../../theme/themeEventPresentation'

type Standing = GamePlayer & { playerIndex: number; rank: number }

interface Props {
  result: RoundResult | null
  resultVisible: boolean
  matchFinished: boolean
  lastRound?: boolean
  dealer: number
  matchName: string
  standings: Standing[]
  jokerTiles?: TileType[]
  wildcardTiles?: TileType[]
  /** 吉安推精：精牌角标区分正/副 */
  jokerRank?: boolean
  themeName?: TableThemeName
  /** 单机金额模式：分数/输赢/余额按「元」显示，明细只展示倍数。 */
  moneyMode?: boolean
  /** 单机金额模式：本局结算后本家余额不足 1 元（已破产），只能回大厅重新开始。 */
  localBroke?: boolean
  /** 单机金额模式：破产后回大厅「重新开始」可恢复的金额（本轮起始资金，与对手同额）。 */
  restartBalance?: number
  /** 破产后「重新开始」会重开/降级到哪个赛区（赛区闯关提示）。 */
  brokeHint?: string
  /** 单机金额模式：已破产但总资产 ≥ 起始资金，可花起始资金重新入场（由玩家手动选择）。 */
  reentryAvailable?: boolean
  /** 重新入场前的总资产（存入 + 结算后余额，负余额照扣，元）。 */
  reentryTotal?: number
  /** 重新入场后的剩余存入（元）：总资产 − 起始资金。 */
  reentryBankedAfter?: number
  /** 单机金额模式的结算提示（如三家 AI 重新洗牌、通关一次）。 */
  settlementNotice?: string
  /** 「继续」按钮文案替换（决赛结束时改为「查看最终赛区排名」）。 */
  nextLabel?: string
}

const props = defineProps<Props>()
const emit = defineEmits<{
  'update:resultVisible': [value: boolean]
  nextRound: []
  returnToLobby: []
  reenter: []
  abandonReentry: []
}>()

/** 破产后回大厅「重新开始」可恢复的金额（本轮起始资金；没传时按默认底注算）。 */
const restartAmount = computed(() => {
  const value = Number(props.restartBalance)
  return Number.isFinite(value) && value > 0 ? Math.round(value) : startingBalance()
})

function onAvatarError(entry?: { avatar?: string; seat?: number; fallbackAvatar?: string }) {
  if (!entry) return
  const target = entry.fallbackAvatar ?? (entry.seat != null ? defaultAvatarForSeat(entry.seat) : '')
  if (target && entry.avatar !== target) entry.avatar = target
}

function displayedAvatar(entry?: { avatar?: string }) {
  if (!entry?.avatar) return ''
  // 结算名单每局重建：已物化的头像用本地 blob，避免每次重建都做一次协商校验（实测 0.5~1.9s）。
  return displayImageSrc(entry.avatar)
}

const resultKindLabCandidate = import.meta.env.DEV
  ? new URLSearchParams(window.location.search).get('resultKindLab') as RoundResultPresentationKind | null
  : null
const resultKindLabValues = new Set<RoundResultPresentationKind>([
  'draw', 'self-draw', 'discard', 'robbed-kong', 'tianhu', 'dihu',
])
const resultKindLab = ref(resultKindLabCandidate && resultKindLabValues.has(resultKindLabCandidate)
  ? resultKindLabCandidate
  : null)
const finalRankingLab = ref(import.meta.env.DEV && new URLSearchParams(window.location.search).has('finalRankLab'))
const titleId = useId()
const settledRound = shallowRef<{ result: RoundResult; dealer: number } | null>(null)
const roundResult = computed(() => settledRound.value?.result ?? null)
const settledDealer = computed(() => settledRound.value?.dealer ?? props.dealer)
const roundKey = computed(() => {
  const result = roundResult.value
  return result?.presentationKey ?? (result?.roundLabel ? `${result.roundLabel}:${result.honba ?? 0}` : result)
})
const rankingRequested = ref(false)
const showRanking = computed(() => finalRankingLab.value
  || (props.matchFinished && (rankingRequested.value || !roundResult.value)))
const isLastRound = computed(() => props.lastRound || props.matchFinished)
const restoredSettlement = ref(false)
let trackedResultWasOpened = false

watch([() => props.result, () => props.matchFinished], ([result, finished]) => {
  if (result && result !== settledRound.value?.result) {
    // 场末引擎可能已轮庄，买马和庄家标记仍使用该局的座位。
    settledRound.value = { result, dealer: finished ? settledDealer.value : props.dealer }
  } else if (!result && !finished) {
    settledRound.value = null
  }
}, { immediate: true })

watch([roundKey, () => props.resultVisible, showRanking], ([key, visible, ranking], [previousKey]) => {
  if (key !== previousKey) {
    rankingRequested.value = false
    trackedResultWasOpened = false
    restoredSettlement.value = false
  }
  if (!key || !visible || ranking) return
  restoredSettlement.value = trackedResultWasOpened
  trackedResultWasOpened = true
}, { immediate: true })

function continueFromRound() {
  if (props.localBroke) {
    emit('returnToLobby')
    return
  }
  if (isLastRound.value) rankingRequested.value = true
  if (!props.matchFinished) emit('nextRound')
}

const totalWonText = computed(() => {
  const amount = roundResult.value?.totalWon ?? (roundResult.value?.points ?? 0) * 3
  return props.moneyMode ? `+${amount} 元` : `+${amount} 分`
})

/** 顶栏赢家拆账：胡牌（牌）+ 精（精分）= 本局总金额（与逐家明细同一套 scoreBreakdown）。 */
const winnerBreakdown = computed(() => {
  const result = roundResult.value
  if (!result || result.draw) return null
  const winnerIndex = result.winnerIndex ?? result.scoreChanges?.find((entry) => entry.delta > 0)?.playerIndex
  if (winnerIndex == null) return null
  const entry = result.scoreBreakdown?.find((item) => item.playerIndex === winnerIndex)
  if (!entry) return null
  const card = Math.round(Number.isFinite(entry.cardDelta) ? entry.cardDelta : 0)
  const jing = Math.round(Number.isFinite(entry.jingDelta) ? entry.jingDelta : 0)
  return { card, jing, total: card + jing }
})
const amountUnit = computed(() => (props.moneyMode ? ' 元' : ' 分'))
function formatAmount(value: number): string {
  const rounded = Math.round(Number.isFinite(value) ? value : 0)
  return `${rounded > 0 ? '+' : ''}${rounded}${amountUnit.value}`
}
function amountTone(value: number): 'positive' | 'negative' | 'zero' {
  return value > 0 ? 'positive' : value < 0 ? 'negative' : 'zero'
}
/** 精相关明细（博精 / 精分 / 冲关 / 霸王精 / 杠精）单独着色，突出精的倍数。 */
function isJingDetail(label: string): boolean {
  return /精|冲关/.test(label)
}

/** 吉安推精：各家「牌（胡牌）/ 精（精分）」拆分明细，逐家注明精出多少、牌出多少。 */
const breakdownView = computed(() => {
  const map = new Map<number, {
    card: string
    jing: string
    cardTone: 'positive' | 'negative' | 'zero'
    jingTone: 'positive' | 'negative' | 'zero'
    tiles: string
    tags: string[]
  }>()
  const toneOf = (value: number): 'positive' | 'negative' | 'zero' => (
    value > 0 ? 'positive' : value < 0 ? 'negative' : 'zero'
  )
  const amountOf = (value: number) => {
    const rounded = Math.round(Number.isFinite(value) ? value : 0)
    const sign = rounded > 0 ? '+' : ''
    return props.moneyMode ? `${sign}${rounded} 元` : `${sign}${rounded}`
  }
  for (const entry of roundResult.value?.scoreBreakdown ?? []) {
    const { jing } = entry
    const tags: string[] = []
    if (jing.chongGuan) tags.push('冲关')
    if (jing.soleHolder) tags.push('霸王')
    if (jing.gangJingPerPayer > 0) tags.push(`杠精${jing.gangJingLabels.join('、')}`)
    map.set(entry.playerIndex, {
      card: amountOf(entry.cardDelta),
      jing: amountOf(entry.jingDelta),
      cardTone: toneOf(entry.cardDelta),
      jingTone: toneOf(entry.jingDelta),
      tiles: jing.mainCount || jing.viceCount
        ? `正精${jing.mainCount} 副精${jing.viceCount}`
        : '无精',
      tags,
    })
  }
  return map
})

type ResultKindLabWindow = Window & {
  __setRoundResultKindLab?: (kind: RoundResultPresentationKind | null) => void
  __setFinalRankingLab?: (active: boolean) => void
}
const resultKindLabWindow = window as ResultKindLabWindow
const setRoundResultKindLab = (kind: RoundResultPresentationKind | null) => {
  resultKindLab.value = kind && resultKindLabValues.has(kind) ? kind : null
}
if (import.meta.env.DEV) resultKindLabWindow.__setRoundResultKindLab = setRoundResultKindLab
const setFinalRankingLab = (active: boolean) => { finalRankingLab.value = Boolean(active) }
if (import.meta.env.DEV) resultKindLabWindow.__setFinalRankingLab = setFinalRankingLab
onBeforeUnmount(() => {
  window.removeEventListener('resize', reclampDragOffset)
  if (resultKindLabWindow.__setRoundResultKindLab === setRoundResultKindLab) {
    delete resultKindLabWindow.__setRoundResultKindLab
  }
  if (resultKindLabWindow.__setFinalRankingLab === setFinalRankingLab) {
    delete resultKindLabWindow.__setFinalRankingLab
  }
})
const resultPresentation = computed(() => {
  if (!resultKindLab.value) return resolveRoundResultPresentation(roundResult.value)
  return resultKindLab.value === 'draw'
    ? resolveRoundResultPresentation({ draw: true })
    : resolveRoundResultPresentation({ winType: resultKindLab.value })
})

/** 点炮/地胡的放铳者名字（相对本家座位索引 → 结算名单）；自摸/抢杠/流局为空。 */
const discardSourceName = computed(() => {
  const result = roundResult.value
  if (!result || resultKindLab.value) return ''
  if (result.winType === 'self-draw' || result.winType === 'robbed-kong' || result.winType === 'tianhu') return ''
  const from = result.sourceFrom
  if (typeof from !== 'number' || !Number.isInteger(from)) return ''
  return result.scoreChanges?.find((entry) => entry.playerIndex === from)?.name ?? ''
})

/** 胡牌者相对庄家的座位：0=庄家(A) / 1=下家(B) / 2=对家(C) / 3=上家(D)。 */
const relativeSeat = computed<0 | 1 | 2 | 3>(() => {
  const winner = roundResult.value?.winnerIndex
  if (winner == null) return 0
  return ((winner - settledDealer.value + 4) % 4) as 0 | 1 | 2 | 3
})

// ── 结算框拖动：按住卡片（按钮等交互控件除外）可拖开，查看被挡住的其他几家手牌 ──
const settlementCard = ref<HTMLElement | null>(null)
const dragOffset = ref({ x: 0, y: 0 })
const dragging = ref(false)
const cardStyle = computed(() => {
  const { x, y } = dragOffset.value
  return x || y ? { transform: `translate3d(${x}px, ${y}px, 0)` } : undefined
})
let dragState: {
  pointerId: number
  startX: number
  startY: number
  originX: number
  originY: number
  moved: boolean
} | null = null

function clampDragOffset(x: number, y: number) {
  const card = settlementCard.value
  const backdrop = card?.parentElement
  if (!card || !backdrop) return { x, y }
  const container = backdrop.getBoundingClientRect()
  const rect = card.getBoundingClientRect()
  if (!(container.width > 0) || !(container.height > 0) || !(rect.width > 0) || !(rect.height > 0)) return { x, y }
  // getBoundingClientRect 已包含当前位移，先还原卡片居中时的基础矩形。
  const dx = dragOffset.value.x
  const dy = dragOffset.value.y
  return clampSettlementDragOffset(x, y, {
    container: { left: container.left, top: container.top, right: container.right, bottom: container.bottom },
    card: { left: rect.left - dx, top: rect.top - dy, right: rect.right - dx, bottom: rect.bottom - dy },
  })
}

function resetSettlementDrag() {
  dragState = null
  dragging.value = false
  dragOffset.value = { x: 0, y: 0 }
}

function onDragPointerDown(event: PointerEvent) {
  if (event.button !== 0) return
  const card = settlementCard.value
  if (!card) return
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('button, a, input, select, textarea, [data-settlement-no-drag]')) return
  // 触屏只在标题区启动拖动，卡片内容区保留上下滚动查看明细。
  if (event.pointerType === 'touch' && !target?.closest('.settlement-drag-handle')) return
  // 避免从卡片文字/空白处按下时触发文字选区。
  event.preventDefault()
  dragState = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    originX: dragOffset.value.x,
    originY: dragOffset.value.y,
    moved: false,
  }
  card.setPointerCapture?.(event.pointerId)
}

function onDragPointerMove(event: PointerEvent) {
  const state = dragState
  if (!state || state.pointerId !== event.pointerId) return
  const dx = event.clientX - state.startX
  const dy = event.clientY - state.startY
  if (!state.moved) {
    if (dx * dx + dy * dy < 16) return
    state.moved = true
    dragging.value = true
  }
  event.preventDefault()
  dragOffset.value = clampDragOffset(state.originX + dx, state.originY + dy)
}

function onDragEnd(event: PointerEvent) {
  const state = dragState
  if (!state || state.pointerId !== event.pointerId) return
  dragState = null
  dragging.value = false
  const card = settlementCard.value
  if (card?.hasPointerCapture?.(event.pointerId)) card.releasePointerCapture(event.pointerId)
}

function reclampDragOffset() {
  if (dragState) return
  if (!dragOffset.value.x && !dragOffset.value.y) return
  dragOffset.value = clampDragOffset(dragOffset.value.x, dragOffset.value.y)
}

onMounted(() => window.addEventListener('resize', reclampDragOffset))

// 换了一局结算、切到最终排名、或关闭后重开结算时，回到默认居中位置。
watch([roundKey, showRanking, () => props.resultVisible], ([key, ranking, visible], [prevKey, prevRanking, prevVisible]) => {
  if (key !== prevKey || ranking !== prevRanking || (!visible && prevVisible)) resetSettlementDrag()
})
</script>

<template>
  <Transition name="modal" mode="out-in">
    <div
      v-if="roundResult && resultVisible && !showRanking"
      key="round"
      class="result-backdrop round-settlement"
      :class="[`result-${resultPresentation.kind}`, { 'is-restored': restoredSettlement }]"
      :data-result-kind="resultPresentation.kind"
      :data-result-strength="resultPresentation.strength"
      :data-result-source="resultKindLab ? 'lab' : 'game'"
      :data-settlement-state="restoredSettlement ? 'restored' : 'entering'"
    >
      <section
        ref="settlementCard"
        class="result-card settlement-card"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        :class="[`result-${resultPresentation.kind}`, { 'money-mode': moneyMode, 'is-dragging': dragging }]"
        :style="cardStyle"
        :data-result-kind="resultPresentation.kind"
        :data-result-strength="resultPresentation.strength"
        :data-result-source="resultKindLab ? 'lab' : 'game'"
        @pointerdown="onDragPointerDown"
        @pointermove="onDragPointerMove"
        @pointerup="onDragEnd"
        @pointercancel="onDragEnd"
      >
        <h2
          :id="titleId"
          class="settlement-drag-handle"
          title="按住拖动结算框，可查看被挡住的牌桌"
        >{{ roundResult.roundLabel }} · {{ resultPresentation.label }}</h2>
        <p v-if="discardSourceName" class="settlement-discard-source" data-testid="settlement-discard-source">{{ discardSourceName }} 点炮</p>
        <div v-if="resultPresentation.kind !== 'draw'" class="score-total" data-testid="score-total">
          <template v-if="winnerBreakdown">
            <span class="total-cell"><small>胡牌</small><b :class="amountTone(winnerBreakdown.card)">{{ formatAmount(winnerBreakdown.card) }}</b></span>
            <span class="total-cell"><small>精</small><b :class="amountTone(winnerBreakdown.jing)">{{ formatAmount(winnerBreakdown.jing) }}</b></span>
            <span class="total-cell total-sum"><small>本局总金额</small><strong :class="amountTone(winnerBreakdown.total)">{{ formatAmount(winnerBreakdown.total) }}</strong></span>
          </template>
          <template v-else>
            <span>本局总金额</span><strong>{{ totalWonText }}</strong>
          </template>
        </div>
        <div v-if="resultPresentation.kind !== 'draw' && roundResult.details?.length" class="score-details">
          <span
            v-for="detail in roundResult.details"
            :key="detail.label"
            :class="{ 'detail-jing': isJingDetail(detail.label) }"
            :data-detail-kind="isJingDetail(detail.label) ? 'jing' : 'hand'"
          >
            {{ detail.label }}
            <b v-if="detail.points != null && !moneyMode">+{{ detail.points }} 分</b>
            <b v-else-if="detail.multiplier != null">×{{ detail.multiplier }}</b>
          </span>
        </div>
        <div v-if="resultPresentation.kind !== 'draw' && roundResult.horses?.length" class="horse-area">
          <div>
            <MahjongTile v-for="(tile, index) in roundResult.horses" :key="index" :tile="tile" :joker-tiles="jokerTiles" :wildcard-tiles="wildcardTiles" :joker-rank="jokerRank" :theme-name="themeName" :class="{ 'horse-hit': isHorseForSeat(tile, relativeSeat) }" small disabled />
          </div>
        </div>
        <div class="round-rankings">
          <article
            v-for="(entry, entryIndex) in roundResult.scoreChanges"
            :key="entry.playerIndex"
            :class="{ winner: entry.playerIndex === roundResult.winnerIndex, 'is-capped': roundResult.winCappedPlayerIndexes?.includes(entry.playerIndex) }"
          >
            <strong class="rank-number">{{ entry.rank }}<small>位</small></strong>
            <img :src="displayedAvatar(entry)" :alt="`${entry.name}头像`" @error="onAvatarError(entry)" />
            <span class="player-line">
              <span class="player-name">{{ entry.name }}</span>
              <i v-if="entry.playerIndex === settledDealer" class="mark dealer">庄</i>
              <i v-if="roundResult.draw && roundResult.tenpai?.includes(entry.playerIndex)" class="mark tenpai">听</i>
              <i
                v-if="roundResult.winCappedPlayerIndexes?.includes(entry.playerIndex)"
                class="capped-stamp"
                :style="{ '--stamp-delay': `${240 + entryIndex * 85}ms` }"
                title="胡牌应付超过封顶，按每家最多出 300 元结算"
              >爆</i>
            </span>
            <em :class="{ positive: entry.delta > 0, negative: entry.delta < 0 }">{{ entry.delta > 0 ? '+' : '' }}{{ entry.delta }}{{ moneyMode ? ' 元' : '' }}</em>
            <b>{{ entry.score }}{{ moneyMode ? ' 元' : '' }}</b>
            <span v-if="breakdownView.get(entry.playerIndex)" class="score-split" data-testid="score-split">
              <span class="split-item">牌 <b :class="breakdownView.get(entry.playerIndex)!.cardTone">{{ breakdownView.get(entry.playerIndex)!.card }}</b></span>
              <span class="split-item">精 <b :class="breakdownView.get(entry.playerIndex)!.jingTone">{{ breakdownView.get(entry.playerIndex)!.jing }}</b></span>
              <span class="split-jing">
                {{ breakdownView.get(entry.playerIndex)!.tiles }}<template v-for="tag in breakdownView.get(entry.playerIndex)!.tags" :key="tag"> · {{ tag }}</template>
              </span>
            </span>
          </article>
        </div>
        <p v-if="localBroke" class="settlement-broke" role="status" data-testid="settlement-broke">
          <template v-if="reentryAvailable">
            余额不足 1 元，已破产。当前总资产 {{ reentryTotal }} 元 ≥ {{ restartAmount }} 元：可消耗 {{ restartAmount }} 元重新入场（余额 {{ restartAmount }} 元，剩余存入 {{ reentryBankedAfter }} 元）；放弃则判定淘汰，按现行破产规则处理（吉安强制重开 / 其余赛区降一级，新赛季按 {{ restartAmount }} 元重新发放，存入清零）。
          </template>
          <template v-else>{{ brokeHint || `余额不足 1 元，已破产。回大厅点「重新开始」可恢复 ${restartAmount} 元。` }}</template>
        </p>
        <p v-else-if="settlementNotice" class="settlement-notice" role="status" data-testid="settlement-notice">{{ settlementNotice }}</p>
        <div class="settlement-footer">
          <div class="result-actions" :class="{ 'reentry-actions': localBroke && reentryAvailable }">
            <button class="secondary" @click="$emit('update:resultVisible', false)">查看牌桌</button>
            <template v-if="localBroke && reentryAvailable">
              <button class="secondary" data-testid="settlement-abandon-reentry" @click="$emit('abandonReentry')">放弃并淘汰</button>
              <button data-testid="settlement-reenter" @click="$emit('reenter')">消耗 {{ restartAmount }} 元重新入场</button>
            </template>
            <button v-else-if="localBroke" data-testid="settlement-back-lobby" @click="$emit('returnToLobby')">返回大厅</button>
            <template v-else>
              <!-- 单机打完一局可直接退出回大厅；未打完的进度已存好，大厅点「开始游戏」会直接继续上次对局。 -->
              <button
                class="secondary settlement-exit"
                data-testid="settlement-exit"
                title="退出回大厅，未打完的进度会自动保存"
                @click="$emit('returnToLobby')"
              >退出</button>
              <button @click="continueFromRound" data-testid="settlement-continue">
                <template v-if="isLastRound">查看最终排名</template>
                <template v-else>{{ nextLabel || '继续' }}</template>
              </button>
            </template>
          </div>
          <p class="result-disclaimer-note">游戏结果禁止用于赌博行为</p>
        </div>
      </section>
    </div>
    <div v-else-if="showRanking && (resultVisible || !roundResult || finalRankingLab)" key="ranking" class="result-backdrop final-backdrop" data-result-kind="final" data-result-strength="climax">
      <section class="final-board" role="dialog" aria-modal="true" :aria-labelledby="titleId"
        data-result-kind="final" data-result-strength="climax" :data-result-source="finalRankingLab ? 'lab' : 'game'">
        <p>{{ matchName }} · 对局结束</p>
        <h2 :id="titleId">最终排名</h2>
        <div class="final-ranking-panel">
          <div class="final-rankings">
            <article v-for="entry in standings" :key="entry.playerIndex" :class="[`rank-${entry.rank}`, { self: entry.playerIndex === 0 }]">
              <div class="final-rank"><b>{{ entry.rank }}</b><span>位</span></div>
              <img :src="displayedAvatar(entry)" :alt="`${entry.name}头像`" @error="onAvatarError(entry)" />
              <div class="final-name">
                <strong>{{ entry.name }}</strong>
                <small v-if="entry.playerIndex === 0">你</small>
              </div>
              <em>{{ entry.score }}{{ moneyMode ? ' 元' : '' }}</em>
            </article>
          </div>
        </div>
        <div class="final-footer">
          <button v-if="roundResult && !finalRankingLab" type="button" @click="rankingRequested = false">查看本局结算</button>
          <button type="button" @click="$emit('returnToLobby')">返回大厅</button>
          <p class="result-disclaimer-note">游戏结果禁止用于赌博行为</p>
        </div>
      </section>
    </div>
  </Transition>

  <button v-if="roundResult && !resultVisible && !finalRankingLab" class="result-reopen" @click="$emit('update:resultVisible', true)">
    {{ showRanking ? '查看最终排名' : '查看结算' }}
  </button>
  <button
    v-if="roundResult && !resultVisible && !finalRankingLab"
    class="result-reopen exit"
    data-testid="settlement-exit-reopen"
    title="退出回大厅，未打完的进度会自动保存"
    @click="$emit('returnToLobby')"
  >退出</button>
</template>

<style scoped>
/* 结算框可拖动查看被挡住的牌桌：按住标题或卡片空白处拖动（按钮等交互控件不触发）。 */
.settlement-card { cursor: grab; }
.settlement-card.is-dragging,
.settlement-card.is-dragging * { cursor: grabbing; }
.settlement-card.is-dragging { user-select: none; }
.settlement-drag-handle { touch-action: none; }
@media (hover: none) and (pointer: coarse) {
  .settlement-card { cursor: default; }
}
/* 点炮/地胡：标题下一行标出放铳者。 */
.settlement-discard-source {
  margin: -9px 0 10px;
  color: #ffcf9a;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: .06em;
  line-height: 1.3;
  text-align: center;
}
.settlement-broke,
.settlement-notice {
  margin: 10px auto 0;
  padding: 8px 12px;
  border-radius: 6px;
  font-size: 12px;
  line-height: 1.5;
  letter-spacing: .02em;
  text-align: center;
}
.settlement-broke {
  border: 1px solid rgba(224, 138, 106, .6);
  background: rgba(120, 42, 26, .32);
  color: #ffb896;
  font-weight: 700;
}
.result-actions.reentry-actions { flex-wrap: wrap; }
.settlement-notice {
  border: 1px solid rgba(121, 201, 150, .55);
  background: rgba(20, 72, 48, .45);
  color: #b9e6c6;
  font-weight: 700;
}
/* 查看牌桌后仍能直接退出回大厅（与「查看结算」并排，位于其左侧）。 */
.result-reopen.exit {
  right: calc(4% + 170px);
  border-color: rgba(213, 184, 112, .5);
  background: rgba(8, 28, 20, .88);
  color: #e5d5ad;
}
/* 金额模式：分数带「元」后缀，给右侧两列留足宽度并禁止换行，避免「4968 元」折成两行。 */
.settlement-card.money-mode .round-rankings article {
  grid-template-columns: clamp(34px, 4vw, 42px) clamp(34px, 3.8vw, 40px) minmax(0, 1fr) clamp(52px, 5.4vw, 62px) clamp(68px, 7vw, 84px);
}
.settlement-card.money-mode .round-rankings em,
.settlement-card.money-mode .round-rankings article > b {
  white-space: nowrap;
}
.settlement-card.money-mode .round-rankings em { font-size: clamp(11px, 1.05vw, 13px); }
.settlement-card.money-mode .round-rankings article > b { font-size: clamp(14px, 1.3vw, 19px); }
/* 吉安推精：每家行下的「牌 / 精」分项，占满整行并在窄屏自动换行。 */
.score-split {
  grid-column: 1 / -1;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 1px 9px;
  min-width: 0;
  margin-top: -2px;
  overflow: visible;
  color: #aebccb;
  font-size: clamp(10px, .95vw, 12px);
  font-weight: 600;
  line-height: 1.35;
  letter-spacing: .01em;
  white-space: normal;
  text-overflow: clip;
}
.score-split .split-item {
  color: #b7c5d3;
  font-weight: 600;
  white-space: nowrap;
  overflow: visible;
  text-overflow: clip;
}
.score-split .split-item b { margin-left: 1px; font-weight: 800; color: #e7edf4; }
.score-split .split-item b.positive { color: #6fe576; }
.score-split .split-item b.negative { color: #ff7a80; }
.score-split .split-item b.zero { color: #9aa9b8; }
.score-split .split-jing { color: #d2bd8a; font-weight: 600; white-space: nowrap; overflow: visible; text-overflow: clip; }
</style>
