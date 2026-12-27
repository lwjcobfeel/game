<script setup lang="ts">
import { computed } from 'vue'
import { localAccountStore } from '../../account/local/localAccountStore'
import {
  REGIONS,
  characterAvatarByName,
  characterById,
  type RegionId,
} from '../../game/core/local/tableCharacters'
import { buildSeasonStandings, type SeasonStandingRow } from '../../game/core/local/seasonStandings'
import { startingBalance } from '../../game/core/local/tableMoney'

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
          <p class="st-sub">{{ regionMeta.name }}赛区 · 第 {{ cycle }} 季 · 本家 + {{ rivalCount }} 位对手</p>
        </div>
        <button type="button" class="st-close" data-testid="standings-close" aria-label="关闭赛区排名" @click="emit('close')">×</button>
      </header>

      <div class="st-summary" data-testid="standings-summary">
        <span>我的名次 <b data-testid="standings-human-rank">{{ started && humanRow?.rank ? `第 ${humanRow.rank} 名` : '—' }}</b></span>
        <span>场均净收益 <b data-testid="standings-human-average" :class="{ 'st-neg': (humanRow?.averageNet ?? 0) < 0 }">{{ formatAverage(humanRow?.averageNet ?? null) }}</b> 元/局</span>
        <span class="st-formula">（总资产 {{ humanRow?.total ?? 0 }} − 起始 {{ seatBalance }}）÷ 出场 {{ humanRow?.rounds ?? 0 }} 局</span>
        <span class="st-zone">{{ zoneHint }}</span>
      </div>

      <p v-if="broke" class="st-note st-note-warn">已破产：重新开始新赛季后，才按新一季的场均净收益重新排名。</p>
      <p v-else-if="!started" class="st-note">本赛季还没开局：开局后每打完一局，这里会按「场均净收益」实时更新名次。</p>
      <p v-else class="st-note">按「场均净收益 =（总资产 − 起始资金 {{ seatBalance }}）÷ 出场局数」排名，总资产 = 桌上余额 + 存入；已淘汰的对手定格在出局当局的金额与出场局数（亏损按负数计，旧记录没记局数的标注未记录、排在后面不占名次），未上场的暂不参与名次。</p>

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
.st-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 5px 14px;
  margin: 12px 0 8px;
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
