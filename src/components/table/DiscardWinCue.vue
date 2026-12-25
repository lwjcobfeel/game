<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import MahjongTile from '../MahjongTile.vue'
import { discardWinSourceTag } from './tableHudHints'
import type { GamePlayer, TableActionEvent } from '../../game/core/contracts/types'
import type { TableThemeName } from './three/tableTheme'

// 点炮/抢杠胡时的「谁点的炮」动画层：从点炮者头像飞出一张炮牌沿弧线飞向赢家头像，
// 同时在点炮者头像旁给出「上家 · 永丰霉鱼 点炮」标签。只做视觉，不参与规则与输入。
const props = defineProps<{
  event: TableActionEvent | null
  players: readonly GamePlayer[]
  themeName: TableThemeName
}>()

interface SeatAnchor { x: number; y: number; size: number }
interface CueGeometry {
  from: SeatAnchor
  to: SeatAnchor
  path: string
  side: 'left' | 'right'
  tagX: number
  tagY: number
}

/** 相对本家索引 → 座位位置（0=本家左下，1=下家右，2=对家上，3=上家左），与 TableActionCue 一致。 */
const SEAT_POSITIONS = ['bottom', 'right', 'top', 'left'] as const

const root = ref<HTMLElement | null>(null)
const size = shallowRef({ width: 1, height: 1 })
const anchors = shallowRef<Record<number, SeatAnchor>>({})
let observer: ResizeObserver | undefined
let rafId = 0

const tag = computed(() => discardWinSourceTag(props.event, props.players))

const geometry = computed<CueGeometry | null>(() => {
  const cue = tag.value
  if (!cue) return null
  const from = anchors.value[cue.from]
  const to = anchors.value[cue.to]
  if (!from || !to) return null
  const dx = to.x - from.x
  const dy = to.y - from.y
  const lift = Math.min(140, Math.max(56, Math.abs(dx) * 0.22 + Math.abs(dy) * 0.1 + 40))
  const midX = from.x + dx * 0.5
  const midY = Math.max(26, Math.min(from.y, to.y) - lift)
  const path = `M ${from.x.toFixed(1)} ${from.y.toFixed(1)} Q ${midX.toFixed(1)} ${midY.toFixed(1)} ${to.x.toFixed(1)} ${to.y.toFixed(1)}`
  // 标签朝牌桌内侧（本家/上家在左缘 → 放右侧；下家/对家在右缘 → 放左侧），不挡头像和牌河。
  const side: 'left' | 'right' = cue.from === 0 || cue.from === 3 ? 'right' : 'left'
  const gap = Math.max(12, from.size * 0.16)
  return {
    from,
    to,
    path,
    side,
    tagX: side === 'right' ? from.x + from.size / 2 + gap : from.x - from.size / 2 - gap,
    tagY: from.y,
  }
})

function measure() {
  const layer = root.value
  if (!layer) return
  const rect = layer.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  const width = layer.clientWidth
  const height = layer.clientHeight
  if (!width || !height) return
  const scaleX = width / rect.width
  const scaleY = height / rect.height
  const host = layer.parentElement
  const next: Record<number, SeatAnchor> = {}
  for (let index = 0; index < SEAT_POSITIONS.length; index++) {
    const selector = index === 0
      ? '.user-identity .avatar'
      : `.player-seat.seat-${SEAT_POSITIONS[index]} .avatar`
    const avatar = host?.querySelector<HTMLElement>(selector)?.getBoundingClientRect()
    if (!avatar || !avatar.width) continue
    next[index] = {
      x: (avatar.left + avatar.width / 2 - rect.left) * scaleX,
      y: (avatar.top + avatar.height / 2 - rect.top) * scaleY,
      size: Math.max(avatar.width * scaleX, avatar.height * scaleY),
    }
  }
  size.value = { width, height }
  anchors.value = next
}

function scheduleMeasure() {
  if (rafId) cancelAnimationFrame(rafId)
  rafId = requestAnimationFrame(() => {
    rafId = 0
    measure()
  })
}

function onWindowResize() {
  scheduleMeasure()
}

// 事件到达时座位和 HUD 可能同一帧更新；等 DOM 后测量，再用下一帧兜底布局稳定。
watch(() => props.event?.id, async (id) => {
  if (id == null) return
  await nextTick()
  measure()
  scheduleMeasure()
}, { flush: 'post' })

onMounted(() => {
  const layer = root.value
  if (!layer) return
  measure()
  observer = new ResizeObserver(() => measure())
  observer.observe(layer)
  layer.parentElement?.querySelectorAll('[data-table-seat]').forEach(el => observer?.observe(el))
  window.addEventListener('resize', onWindowResize)
  if (tag.value) scheduleMeasure()
})

