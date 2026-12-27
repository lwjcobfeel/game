<script setup lang="ts">
import { computed } from 'vue'
import {
  REGIONS,
  characterAvatarByName,
  type RegionId,
} from '../../game/core/local/tableCharacters'
import type { SeasonFinalSnapshot, SeasonFinalStanding } from '../../game/core/local/regionProgression'

const props = defineProps<{
  open: boolean
  snapshot?: SeasonFinalSnapshot | null
  /** 赛季刚结束时显示「进入新赛季 / 先回大厅」；大厅回看时只显示关闭。 */
  canContinue?: boolean
}>()

const emit = defineEmits<{
  close: []
  continue: []
}>()

const regionName = computed(() => REGIONS[(props.snapshot?.region ?? 'jian') as RegionId].name)
const nextRegionName = computed(() => REGIONS[(props.snapshot?.nextRegion ?? 'jian') as RegionId].name)
const nextSeason = computed(() => Math.max(1, Math.floor(Number(props.snapshot?.season) || 1)) + 1)
const rows = computed<SeasonFinalStanding[]>(() => props.snapshot?.standings ?? [])
const humanRow = computed(() => rows.value.find((row) => row.isHuman) ?? null)
const zoneLabel = computed(() => (props.snapshot?.region === 'world' ? '卫冕区' : '晋级区'))

const resultTitle = computed(() => {
  const snap = props.snapshot
  if (!snap) return ''
  switch (snap.transition) {
    case 'promoted': return `晋级 ${nextRegionName.value}`
    case 'stayed': return `留在 ${regionName.value}`
    case 'world-champion': return '世界冠军'
    case 'world-defended': return '卫冕成功'
    case 'world-relegated': return `降回 ${nextRegionName.value}`
    case 'relegated': return `降级至 ${nextRegionName.value}`
    default: return ''
  }
})

const resultSub = computed(() => {
  const snap = props.snapshot
  if (!snap) return ''
  const rank = `本季第 ${snap.humanRank} 名`
  switch (snap.transition) {
    case 'promoted': return `${rank} · 下季进入${nextRegionName.value}赛区（第 ${nextSeason.value} 季）`
    case 'stayed': return `${rank} · 下季留在${regionName.value}赛区，继续争夺前 2 名`
    case 'world-champion': return `${rank} · 捧起世界冠军 · 下季重抽 10 国卫冕`
    case 'world-defended': return `${rank} · 保住前 2 名席位，下季重抽 10 国继续卫冕`
    case 'world-relegated': return `${rank} · 下季回${nextRegionName.value}赛区重新争夺世界名额`
    default: return rank
  }
})

function avatarOf(name: string): string {
  return characterAvatarByName(name) ?? ''
}

function formatAverage(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—'
  const rounded = Math.round(value * 10) / 10
  if (rounded === 0) return '0.0'
  return rounded > 0 ? `+${rounded.toFixed(1)}` : rounded.toFixed(1)
}

function rowStateLabel(row: SeasonFinalStanding): string {
  if (row.state === 'defeated') return '已淘汰'
  if (row.state === 'unused') return '未上场'
  if (row.rank === 1) return '冠军'
  if (row.inPromotionZone) return zoneLabel.value
  return props.snapshot?.transition === 'world-relegated' ? '降级区' : '留级区'
}

function rowDetail(row: SeasonFinalStanding): string {
  if (row.state === 'unused') return '本赛季未上场'
  const parts: string[] = []
  if (row.rounds !== null) parts.push(`出场 ${row.rounds} 局`)
  if (row.total !== null) parts.push(`总资产 ${row.total} 元`)
  return parts.join(' · ') || '未记录'
}

function rowDetailTitle(row: SeasonFinalStanding): string {
  if (row.state === 'unused') return '本赛季未上场'
  if (row.total === null) return '未记录总资产'
  const parts = [`总资产 ${row.total} 元`]
  if (row.rounds !== null) parts.push(`出场 ${row.rounds} 局`)
  if (row.averageNet !== null) parts.push(`场均净收益 ${formatAverage(row.averageNet)} 元/局`)
  return parts.join(' · ')
}

