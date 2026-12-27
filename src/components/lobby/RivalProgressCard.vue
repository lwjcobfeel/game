<script setup lang="ts">
import { computed } from 'vue'
import { startingBalance, type RivalProgress } from '../../game/core/local/tableMoney'
import { type RivalWallItem } from '../../game/core/local/rivalProfiles'

interface RivalSeatView {
  name: string
  avatar?: string
  balance: number
  /** 累计存入（元）：换人时超过起始资金的余额自动存入，低于时可用于回补桌上差额 */
  banked?: number
  /** 本赛季当前对手出场局数（排名按场均净收益算） */
  rounds?: number
}

const props = defineProps<{
  /** 当前在座的对手（有未打完存档时才有；未开局 / 破产后为空） */
  rivals?: RivalSeatView[]
  progress?: RivalProgress | null
  /** 本轮对手头像墙：在座 / 已击败 / 未上场 */
  wall?: RivalWallItem[]
  /** 本轮每人（本家与对手）上场时带的钱（元） */
  aiInitialBalance?: number
  /** 第几轮闯关（通关次数 + 1） */
  cycle?: number
}>()

const seats = computed(() => props.rivals ?? [])
const view = computed<RivalProgress>(() => props.progress ?? {
  total: 12, active: 0, fielded: 0, defeated: 0, remaining: 10,
})
const percent = computed(() => (
  view.value.total > 0 ? Math.min(100, Math.round(view.value.defeated / view.value.total * 100)) : 0
))
const aiBalance = computed(() => (Number.isFinite(Number(props.aiInitialBalance)) && Number(props.aiInitialBalance) > 0
  ? Math.round(Number(props.aiInitialBalance))
  : '—'))
const cycleNo = computed(() => Math.max(1, Math.floor(Number(props.cycle) || 1)))
const hasWall = computed(() => Boolean(props.wall && props.wall.length))
/** 座位总资产 = 桌上余额 + 存入（排名按 场均净收益 =（总资产 − 起始资金）÷ 出场局数 计算）。 */
function seatTotal(seat: RivalSeatView): number {
  return Math.max(0, Math.round(Number(seat.balance) || 0)) + Math.max(0, Math.round(Number(seat.banked) || 0))
}
/** 座位场均净收益：净收益 ÷ 出场局数（0 局按 1 局算），显示保留 1 位小数、正数带 + 号。 */
function seatAverageText(seat: RivalSeatView): string {
  const rounds = Math.max(1, Math.floor(Number(seat.rounds) || 0))
  const value = (seatTotal(seat) - startingBalance()) / rounds
  const rounded = Math.round(value * 10) / 10
  if (rounded === 0) return '0.0'
  return rounded > 0 ? `+${rounded.toFixed(1)}` : rounded.toFixed(1)
}
</script>

