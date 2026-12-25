<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { localAccountStore } from '../../account/local/localAccountStore'
import {
  fetchAccountLeaderboard, type LeaderboardEntry, type LeaderboardResult,
} from '../../account/cloud/cloudAccountApi'
import { REGIONS, characterAvatarById, characterById } from '../../game/core/local/tableCharacters'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const loading = ref(false)
const error = ref('')
const board = ref<LeaderboardResult | null>(null)
const account = localAccountStore.current

const entries = computed<LeaderboardEntry[]>(() => board.value?.entries ?? [])
const myUsername = computed(() => account.value?.username ?? '')
const myOptOut = computed(() => account.value?.progression?.leaderboardOptOut === true)

async function load() {
  if (loading.value) return
  loading.value = true
  error.value = ''
  const result = await fetchAccountLeaderboard()
  loading.value = false
  if (!result.ok) {
    error.value = result.error ?? '排行榜暂时拉不到，稍后再试'
    return
  }
  board.value = result
}

watch(() => props.open, (open) => {
  if (open) void load()
})

function avatarOf(entry: LeaderboardEntry): string {
  return characterAvatarById(entry.characterId) ?? ''
}

function nameOf(entry: LeaderboardEntry): string {
  return characterById(entry.characterId)?.name ?? '未选角色'
}
</script>