onBeforeUnmount(() => {
  observer?.disconnect()
  window.removeEventListener('resize', onWindowResize)
  if (rafId) cancelAnimationFrame(rafId)
})
</script>

<template>
  <div ref="root" class="discard-win-cues">
    <div
      v-if="tag && geometry" :key="event?.id ?? 0"
      class="discard-win-scene"
      data-testid="discard-win-cue"
      role="status"
      :aria-label="[tag.relation, tag.name, tag.label].filter(Boolean).join(' ')"
      :data-source-seat="tag.from"
      :data-winner-seat="tag.to"
      :data-discard-win-tile="tag.tile"
    >
      <svg class="discard-win-route" :viewBox="`0 0 ${size.width} ${size.height}`" aria-hidden="true">
        <path class="discard-win-route-glow" :d="geometry.path" pathLength="1" />
        <path class="discard-win-route-line" :d="geometry.path" pathLength="1" />
      </svg>
      <div
        class="discard-win-origin" aria-hidden="true"
        :style="{ left: `${geometry.from.x}px`, top: `${geometry.from.y}px`, '--avatar-size': `${geometry.from.size}px` }"
      ><i></i><i></i></div>
      <div
        class="discard-win-projectile" aria-hidden="true"
        :style="{ offsetPath: `path('${geometry.path}')` }"
      >
        <div class="discard-win-projectile-inner">
          <MahjongTile :tile="tag.tile" :theme-name="themeName" small disabled />
        </div>
      </div>
      <div
        class="discard-win-impact" aria-hidden="true"
        :style="{ left: `${geometry.to.x}px`, top: `${geometry.to.y}px`, '--avatar-size': `${geometry.to.size}px` }"
      >
        <i class="discard-win-impact-flash"></i>
        <i class="discard-win-impact-ring"></i>
      </div>
      <div
        class="discard-win-tag" :class="`side-${geometry.side}`"
        :style="{ left: `${geometry.tagX}px`, top: `${geometry.tagY}px` }"
      >
        <div class="discard-win-tag-inner">
          <span class="discard-win-tag-seat">{{ tag.relation }}</span>
          <span v-if="tag.name" class="discard-win-tag-name">{{ tag.name }}</span>
          <b>{{ tag.label }}</b>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.discard-win-cues {
  position: absolute;
  inset: 0;
  z-index: 58;
  overflow: hidden;
  pointer-events: none;
}
.discard-win-scene { position: absolute; inset: 0; }

