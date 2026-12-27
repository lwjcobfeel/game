<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import SeasonFinalBoard from './SeasonFinalBoard.vue'
import { localAccountStore } from '../../account/local/localAccountStore'
import {
  REGIONS,
  REGION_IDS,
  characterAvatarByName,
  characterById,
  type RegionId,
} from '../../game/core/local/tableCharacters'
import { buildSeasonStandings, type SeasonStandingRow } from '../../game/core/local/seasonStandings'
import { startingBalance } from '../../game/core/local/tableMoney'
import type { SeasonFinalSnapshot } from '../../game/core/local/regionProgression'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const account = localAccountStore.current
const seatBalance = startingBalance()

const NEXT_REGION: Record<RegionId, RegionId | null> = {
  jian: 'jiangxi',
  jiangxi: 'china',
  china: 'world',
  world: null,
}

const profile = computed(() => account.value)
const region = computed<RegionId>(() => profile.value?.progression.region ?? 'jian')
const regionMeta = computed(() => REGIONS[region.value])
const cycle = computed(() => Math.max(1, Math.floor(Number(profile.value?.progression.season) || 1)))
const humanName = computed(() => characterById(profile.value?.characterId)?.name ?? '')
const saved = computed(() => profile.value?.savedMatch ?? null)
const broke = computed(() => Boolean(profile.value) && (profile.value?.balance ?? 0) < 1)
const started = computed(() => Boolean(saved.value) && !broke.value)

const unlockedRegions = computed<RegionId[]>(() => profile.value?.progression.unlockedRegions ?? [])
const regionFinals = computed<Partial<Record<RegionId, SeasonFinalSnapshot>>>(() => profile.value?.progression.regionFinals ?? {})

/** 该赛区最近一次完赛的最终排名（旧档尚未迁移时回退到 lastSeason）。 */
function finalOf(id: RegionId): SeasonFinalSnapshot | null {
  const stored = regionFinals.value[id]
  if (stored) return stored
  const legacy = profile.value?.progression.lastSeason
  return legacy && legacy.region === id ? legacy : null
}

const selectedRegion = ref<RegionId>(region.value)
const showLiveFinal = ref(false)
const isLiveRegion = computed(() => selectedRegion.value === region.value)
const selectedFinal = computed(() => finalOf(selectedRegion.value))
const selectedReached = computed(() => unlockedRegions.value.includes(selectedRegion.value) || selectedRegion.value === 'jian')
const currentRegionFinal = computed(() => finalOf(region.value))

watch(() => props.open, (open) => {
  if (open) {
    selectedRegion.value = region.value
    showLiveFinal.value = false
  }
})

function selectRegion(id: RegionId) {
  selectedRegion.value = id
  showLiveFinal.value = false
}

interface RegionTab {
  id: RegionId
  label: string
  status: 'live' | 'done' | 'pending' | 'locked'
  statusText: string
}

const regionTabs = computed<RegionTab[]>(() => REGION_IDS.map((id) => {
  const snap = finalOf(id)
  if (id === region.value) return { id, label: REGIONS[id].label, status: 'live', statusText: '进行中' }
  if (snap) return { id, label: REGIONS[id].label, status: 'done', statusText: '已完赛' }
  const reached = unlockedRegions.value.includes(id)
  return reached
    ? { id, label: REGIONS[id].label, status: 'pending', statusText: '暂无记录' }
    : { id, label: REGIONS[id].label, status: 'locked', statusText: '未到达' }
}))

const headerSub = computed(() => {
  if (isLiveRegion.value) {
    return `${regionMeta.value.name} · 第 ${cycle.value} 季 · 本家 + ${rivalCount.value} 位对手`
  }
  const snap = selectedFinal.value
  const name = REGIONS[selectedRegion.value].name
  if (snap) return `${name} · 第 ${snap.season} 季 · 已完赛最终排名`
  return `${name} · 暂无最终排名`
})

const rows = computed<SeasonStandingRow[]>(() => {
  const value = profile.value
  if (!value) return []
  const match = saved.value
  return buildSeasonStandings({
    humanName: humanName.value,
    humanBalance: value.balance,
    humanBanked: match?.banked?.[0] ?? 0,
    rivalPool: value.progression.rivalPool,
    rivalNames: match?.rivalNames,
    usedRivalNames: match?.usedRivalNames,
    scores: match?.scores,
    banked: match?.banked,
    roundsPlayed: match?.roundsPlayed,
    eliminated: match?.eliminated,
    started: started.value,
  })
})