<template>
  <section class="rival-card" data-testid="rival-progress" aria-label="对手情况与通关进度">
    <header class="rival-head">
      <span class="rival-title">对手墙<em class="rival-cycle" data-testid="rival-cycle">第 {{ cycleNo }} 季</em></span>
      <span class="rival-remaining" data-testid="rival-remaining">还差 <b>{{ view.remaining }}</b> 个对手 · 进入终局结算</span>
      <div class="rival-head-right">
        <span class="rival-defeated" data-testid="rival-defeated">已击败 {{ view.defeated }} / {{ view.total }}</span>
        <div
          class="rival-bar"
          role="progressbar"
          aria-label="通关进度"
          :aria-valuemin="0"
          :aria-valuemax="view.total"
          :aria-valuenow="view.defeated"
        ><i :style="{ width: `${percent}%` }"></i></div>
      </div>
    </header>

    <ul v-if="seats.length" class="rival-seats" data-testid="rival-seats">
      <li
        v-for="seat in seats"
        :key="seat.name"
        class="rival-seat"
        data-testid="rival-seat"
        :title="`${seat.name}：桌上余额 ${Math.max(0, Math.round(Number(seat.balance) || 0))} 元 · 存入 ${seat.banked ?? 0} 元 · 总资产 ${seatTotal(seat)} 元 · 出场 ${seat.rounds ?? 0} 局 · 场均净收益 ${seatAverageText(seat)} 元/局`"
      >
        <span class="rival-seat-main">
          <img v-if="seat.avatar" class="rival-avatar" :src="seat.avatar" alt="" aria-hidden="true">
          <span class="rival-seat-copy">
            <small>{{ seat.name }}</small>
            <strong :class="{ broke: seat.balance < 1 }">{{ seat.balance < 1 ? '已破产' : `${seat.balance} 元` }}</strong>
          </span>
        </span>
        <em class="rival-record" data-testid="rival-seat-record">场均 {{ seatAverageText(seat) }} 元/局 · 出场 {{ seat.rounds ?? 0 }} 局</em>
      </li>
    </ul>
    <p v-else-if="!hasWall" class="rival-empty">还没开局 · 本轮 {{ view.total }} 位对手从温和到凶悍依次上场，每人带 {{ aiBalance }} 元</p>

    <ol v-if="hasWall" class="rival-wall" data-testid="rival-wall" aria-label="本轮对手">
      <li
        v-for="item in wall"
        :key="item.name"
        class="rival-wall-item"
        :class="item.state"
        :title="`${item.name}${item.state === 'defeated' ? '（已击败）' : item.state === 'active' ? '（在座）' : ''}`"
        :data-testid="`rival-wall-${item.name}`"
      >
        <img v-if="item.avatar" :src="item.avatar" alt="" aria-hidden="true">
        <small>{{ item.name }}</small>
      </li>
    </ol>

    <div class="rival-foot">
      <p class="rival-tip rival-tip-lead">{{ view.total }} 位对手从温和到凶悍依次上场</p>
      <p class="rival-tip">换人时高于 {{ aiBalance }} 存入 · 低于用存入补足 · 最后按场均净收益排名</p>
    </div>
  </section>
</template>

<style scoped>
/* 大厅单卡下段：一行标题+剩余目标+进度条，一排 12 位对手头像墙，底部两行提示。 */
.rival-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  text-align: left;
}
.rival-head {
  display: flex;
  align-items: center;
  gap: 16px;
  min-width: 0;
}
.rival-title {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #efe2c2;
  font: 700 15px "Noto Serif SC", "Microsoft YaHei", serif;
  letter-spacing: .1em;
  white-space: nowrap;
}
.rival-cycle {
  padding: 1px 8px;
  border: 1px solid rgba(213, 171, 84, .34);
  border-radius: 999px;
  color: #d9b96a;
  font: 700 11px "Microsoft YaHei", sans-serif;
  font-style: normal;
  letter-spacing: 0;
  line-height: 1.5;
}
.rival-remaining {
  color: #c9b06a;
  font: 600 12px "Microsoft YaHei", sans-serif;
  letter-spacing: .02em;
  white-space: nowrap;
}
.rival-remaining b {
  margin: 0 3px;
  color: #ffd873;
  font: 900 22px/1 "Noto Serif SC", "Microsoft YaHei", serif;
  font-variant-numeric: tabular-nums;
}
.rival-head-right {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-left: auto;
  flex: 0 0 auto;
}
.rival-defeated {
  color: #c3d0c5;
  font-size: 11.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.rival-bar {
  flex: 0 0 auto;
  width: 190px;
  height: 7px;
  overflow: hidden;
  border-radius: 99px;
  background: rgba(2, 14, 10, .66);
  box-shadow: inset 0 1px 2px rgba(0, 0, 0, .4);
}
.rival-bar i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, #b98737, #f4cc6a);
  transition: width .25s ease;
}