<template>
  <Teleport to="body">
  <div v-if="open" class="lb-mask" role="dialog" aria-modal="true" aria-label="排行榜" data-testid="leaderboard-dialog" @click.self="emit('close')">
    <section class="lb-panel">
      <header class="lb-head">
        <div>
          <p class="lb-eyebrow">LEADERBOARD</p>
          <h2>排行榜</h2>
          <p class="lb-stats" data-testid="leaderboard-stats">
            <span>总玩家 <b>{{ board?.totalPlayers ?? '—' }}</b> 位</span>
            <i aria-hidden="true"></i>
            <span>近 7 天活跃 <b>{{ board?.activePlayers ?? '—' }}</b> 位</span>
            <i aria-hidden="true"></i>
            <span>上榜 <b>{{ board?.rankedPlayers ?? '—' }}</b> 位</span>
          </p>
        </div>
        <div class="lb-head-actions">
          <button type="button" class="lb-refresh" :disabled="loading" data-testid="leaderboard-refresh" @click="load">{{ loading ? '刷新中…' : '刷新' }}</button>
          <button type="button" class="lb-close" data-testid="leaderboard-close" aria-label="关闭排行榜" @click="emit('close')">×</button>
        </div>
      </header>

      <p v-if="myOptOut" class="lb-note">你已关闭「参与排行榜」，不会出现在榜单里（可在设置里重新打开）。</p>
      <p v-else class="lb-note">按最高赛区 → 冠军总数 → 胡牌数排名；默认上榜，可在设置里关闭。</p>
      <p v-if="error" class="lb-error" role="alert" data-testid="leaderboard-error">{{ error }}</p>

      <div v-if="entries.length" class="lb-table-wrap">
        <table class="lb-table">
          <thead>
            <tr><th>名次</th><th>玩家</th><th>本家角色</th><th>最高赛区</th><th>冠军</th><th>胡牌</th><th>局数</th></tr>
          </thead>
          <tbody>
            <tr
              v-for="entry in entries"
              :key="entry.username"
              :class="{ mine: entry.username === myUsername, podium: entry.rank <= 3 }"
              :data-testid="`leaderboard-row-${entry.rank}`"
            >
              <td class="lb-rank"><span>{{ entry.rank }}</span></td>
              <td class="lb-user">{{ entry.username }}<em v-if="entry.username === myUsername">我</em></td>
              <td class="lb-char">
                <img v-if="avatarOf(entry)" :src="avatarOf(entry)" alt="" aria-hidden="true">
                <span>{{ nameOf(entry) }}</span>
              </td>
              <td><span class="lb-region" :class="`region-${entry.highestRegion}`">{{ REGIONS[entry.highestRegion].name }}</span></td>
              <td class="lb-num">{{ entry.championships }}</td>
              <td class="lb-num">{{ entry.wins }}</td>
              <td class="lb-num">{{ entry.rounds }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else-if="!loading && !error" class="lb-empty">还没有玩家上榜，打完一局就会出现在这里。</p>
      <p v-else-if="loading" class="lb-empty">正在加载排行榜…</p>
    </section>
  </div>
  </Teleport>
</template>

<style scoped>
.lb-mask { position: fixed; z-index: 150; inset: 0; display: flex; align-items: flex-start; justify-content: center; overflow-y: auto; padding: 24px 12px calc(24px + var(--safe-bottom, 0px)); background: rgba(3, 12, 9, .82); backdrop-filter: blur(4px); }
.lb-panel { width: min(880px, 100%); padding: 18px 20px 20px; border: 1px solid rgba(213, 171, 84, .45); border-radius: 16px; background: linear-gradient(160deg, rgba(17, 48, 36, .98), rgba(5, 19, 14, .99) 72%); box-shadow: 0 28px 80px rgba(0, 0, 0, .62); color: #f4e8cc; text-align: left; }
.lb-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; }
.lb-eyebrow { margin: 0 0 2px; color: #d9b96a; font-size: 10px; letter-spacing: .32em; }
.lb-head h2 { margin: 0; font: 800 22px "Noto Serif SC", "Microsoft YaHei", serif; letter-spacing: .1em; }
.lb-stats { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin: 6px 0 0; color: #b9c8bc; font-size: 12px; }
.lb-stats b { color: #ffd873; font-size: 15px; font-variant-numeric: tabular-nums; }
.lb-stats i { width: 1px; height: 11px; background: rgba(213, 171, 84, .35); }
.lb-head-actions { display: flex; align-items: center; gap: 8px; flex: 0 0 auto; }
.lb-refresh { padding: 6px 12px; border: 1px solid rgba(213, 171, 84, .4); border-radius: 8px; background: transparent; color: #e8d4a2; font-size: 12px; cursor: pointer; }
.lb-refresh:hover:not(:disabled) { border-color: #dfbd68; color: #fff2cd; }
.lb-refresh:disabled { opacity: .55; cursor: default; }
.lb-close { width: 34px; height: 34px; border: 1px solid rgba(213, 171, 84, .4); border-radius: 8px; background: transparent; color: #e8d4a2; font-size: 20px; line-height: 1; cursor: pointer; }
.lb-note { margin: 10px 0 0; color: #96a89d; font-size: 11.5px; line-height: 1.5; }
.lb-error { margin: 8px 0 0; padding: 7px 10px; border: 1px solid rgba(224, 150, 110, .5); border-radius: 8px; background: rgba(82, 40, 24, .55); color: #ffd9c2; font-size: 12px; }
.lb-table-wrap { max-height: 58vh; margin-top: 10px; overflow: auto; border: 1px solid rgba(213, 171, 84, .22); border-radius: 10px; }
.lb-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.lb-table th { position: sticky; top: 0; z-index: 1; padding: 7px 8px; background: #0b2419; color: #d9b96a; font-weight: 700; font-size: 11px; letter-spacing: .08em; text-align: left; white-space: nowrap; }
.lb-table td { padding: 7px 8px; border-top: 1px solid rgba(213, 171, 84, .1); color: #dfe8df; white-space: nowrap; }
.lb-table tr.mine td { background: rgba(56, 110, 82, .32); color: #fff3d2; }
.lb-table tr.podium .lb-rank span { background: linear-gradient(135deg, #b98737, #f0d283); color: #1d2718; }
.lb-rank span { display: inline-grid; place-items: center; min-width: 24px; height: 24px; padding: 0 5px; border: 1px solid rgba(213, 171, 84, .35); border-radius: 999px; font-weight: 800; font-variant-numeric: tabular-nums; }
.lb-user { font-weight: 700; }
.lb-user em { margin-left: 5px; padding: 1px 5px; border-radius: 999px; background: rgba(223, 189, 104, .25); color: #ffd873; font-size: 10px; font-style: normal; }
.lb-char { display: flex; align-items: center; gap: 6px; }
.lb-char img { width: 22px; height: 22px; border: 1px solid rgba(213, 171, 84, .4); border-radius: 50%; object-fit: cover; }
.lb-region { display: inline-block; padding: 2px 8px; border: 1px solid rgba(213, 171, 84, .35); border-radius: 999px; font-size: 11px; }
.lb-region.region-world { border-color: #d9b96a; color: #ffe3a0; }
.lb-region.region-china { border-color: #9fd0b1; color: #d5f0df; }
.lb-region.region-jiangxi { border-color: #a9c3e8; color: #dbe8fb; }
.lb-num { font-variant-numeric: tabular-nums; }
.lb-empty { margin: 18px 0 6px; color: #9db0a2; font-size: 13px; text-align: center; }
@media (max-width: 640px) {
  .lb-panel { padding: 14px 12px 16px; }
  .lb-table { font-size: 11.5px; }
  .lb-table th, .lb-table td { padding: 6px 6px; }
}
</style>