const humanRow = computed(() => rows.value.find((row) => row.state === 'human') ?? null)
const rivalCount = computed(() => rows.value.filter((row) => row.state !== 'human').length)
const zoneHint = computed(() => {
  const next = NEXT_REGION[region.value]
  return next ? `前 2 名晋级${REGIONS[next].name}` : '前 2 名卫冕世界冠军'
})
const zoneBadge = computed(() => (region.value === 'world' ? '卫冕区' : '晋级区'))

/** 完赛流转结果短文案（用于大厅内「上次完赛」提醒）。 */
function outcomeText(snap: SeasonFinalSnapshot): string {
  const nextName = REGIONS[snap.nextRegion].name
  switch (snap.transition) {
    case 'promoted': return `晋级${nextName}`
    case 'stayed': return `留在${REGIONS[snap.region].name}`
    case 'world-champion': return '世界冠军'
    case 'world-defended': return '卫冕成功'
    case 'world-relegated': return `降回${nextName}`
    case 'relegated': return `降级${nextName}`
    default: return ''
  }
}

function avatarOf(name: string): string {
  return characterAvatarByName(name) ?? ''
}

function stateLabel(row: SeasonStandingRow): string {
  switch (row.state) {
    case 'human': return '本家'
    case 'active': return '在座'
    case 'defeated': return '已淘汰'
    default: return '未上场'
  }
}

function detailText(row: SeasonStandingRow): string {
  if (row.state === 'waiting') return '等待上场'
  if (row.state === 'defeated') {
    if (row.total === null) return '旧存档未记录出局金额'
    if (row.legacyRecord) return `旧版出局记录（可能被截断）· 总资产 ${row.total} 元`
    const rounds = row.rounds === null ? '出场局数未记录' : `出场 ${row.rounds} 局`
    return `出局时 ${rounds} · 总资产 ${row.total} 元`
  }
  return `出场 ${row.rounds ?? 0} 局 · 总资产 ${row.total ?? 0} 元`
}

function detailTitle(row: SeasonStandingRow): string {
  if (row.state === 'waiting') return '等待上场'
  if (row.total === null) return '旧存档未记录出局金额'
  const rounds = row.rounds === null ? '出场局数未记录' : `出场 ${row.rounds} 局`
  const average = formatAverage(row.averageNet)
  return `总资产 ${row.total} 元 = 桌上余额 ${row.balance ?? 0} + 存入 ${row.banked ?? 0}；${rounds}；${row.rounds === null ? '场均净收益不可算（局数未记录）' : `场均净收益 ${average} 元/局`}`
}

/** 场均净收益显示：保留 1 位小数，正数带 + 号。 */
function formatAverage(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—'
  const rounded = Math.round(value * 10) / 10
  if (rounded === 0) return '0.0'
  return rounded > 0 ? `+${rounded.toFixed(1)}` : rounded.toFixed(1)
}
</script>