function rowAverageText(row: SeasonFinalStanding): string {
  return formatAverage(row.averageNet)
}

function closeFromMask() {
  if (!props.canContinue) emit('close')
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open && snapshot"
      class="sf-mask"
      role="dialog"
      aria-modal="true"
      aria-labelledby="season-final-title"
      data-testid="season-final-dialog"
      @click.self="closeFromMask"
    >
      <section class="sf-panel" :data-transition="snapshot.transition">
        <header class="sf-head">
          <div class="sf-head-copy">
            <p class="sf-eyebrow">SEASON FINAL RANKING</p>
            <h2 id="season-final-title">最终赛区排名</h2>
            <p class="sf-sub">{{ regionName }}赛区 · 第 {{ snapshot.season }} 季 · 本季终局</p>
          </div>
          <button
            v-if="!canContinue"
            type="button"
            class="sf-close"
            data-testid="season-final-close"
            aria-label="关闭最终赛区排名"
            @click="emit('close')"
          >×</button>
        </header>

        <div class="sf-result" :class="{ promoted: snapshot.transition === 'promoted' || snapshot.transition === 'world-champion' || snapshot.transition === 'world-defended', relegated: snapshot.transition === 'world-relegated' || snapshot.transition === 'relegated' }">
          <div class="sf-medal">
            <small>本家名次</small>
            <strong>第 {{ snapshot.humanRank }} 名</strong>
          </div>
          <div class="sf-result-copy">
            <h3>{{ resultTitle }}</h3>
            <p>{{ resultSub }}</p>
          </div>
          <div v-if="snapshot.champion" class="sf-cup" aria-label="夺冠">🏆</div>
        </div>

        <div class="sf-stats" data-testid="season-final-summary">
          <span>场均净收益 <b :class="{ neg: (humanRow?.averageNet ?? 0) < 0 }">{{ formatAverage(humanRow?.averageNet ?? null) }}</b> 元/局</span>
          <i aria-hidden="true"></i>
          <span>出场 <b>{{ humanRow?.rounds ?? '—' }}</b> 局</span>
          <i aria-hidden="true"></i>
          <span>总资产 <b>{{ humanRow?.total ?? '—' }}</b> 元</span>
          <i aria-hidden="true"></i>
          <span>新赛季 <b>{{ nextRegionName }} · 第 {{ nextSeason }} 季</b></span>
        </div>

        <p class="sf-note">决赛前 2 名{{ snapshot.region === 'world' ? '卫冕世界冠军' : `晋级${nextRegionName}` }}；其余留在本赛区，下季重新争夺。以下为{{ regionName }}赛区第 {{ snapshot.season }} 季全部队伍最终名次（场均净收益 =（总资产 − 1000）÷ 出场局数）。</p>

        <ol class="sf-list" data-testid="season-final-rows">
          <li
            v-for="row in rows"
            :key="row.name"
            class="sf-row"
            :class="{
              mine: row.isHuman,
              podium: row.state === 'finalist' && (row.rank ?? 99) <= 4,
              gold: row.rank === 1,
              silver: row.rank === 2,
              bronze: row.rank === 3,
              defeated: row.state === 'defeated',
              unused: row.state === 'unused',
            }"
            :data-testid="row.rank ? `season-final-rank-${row.rank}` : `season-final-extra`"
            :data-state="row.state"
            :data-human="row.isHuman ? 'true' : undefined"
            :title="rowDetailTitle(row)"
          >
            <span class="sf-rank">{{ row.rank ?? '—' }}</span>
            <img v-if="avatarOf(row.name)" class="sf-avatar" :src="avatarOf(row.name)" alt="" aria-hidden="true" loading="lazy">
            <span v-else class="sf-avatar sf-avatar-empty" aria-hidden="true">{{ row.name.slice(0, 1) }}</span>
            <span class="sf-who">
              <strong>
                {{ row.name }}
                <em v-if="row.isHuman" class="sf-me">我</em>
                <i v-if="row.state === 'finalist' && row.rank === 1" class="sf-zone sf-zone-gold">冠军</i>
                <i v-else-if="row.state === 'finalist' && row.inPromotionZone" class="sf-zone">{{ zoneLabel }}</i>
                <i v-else-if="row.state === 'defeated'" class="sf-tag-out">已淘汰</i>
              </strong>
              <small>{{ rowDetail(row) }}</small>
            </span>
            <span class="sf-avg" :class="{ neg: (row.averageNet ?? 0) < 0, none: row.averageNet === null }">
              <template v-if="row.averageNet !== null">
                <b>{{ rowAverageText(row) }}</b><small>元/局</small>
              </template>
              <small v-else>{{ rowStateLabel(row) }}</small>
            </span>
          </li>
        </ol>

        <footer class="sf-footer">
          <template v-if="canContinue">
            <button type="button" class="sf-btn sf-btn-ghost" data-testid="season-final-lobby" @click="emit('close')">先回大厅</button>
            <button type="button" class="sf-btn sf-btn-primary" data-testid="season-final-continue" @click="emit('continue')">
              进入新赛季 · {{ nextRegionName }} 第 {{ nextSeason }} 季
            </button>
          </template>
          <button v-else type="button" class="sf-btn sf-btn-primary" data-testid="season-final-review-close" @click="emit('close')">关闭</button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.sf-mask {
  position: fixed;
  z-index: 175;
  inset: 0;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  overflow-y: auto;
  padding: 24px 12px calc(24px + var(--safe-bottom, 0px));
  background: rgba(3, 12, 9, .86);
  backdrop-filter: blur(5px);
}
.sf-panel {
  width: min(660px, 100%);
  margin: auto;
  padding: 20px 22px 18px;
  border: 1px solid rgba(213, 171, 84, .55);
  border-radius: 18px;
  background:
    radial-gradient(120% 80% at 50% 0%, rgba(213, 171, 84, .14), transparent 60%),
    linear-gradient(160deg, rgba(19, 52, 39, .985), rgba(5, 19, 14, .995) 72%);
  box-shadow: 0 30px 90px rgba(0, 0, 0, .68), inset 0 0 0 1px rgba(255, 228, 166, .08);
  color: #f4e8cc;
  text-align: left;
}
.sf-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; }
.sf-eyebrow { margin: 0 0 3px; color: #d9b96a; font-size: 10px; letter-spacing: .34em; }
.sf-head h2 { margin: 0; font: 900 25px "Noto Serif SC", "Microsoft YaHei", serif; letter-spacing: .12em; color: #fff3d2; }
.sf-sub { margin: 5px 0 0; color: #a9bcae; font-size: 12px; line-height: 1.5; }
.sf-close {
  flex: 0 0 auto;
  width: 34px;
  height: 34px;
  border: 1px solid rgba(213, 171, 84, .4);
  border-radius: 8px;
  background: transparent;
  color: #e8d4a2;
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
}
.sf-close:hover { border-color: #dfbd68; color: #fff2cd; }

.sf-result {
  display: flex;
  align-items: center;
  gap: 14px;
  margin: 14px 0 10px;
  padding: 12px 14px;
  border: 1px solid rgba(213, 171, 84, .45);
  border-radius: 14px;
  background: linear-gradient(135deg, rgba(66, 76, 34, .58), rgba(8, 30, 21, .82));
  box-shadow: inset 0 0 24px rgba(223, 189, 104, .08);
}
.sf-result.promoted { border-color: rgba(245, 214, 137, .75); box-shadow: inset 0 0 28px rgba(223, 189, 104, .16); }
.sf-result.relegated { border-color: rgba(224, 138, 106, .55); background: linear-gradient(135deg, rgba(78, 40, 28, .55), rgba(8, 26, 18, .82)); }
.sf-medal {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  min-width: 78px;
  padding: 6px 10px;
  border: 1px solid rgba(240, 210, 131, .65);
  border-radius: 12px;
  background: linear-gradient(160deg, rgba(185, 135, 55, .55), rgba(45, 32, 10, .55));
}
.sf-medal small { color: #d9c490; font-size: 10px; letter-spacing: .12em; }
.sf-medal strong { color: #ffe3a0; font: 900 19px "Noto Serif SC", "Microsoft YaHei", serif; white-space: nowrap; }
.sf-result-copy { min-width: 0; flex: 1 1 auto; }
.sf-result-copy h3 { margin: 0; color: #ffd873; font: 900 22px "Noto Serif SC", "Microsoft YaHei", serif; letter-spacing: .08em; }
.sf-result.relegated .sf-result-copy h3 { color: #ffb896; }
.sf-result-copy p { margin: 4px 0 0; color: #c9d6c9; font-size: 12px; line-height: 1.5; }
.sf-cup { flex: 0 0 auto; font-size: 34px; filter: drop-shadow(0 4px 8px rgba(0, 0, 0, .5)); }

.sf-stats {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 10px;
  margin: 0 0 8px;
  padding: 8px 12px;
  border: 1px solid rgba(213, 171, 84, .22);
  border-radius: 10px;
  background: rgba(3, 16, 11, .55);
  color: #c9d6c9;
  font-size: 12px;
}
.sf-stats i { width: 1px; height: 11px; background: rgba(213, 171, 84, .28); align-self: center; }
.sf-stats b { color: #ffd873; font-size: 14px; font-variant-numeric: tabular-nums; }
.sf-stats b.neg { color: #ff9f8c; }
.sf-note { margin: 0 0 8px; color: #96a89d; font-size: 11.5px; line-height: 1.55; }

.sf-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
  max-height: 46vh;
  margin: 0;
  padding: 2px 2px 2px 0;
  overflow-y: auto;
  list-style: none;
  scrollbar-width: thin;
}
.sf-row {
  display: grid;
  grid-template-columns: 34px 34px minmax(0, 1fr) auto;
  align-items: center;
  gap: 9px;
  padding: 7px 11px;
  border: 1px solid rgba(213, 171, 84, .18);
  border-radius: 11px;
  background: rgba(3, 16, 11, .52);
}
.sf-row.podium { border-color: rgba(213, 171, 84, .42); background: linear-gradient(135deg, rgba(38, 42, 24, .5), rgba(7, 24, 17, .74)); }
.sf-row.mine {
  border-color: rgba(240, 210, 131, .7);
  background: linear-gradient(135deg, rgba(62, 82, 44, .78), rgba(10, 36, 25, .9));
  box-shadow: inset 0 0 0 1px rgba(223, 189, 104, .35), 0 4px 16px rgba(0, 0, 0, .28);
}
.sf-row.defeated { opacity: .86; }
.sf-row.unused { border-style: dashed; opacity: .62; }
.sf-rank {
  display: inline-grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border: 1px solid rgba(213, 171, 84, .3);
  border-radius: 999px;
  color: #dfe8df;
  font-size: 13px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.sf-row.podium .sf-rank {
  border-color: rgba(240, 210, 131, .65);
  background: linear-gradient(135deg, #8a7a3a, #c6ae62);
  color: #1d2718;
}
.sf-row.gold .sf-rank { background: linear-gradient(135deg, #b98737, #f6dd8e); box-shadow: 0 0 12px rgba(246, 221, 142, .4); }
.sf-row.silver .sf-rank { background: linear-gradient(135deg, #8f9aa3, #dfe6ea); }
.sf-row.bronze .sf-rank { background: linear-gradient(135deg, #9b6238, #e0a87a); }
.sf-avatar {
  width: 34px;
  height: 34px;
  border: 1px solid rgba(213, 171, 84, .45);
  border-radius: 50%;
  background: rgba(3, 16, 11, .75);
  object-fit: cover;
}
.sf-row.defeated .sf-avatar, .sf-row.unused .sf-avatar { filter: grayscale(.65) brightness(.78); }
.sf-avatar-empty { display: grid; place-items: center; color: #d9b96a; font-size: 12px; }
.sf-who { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.sf-who strong { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; min-width: 0; color: #f4e7c6; font-size: 13.5px; letter-spacing: .03em; }
.sf-me {
  padding: 0 5px;
  border-radius: 999px;
  background: rgba(223, 189, 104, .28);
  color: #ffd873;
  font-size: 9.5px;
  font-style: normal;
  font-weight: 700;
}
.sf-zone {
  padding: 0 5px;
  border: 1px solid rgba(223, 189, 104, .55);
  border-radius: 999px;
  color: #ffe3a0;
  font-size: 9.5px;
  font-style: normal;
  font-weight: 700;
  white-space: nowrap;
}
.sf-zone-gold { background: rgba(223, 189, 104, .2); }
.sf-tag-out { color: #8fa298; font-size: 9.5px; font-style: normal; font-weight: 600; white-space: nowrap; }
.sf-who small { overflow: hidden; color: #96a89d; font-size: 10.5px; text-overflow: ellipsis; white-space: nowrap; }
.sf-avg { display: flex; align-items: baseline; justify-content: flex-end; gap: 2px; min-width: 86px; color: #ffd873; font-variant-numeric: tabular-nums; white-space: nowrap; }
.sf-avg b { font-size: 17px; }
.sf-avg small { color: #c8b27c; font-size: 10px; font-weight: 600; }
.sf-avg.neg { color: #ff9f8c; }
.sf-avg.neg small { color: #d9a598; }
.sf-avg.none { color: #8a9b90; }
.sf-avg.none small { color: #8a9b90; font-size: 10.5px; }

.sf-footer { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 10px; margin-top: 14px; }
.sf-btn {
  padding: 9px 18px;
  border-radius: 10px;
  font: 700 13px "Noto Serif SC", "Microsoft YaHei", serif;
  letter-spacing: .05em;
  cursor: pointer;
}
.sf-btn-ghost { border: 1px solid rgba(213, 171, 84, .4); background: rgba(3, 16, 11, .45); color: #d7c79c; }
.sf-btn-ghost:hover { border-color: #dfbd68; color: #fff3d2; }
.sf-btn-primary {
  border: 1px solid #dfbd68;
  background: linear-gradient(180deg, #f0d283, #c49542);
  color: #1c2415;
  box-shadow: 0 6px 18px rgba(212, 164, 74, .28);
}
.sf-btn-primary:hover { filter: brightness(1.06); }

@media (max-width: 640px) {
  .sf-panel { padding: 15px 12px 14px; border-radius: 14px; }
  .sf-head h2 { font-size: 21px; }
  .sf-result { gap: 10px; padding: 10px 11px; }
  .sf-medal { min-width: 66px; padding: 5px 7px; }
  .sf-medal strong { font-size: 16px; }
  .sf-result-copy h3 { font-size: 18px; }
  .sf-stats { gap: 4px 8px; font-size: 11px; padding: 7px 9px; }
  .sf-stats i { display: none; }
  .sf-list { max-height: 44vh; }
  .sf-row { grid-template-columns: 28px 30px minmax(0, 1fr) auto; gap: 6px; padding: 6px 8px; }
  .sf-rank { width: 25px; height: 25px; font-size: 12px; }
  .sf-avatar { width: 30px; height: 30px; }
  .sf-who strong { font-size: 12.5px; }
  .sf-who small { font-size: 10px; }
  .sf-avg { min-width: 68px; }
  .sf-avg b { font-size: 14px; }
  .sf-footer { flex-direction: column-reverse; }
  .sf-btn { width: 100%; }
}
</style>