.rival-seats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin: 11px 0 0;
  padding: 0;
  list-style: none;
}
.rival-seat {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 0;
  padding: 8px 10px 7px;
  border: 1px solid rgba(213, 171, 84, .16);
  border-radius: 10px;
  background: rgba(2, 14, 10, .5);
}
.rival-seat-main {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  max-width: 100%;
  min-width: 0;
}
.rival-avatar {
  flex: 0 0 auto;
  width: 34px;
  height: 34px;
  border: 1px solid rgba(213, 171, 84, .42);
  border-radius: 50%;
  background: #0a2018;
  object-fit: cover;
}
.rival-seat-copy { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.rival-seat-copy small {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  color: #cbd7ce;
  font-size: 12px;
  line-height: 1.25;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rival-seat-copy strong {
  color: #ffe6a5;
  font-size: 16px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
  white-space: nowrap;
}
.rival-seat-copy strong.broke { color: #f0a585; }
.rival-record {
  width: 100%;
  overflow: hidden;
  padding-top: 5px;
  border-top: 1px solid rgba(255, 255, 255, .07);
  color: #d0b471;
  font-size: 10.5px;
  font-style: normal;
  font-weight: 700;
  line-height: 1.25;
  text-align: center;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.rival-empty {
  margin: 10px 0 0;
  padding: 10px 12px;
  border: 1px dashed rgba(213, 171, 84, .22);
  border-radius: 9px;
  color: #a9bcae;
  font-size: 12px;
  line-height: 1.5;
}

.rival-wall {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 4px;
  margin: 11px 0 0;
  padding: 0;
  list-style: none;
}
.rival-wall-item {
  display: flex;
  flex: 1 1 calc(100% / 12 - 4px);
  flex-direction: column;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
.rival-wall-item img {
  width: 50px;
  height: 50px;
  border: 1px solid rgba(213, 171, 84, .5);
  border-radius: 50%;
  background: #0a2018;
  object-fit: cover;
  box-shadow: 0 4px 12px rgba(0, 0, 0, .3);
}
.rival-wall-item small {
  max-width: 100%;
  overflow: hidden;
  color: #a9bcaf;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.25;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.rival-wall-item.active img {
  border-color: #ffd873;
  box-shadow: 0 0 0 2px rgba(244, 204, 106, .28);
}
.rival-wall-item.active small { color: #ffe6a5; font-weight: 700; }
.rival-wall-item.defeated { opacity: .5; }
.rival-wall-item.defeated img { filter: grayscale(1); border-color: rgba(140, 150, 140, .3); }
.rival-wall-item.defeated small { text-decoration: line-through; }
.rival-wall-item.waiting { opacity: .82; }

.rival-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 9px;
}
.rival-tip {
  margin: 0;
  color: #93a79b;
  font-size: 11px;
  line-height: 1.4;
}
.rival-tip-lead { flex: 0 0 auto; }

/* 中屏：头像墙改 6 列两行，头行换行排布 */
@container game (max-width: 900px) {
  .rival-wall { gap: 12px 6px; }
  .rival-wall-item { flex-basis: calc(100% / 6 - 6px); }
  .rival-wall-item img { width: 46px; height: 46px; }
}

/* 窄屏（竖屏手机）：标题行换行，进度条另起一行 */
@container game (max-width: 640px) {
  .rival-head { flex-wrap: wrap; gap: 6px 10px; }
  .rival-head-right { width: 100%; margin-left: 0; }
  .rival-bar { flex: 1 1 auto; width: auto; }
  .rival-wall { gap: 10px 4px; }
  .rival-wall-item { flex-basis: calc(100% / 4 - 4px); }
  .rival-wall-item img { width: 42px; height: 42px; }
  .rival-wall-item small { font-size: 10.5px; }
  .rival-seats { grid-template-columns: minmax(0, 1fr); }
  .rival-foot { flex-direction: column; align-items: flex-start; gap: 3px; }
}

/* 矮屏横屏：压缩成紧凑一行（剩余目标 + 在座/头像信息），隐藏长提示 */
@container game (max-height: 460px) {
  .rival-card { gap: 5px; }
  .rival-head { gap: 10px; }
  .rival-title { font-size: 11px; }
  .rival-cycle { padding: 0 5px; font-size: 8.5px; }
  .rival-remaining { font-size: 10px; }
  .rival-remaining b { font-size: 14px; }
  .rival-defeated { font-size: 9.5px; }
  .rival-bar { width: 110px; height: 5px; }
  .rival-seats { margin-top: 0; gap: 4px; }
  .rival-seat { flex-direction: row; gap: 4px; padding: 2px 4px; border-radius: 6px; }
  .rival-seat-main { gap: 4px; }
  .rival-avatar { width: 17px; height: 17px; }
  .rival-seat-copy small { font-size: 8.5px; }
  .rival-seat-copy strong { font-size: 10px; }
  .rival-record { display: none; }
  .rival-empty { margin: 0; padding: 4px 8px; font-size: 9px; line-height: 1.3; }
  .rival-wall { gap: 4px 2px; margin-top: 0; }
  .rival-wall-item { flex-basis: calc(100% / 12 - 2px); gap: 2px; }
  .rival-wall-item img { width: 26px; height: 26px; box-shadow: none; }
  .rival-wall-item small { font-size: 8.5px; }
  .rival-foot { display: none; }
}
</style>