/* 轨迹：从点炮者头像沿弧线划向赢家头像，橙金发光、画完后淡出。 */
.discard-win-route { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.discard-win-route path { fill: none; stroke-linecap: round; stroke-dasharray: 1 1; }
.discard-win-route-glow { stroke: #ff8a3a; stroke-width: 8; filter: blur(3px); animation: discard-win-route .62s ease-out .06s both; }
.discard-win-route-line { stroke: #ffe3a6; stroke-width: 2.2; animation: discard-win-route .62s ease-out .06s both; }

/* 起点：点炮者头像外扩的红橙冲击波。 */
.discard-win-origin { position: absolute; width: 0; height: 0; }
.discard-win-origin i {
  position: absolute;
  left: 0;
  top: 0;
  width: calc(var(--avatar-size) + 30px);
  height: calc(var(--avatar-size) + 30px);
  border: 3px solid #ff9b45;
  border-radius: 50%;
  box-shadow: 0 0 14px rgba(255, 130, 40, .82), inset 0 0 12px rgba(255, 160, 60, .48);
  transform: translate(-50%, -50%);
  opacity: 0;
  animation: discard-win-origin-ring .72s ease-out both;
}
.discard-win-origin i + i { border-color: #ffd27a; animation-delay: .16s; }

/* 飞行牌：点炮的那张牌沿路径飞向赢家。 */
.discard-win-projectile {
  position: absolute;
  left: 0;
  top: 0;
  offset-anchor: 50% 50%;
  offset-rotate: 0deg;
  opacity: 0;
  animation: discard-win-fly .64s cubic-bezier(.25, .7, .3, 1) .08s both;
}
.discard-win-projectile-inner {
  display: grid;
  place-items: center;
  filter: drop-shadow(0 0 9px #ffae45) drop-shadow(0 6px 6px rgba(0, 0, 0, .55));
  animation: discard-win-spin .64s linear .08s both;
}
.discard-win-projectile :deep(.mahjong-tile.small) { --tile-width: clamp(30px, 2.9vw, 44px); top: 0; }

/* 命中：赢家头像上的爆闪 + 光环。 */
.discard-win-impact { position: absolute; width: 0; height: 0; }
.discard-win-impact i { position: absolute; left: 0; top: 0; border-radius: 50%; transform: translate(-50%, -50%); opacity: 0; }
.discard-win-impact-flash {
  width: calc(var(--avatar-size) + 12px);
  height: calc(var(--avatar-size) + 12px);
  background: radial-gradient(circle, rgba(255, 242, 205, .95) 0 12%, rgba(255, 160, 60, .62) 36%, transparent 68%);
  animation: discard-win-impact-flash .58s ease-out .66s both;
}
.discard-win-impact-ring {
  width: calc(var(--avatar-size) + 38px);
  height: calc(var(--avatar-size) + 38px);
  border: 3px solid #ffe1a0;
  box-shadow: 0 0 18px rgba(255, 160, 60, .85);
  animation: discard-win-impact-ring .64s ease-out .66s both;
}

/* 来源标签：贴在点炮者头像旁，停约 1.6 秒后淡出。 */
.discard-win-tag {
  position: absolute;
  z-index: 2;
  opacity: 0;
  animation: discard-win-tag-life 1.95s ease-out .1s both;
}
.discard-win-tag.side-right { transform: translate(0, -50%); }
.discard-win-tag.side-left { transform: translate(-100%, -50%); }
.discard-win-tag-inner {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px 5px 11px;
  border: 1.5px solid #ffb24f;
  border-radius: 999px;
  background: linear-gradient(135deg, rgba(92, 26, 8, .96), rgba(38, 12, 6, .96) 55%, rgba(58, 18, 6, .96));
  box-shadow: 0 0 0 3px rgba(255, 138, 50, .16), 0 6px 18px rgba(0, 0, 0, .55);
  color: #ffe9bf;
  font-size: clamp(11px, 1.05vw, 15px);
  line-height: 1.2;
  white-space: nowrap;
  animation: discard-win-tag-pop .34s cubic-bezier(.18, .9, .28, 1.15) .1s both;
}
.discard-win-tag-seat { color: #ffcf8c; font-weight: 700; }
.discard-win-tag-name { color: #fff3d6; font-weight: 800; }
.discard-win-tag-inner b {
  padding: 1px 6px 2px;
  border-radius: 999px;
  background: linear-gradient(135deg, #ff8a2f, #e2421d);
  box-shadow: 0 0 10px rgba(255, 110, 40, .55);
  color: #fff8ea;
  font-weight: 900;
  letter-spacing: .08em;
}

@keyframes discard-win-route {
  0% { stroke-dashoffset: 1; opacity: 0; }
  14% { opacity: .92; }
  62% { stroke-dashoffset: 0; opacity: .8; }
  100% { stroke-dashoffset: 0; opacity: 0; }
}
@keyframes discard-win-origin-ring {
  0% { opacity: 0; scale: .55; }
  18% { opacity: 1; }
  100% { opacity: 0; scale: 1.45; }
}
@keyframes discard-win-fly {
  0% { offset-distance: 0%; opacity: 0; }
  10% { opacity: 1; }
  82% { opacity: 1; }
  100% { offset-distance: 100%; opacity: 0; }
}
@keyframes discard-win-spin {
  0% { scale: .7; rotate: -22deg; }
  30% { scale: 1.12; rotate: 6deg; }
  100% { scale: 1.02; rotate: 14deg; }
}
@keyframes discard-win-impact-flash {
  0% { opacity: 0; scale: .5; }
  24% { opacity: .95; }
  100% { opacity: 0; scale: 1.5; }
}
@keyframes discard-win-impact-ring {
  0% { opacity: 0; scale: .6; }
  22% { opacity: 1; }
  100% { opacity: 0; scale: 1.5; }
}
@keyframes discard-win-tag-life {
  0% { opacity: 0; }
  7% { opacity: 1; }
  86% { opacity: 1; }
  100% { opacity: 0; }
}
@keyframes discard-win-tag-pop {
  0% { scale: .55; translate: 0 18%; }
  60% { scale: 1.08; }
  100% { scale: 1; translate: 0 0; }
}

@container (max-width: 900px) or (max-height: 500px) {
  .discard-win-tag-inner { gap: 4px; padding: 3px 7px 3px 8px; border-width: 1px; font-size: 10.5px; }
  .discard-win-tag-inner b { padding: 0 4px 1px; }
  .discard-win-projectile :deep(.mahjong-tile.small) { --tile-width: 26px; }
}

@media (prefers-reduced-motion: reduce) {
  .discard-win-route,
  .discard-win-origin,
  .discard-win-projectile,
  .discard-win-impact { display: none; }
  .discard-win-tag { opacity: 1; animation: none; }
  .discard-win-tag-inner { animation: none; }
}
</style>