<template>
  <Teleport to="body">
  <div
    v-if="open && profile"
    class="st-mask"
    role="dialog"
    aria-modal="true"
    aria-label="赛区排名"
    data-testid="standings-dialog"
    @click.self="emit('close')"
  >
    <section class="st-panel">
      <header class="st-head">
        <div>
          <p class="st-eyebrow">SEASON STANDINGS</p>
          <h2>赛区排名</h2>
          <p class="st-sub" data-testid="standings-sub">{{ headerSub }}</p>
        </div>
        <button type="button" class="st-close" data-testid="standings-close" aria-label="关闭赛区排名" @click="emit('close')">×</button>
      </header>

      <nav class="st-tabs" role="tablist" aria-label="四大赛区">
        <button
          v-for="tab in regionTabs"
          :key="tab.id"
          type="button"
          role="tab"
          class="st-tab"
          :class="[tab.status, { active: selectedRegion === tab.id }]"
          :aria-selected="selectedRegion === tab.id"
          :data-testid="`standings-tab-${tab.id}`"
          @click="selectRegion(tab.id)"
        >
          <b>{{ tab.label }}</b>
          <small>{{ tab.statusText }}</small>
        </button>
      </nav>

      <template v-if="isLiveRegion && !showLiveFinal">
        <div class="st-summary" data-testid="standings-summary">
          <span>我的名次 <b data-testid="standings-human-rank">{{ started && humanRow?.rank ? `第 ${humanRow.rank} 名` : '—' }}</b></span>
          <span>场均净收益 <b data-testid="standings-human-average" :class="{ 'st-neg': (humanRow?.averageNet ?? 0) < 0 }">{{ formatAverage(humanRow?.averageNet ?? null) }}</b> 元/局</span>
          <span class="st-formula">（总资产 {{ humanRow?.total ?? 0 }} − 起始 {{ seatBalance }}）÷ 出场 {{ humanRow?.rounds ?? 0 }} 局</span>
          <span class="st-zone">{{ zoneHint }}</span>
        </div>

        <p v-if="broke" class="st-note st-note-warn">已破产：重新开始新赛季后，才按新一季的场均净收益重新排名。</p>
        <p v-else-if="!started" class="st-note">本赛季还没开局：开局后每打完一局，这里会按「场均净收益」实时更新名次。</p>
        <p v-else class="st-note">按「场均净收益 =（总资产 − 起始资金 {{ seatBalance }}）÷ 出场局数」排名，总资产 = 桌上余额 + 存入；已淘汰的对手定格在出局当局的金额与出场局数（亏损按负数计，旧记录没记局数的标注未记录、排在后面不占名次），未上场的暂不参与名次。</p>

        <p v-if="currentRegionFinal" class="st-prev-final" data-testid="standings-current-final-hint">
          <span>该赛区上次完赛：第 {{ currentRegionFinal.season }} 季 · 第 {{ currentRegionFinal.humanRank }} 名 · {{ outcomeText(currentRegionFinal) }}（重打结算后以最新为准）</span>
          <button type="button" data-testid="standings-current-final-link" @click="showLiveFinal = true">查看上次最终排名</button>
        </p>

        <ol class="st-list" data-testid="standings-list">
          <li
            v-for="(row, index) in rows"
            :key="row.name"
            class="st-row"
            :class="{
              promo: row.inPromotionZone,
              mine: row.state === 'human',
              waiting: row.state === 'waiting',
              defeated: row.state === 'defeated',
            }"
            :data-testid="row.rank ? `standings-row-${row.rank}` : `standings-waiting-${index}`"
            :data-state="row.state"
          >
            <span class="st-rank">{{ row.rank ?? '—' }}</span>
            <img v-if="avatarOf(row.name)" class="st-avatar" :src="avatarOf(row.name)" alt="" aria-hidden="true" loading="lazy">
            <span v-else class="st-avatar st-avatar-empty" aria-hidden="true">{{ row.name.slice(0, 1) }}</span>
            <span class="st-who" :title="detailTitle(row)">
              <strong>
                {{ row.name }}
                <em v-if="row.state === 'human'" class="st-me">我</em>
                <i v-if="row.inPromotionZone" class="st-promo">{{ zoneBadge }}</i>
              </strong>
              <small>{{ stateLabel(row) }} · {{ detailText(row) }}</small>
            </span>
            <span class="st-total" :class="{ negative: (row.averageNet ?? 0) < 0 }">
              <template v-if="row.averageNet !== null">
                <b>{{ formatAverage(row.averageNet) }}</b><small>元/局</small>
              </template>
              <small v-else class="st-waiting-label">{{ row.state === 'waiting' ? '未上场' : '未记录' }}</small>
            </span>
          </li>
        </ol>
      </template>

      <template v-else-if="selectedFinal">
        <p v-if="isLiveRegion" class="st-prev-final">
          <button type="button" data-testid="standings-back-live" @click="showLiveFinal = false">← 返回本赛季进行的排名</button>
        </p>
        <SeasonFinalBoard :snapshot="selectedFinal" />
      </template>

      <div v-else class="st-empty" data-testid="standings-empty">
        <strong>{{ REGIONS[selectedRegion].name }} · 暂无最终排名</strong>
        <p v-if="!selectedReached">尚未到达该赛区；完成上一级赛区并取得前 2 名即可晋级。</p>
        <p v-else>该赛区在旧版本已完赛，当时未保留最终排名；之后在该赛区再完成一季，会记录最新结果。</p>
      </div>
    </section>
  </div>
  </Teleport>
</template>

<style scoped>
.st-mask {
  position: fixed;
  z-index: 150;
  inset: 0;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  overflow-y: auto;
  padding: 24px 12px calc(24px + var(--safe-bottom, 0px));
  background: rgba(3, 12, 9, .82);
  backdrop-filter: blur(4px);
}
.st-panel {
  width: min(620px, 100%);
  padding: 18px 20px 18px;
  border: 1px solid rgba(213, 171, 84, .45);
  border-radius: 16px;
  background: linear-gradient(160deg, rgba(17, 48, 36, .98), rgba(5, 19, 14, .99) 72%);
  box-shadow: 0 28px 80px rgba(0, 0, 0, .62);
  color: #f4e8cc;
  text-align: left;
}
.st-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; }
.st-eyebrow { margin: 0 0 2px; color: #d9b96a; font-size: 10px; letter-spacing: .32em; }
.st-head h2 { margin: 0; font: 800 22px "Noto Serif SC", "Microsoft YaHei", serif; letter-spacing: .1em; }
.st-sub { margin: 4px 0 0; color: #a9bcae; font-size: 12px; line-height: 1.5; }
.st-close { flex: 0 0 auto; width: 34px; height: 34px; border: 1px solid rgba(213, 171, 84, .4); border-radius: 8px; background: transparent; color: #e8d4a2; font-size: 20px; line-height: 1; cursor: pointer; }
.st-close:hover { border-color: #dfbd68; color: #fff2cd; }

.st-tabs {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
  margin: 12px 0 9px;
}
.st-tab {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 7px 4px 6px;
  border: 1px solid rgba(213, 171, 84, .22);
  border-radius: 10px;
  background: rgba(3, 16, 11, .5);
  color: #c8d4c8;
  font-family: inherit;
  cursor: pointer;
  transition: border-color .18s ease, background .18s ease, color .18s ease;
}
.st-tab:hover { border-color: rgba(213, 171, 84, .5); color: #f4e7c6; }
.st-tab b { font-size: 13px; font-weight: 800; letter-spacing: .06em; }
.st-tab small { color: #8fa298; font-size: 9.5px; line-height: 1.2; }
.st-tab.live small::before {
  display: inline-block;
  width: 5px;
  height: 5px;
  margin-right: 3px;
  border-radius: 50%;
  background: #7bd88f;
  vertical-align: 1px;
  content: '';
}
.st-tab.done small { color: #e6c579; }
.st-tab.active {
  border-color: rgba(240, 210, 131, .78);
  background: linear-gradient(160deg, rgba(76, 90, 48, .74), rgba(8, 30, 21, .9));
  box-shadow: inset 0 0 0 1px rgba(240, 210, 131, .22), 0 4px 14px rgba(0, 0, 0, .28);
  color: #fff3d2;
}
.st-tab.active small { color: #f0d283; }
.st-tab.locked { opacity: .68; }

.st-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 5px 14px;
  margin: 0 0 8px;
  padding: 8px 12px;
  border: 1px solid rgba(213, 171, 84, .22);
  border-radius: 10px;
  background: rgba(3, 16, 11, .55);
  color: #c9d6c9;
  font-size: 12.5px;
}
.st-summary b { color: #ffd873; font-size: 17px; font-variant-numeric: tabular-nums; }
.st-summary b.st-neg { color: #ff9f8c; }
.st-formula { color: #a9bcae; font-size: 11.5px; }
.st-zone { margin-left: auto; color: #e9d09a; font-size: 11.5px; }
.st-note { margin: 0 0 8px; color: #96a89d; font-size: 11.5px; line-height: 1.5; }
.st-note-warn { color: #ffd0a8; }
.st-prev-final {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 10px;
  margin: 0 0 8px;
  padding: 6px 10px;
  border: 1px dashed rgba(213, 171, 84, .32);
  border-radius: 9px;
  background: rgba(3, 16, 11, .4);
  color: #cbb98d;
  font-size: 11px;
  line-height: 1.45;
}
.st-prev-final button {
  padding: 0;
  border: 0;
  background: transparent;
  color: #ffd873;
  font-family: inherit;
  font-size: 11px;
  font-weight: 700;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
  white-space: nowrap;
}
.st-prev-final button:hover { color: #fff2cd; }
.st-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 28px 16px;
  border: 1px dashed rgba(213, 171, 84, .28);
  border-radius: 12px;
  background: rgba(3, 16, 11, .4);
  text-align: center;
}
.st-empty strong { color: #e8d7ae; font: 800 14px "Noto Serif SC", "Microsoft YaHei", serif; letter-spacing: .05em; }
.st-empty p { margin: 0; color: #96a89d; font-size: 11.5px; line-height: 1.6; }

.st-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
  max-height: 56vh;
  margin: 0;
  padding: 2px 2px 2px 0;
  overflow-y: auto;
  list-style: none;
  scrollbar-width: thin;
}
.st-row {
  display: grid;
  grid-template-columns: 32px 32px minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border: 1px solid rgba(213, 171, 84, .18);
  border-radius: 10px;
  background: rgba(3, 16, 11, .5);
}
.st-row.promo {
  border-color: rgba(213, 171, 84, .52);
  background: linear-gradient(135deg, rgba(58, 58, 26, .55), rgba(8, 28, 20, .72));
}
.st-row.mine {
  box-shadow: inset 0 0 0 1px rgba(223, 189, 104, .5);
  background: linear-gradient(135deg, rgba(42, 88, 64, .72), rgba(8, 30, 21, .85));
}
.st-row.promo.mine { background: linear-gradient(135deg, rgba(78, 78, 34, .7), rgba(20, 52, 38, .85)); }
.st-row.waiting { border-style: dashed; opacity: .62; }
.st-row.defeated { opacity: .82; }
.st-rank {
  display: inline-grid;
  place-items: center;
  min-width: 26px;
  height: 26px;
  border: 1px solid rgba(213, 171, 84, .28);
  border-radius: 999px;
  color: #dfe8df;
  font-size: 12px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.st-row.promo .st-rank {
  border-color: rgba(240, 210, 131, .65);
  background: linear-gradient(135deg, #b98737, #f0d283);
  color: #1d2718;
}
.st-row.waiting .st-rank { color: #8a9b90; font-weight: 600; }
.st-avatar {
  width: 30px;
  height: 30px;
  border: 1px solid rgba(213, 171, 84, .42);
  border-radius: 50%;
  background: rgba(3, 16, 11, .75);
  object-fit: cover;
}
.st-row.waiting .st-avatar { filter: grayscale(.8) brightness(.72); }
.st-avatar-empty { display: grid; place-items: center; color: #d9b96a; font-size: 12px; }
.st-who { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.st-who strong { display: flex; align-items: center; gap: 5px; min-width: 0; color: #f4e7c6; font-size: 13px; letter-spacing: .03em; }
.st-me {
  padding: 0 5px;
  border-radius: 999px;
  background: rgba(223, 189, 104, .26);
  color: #ffd873;
  font-size: 9.5px;
  font-style: normal;
  font-weight: 700;
}
.st-promo {
  padding: 0 5px;
  border: 1px solid rgba(223, 189, 104, .5);
  border-radius: 999px;
  color: #ffe3a0;
  font-size: 9.5px;
  font-style: normal;
  font-weight: 700;
  white-space: nowrap;
}
.st-who small { overflow: hidden; color: #96a89d; font-size: 10.5px; text-overflow: ellipsis; white-space: nowrap; }
.st-total { display: flex; align-items: baseline; gap: 2px; justify-content: flex-end; min-width: 84px; color: #ffd873; font-variant-numeric: tabular-nums; white-space: nowrap; }
.st-total b { font-size: 16px; }
.st-total small { color: #c8b27c; font-size: 10px; font-weight: 600; }
.st-total.negative { color: #ff9f8c; }
.st-total.negative small { color: #d9a598; }
.st-waiting-label { color: #8a9b90 !important; font-size: 10.5px !important; }
@media (max-width: 640px) {
  .st-panel { padding: 14px 12px 14px; }
  .st-head h2 { font-size: 19px; }
  .st-tabs { gap: 5px; margin: 10px 0 8px; }
  .st-tab { padding: 6px 2px 5px; border-radius: 9px; }
  .st-tab b { font-size: 12px; }
  .st-tab small { font-size: 9px; }
  .st-summary { gap: 4px 10px; padding: 7px 10px; font-size: 11.5px; }
  .st-summary b { font-size: 15px; }
  .st-zone { margin-left: 0; }
  .st-list { max-height: 58vh; }
  .st-row { grid-template-columns: 26px 28px minmax(0, 1fr) auto; gap: 6px; padding: 6px 8px; }
  .st-rank { min-width: 22px; height: 22px; font-size: 11px; }
  .st-avatar { width: 26px; height: 26px; }
  .st-who strong { font-size: 12px; }
  .st-who small { font-size: 10px; }
  .st-total { min-width: 72px; }
  .st-total b { font-size: 14px; }
}
</style>
