<script setup lang="ts">
import { computed } from 'vue'
import type { LocalAccountProfile, CloudConflict } from '../../account/local/localAccountStore'
import { characterById } from '../../game/core/local/tableCharacters'
import { isBroke } from '../../game/core/local/tableMoney'

const props = defineProps<{
  conflict: CloudConflict
  /** 当前这台设备上的档案（有未保存改动）。 */
  local: LocalAccountProfile | null
}>()

const emit = defineEmits<{ keepLocal: []; loadCloud: [] }>()

const rows = computed(() => {
  const local = props.local
  const cloud = props.conflict.cloud
  const side = (profile: LocalAccountProfile | null) => {
    if (!profile) return null
    const character = characterById(profile.characterId)?.name ?? '未选角色'
    const saved = profile.savedMatch
    return {
      character,
      balance: isBroke(profile.balance) ? '已破产' : `${Math.round(profile.balance)} 元`,
      rounds: `${profile.stats.rounds} 局 · 胡 ${profile.stats.wins}`,
      netScore: `${profile.stats.netScore > 0 ? '+' : ''}${Math.round(profile.stats.netScore)} 元`,
      savedMatch: saved ? `第 ${saved.round} 局` : '无',
    }
  }
  const localView = side(local)
  const cloudView = side(cloud)
  return [
    { key: 'character', label: '角色', local: localView?.character ?? '—', cloud: cloudView?.character ?? '—' },
    { key: 'balance', label: '余额', local: localView?.balance ?? '—', cloud: cloudView?.balance ?? '—' },
    { key: 'rounds', label: '战绩', local: localView?.rounds ?? '—', cloud: cloudView?.rounds ?? '—' },
    { key: 'netScore', label: '累计输赢', local: localView?.netScore ?? '—', cloud: cloudView?.netScore ?? '—' },
    { key: 'savedMatch', label: '未打完的牌局', local: localView?.savedMatch ?? '—', cloud: cloudView?.savedMatch ?? '—' },
  ]
})
</script>

<template>
  <div class="conflict-mask" role="dialog" aria-modal="true" aria-label="云端进度冲突" data-testid="account-conflict-dialog">
    <section class="conflict-card">
      <header class="conflict-head">
        <p class="conflict-eyebrow">进度不一致</p>
        <h2>云端进度已在别的设备更新</h2>
        <p class="conflict-desc">你这台设备上还有没保存的改动，云端也有一份更新的进度。请选一份保留，另一份会被替换，不会自动覆盖。</p>
      </header>

      <table class="conflict-table">
        <thead>
          <tr>
            <th scope="col">项目</th>
            <th scope="col" data-testid="conflict-local-header">本机（未保存）</th>
            <th scope="col" data-testid="conflict-cloud-header">云端（第 {{ conflict.cloudRev }} 版）</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.key">
            <th scope="row">{{ row.label }}</th>
            <td :data-testid="`conflict-local-${row.key}`">{{ row.local }}</td>
            <td :data-testid="`conflict-cloud-${row.key}`">{{ row.cloud }}</td>
          </tr>
        </tbody>
      </table>

      <div class="conflict-actions">
        <button type="button" class="conflict-btn cloud" data-testid="conflict-load-cloud" @click="emit('loadCloud')">
          <strong>载入云端进度</strong>
          <small>放弃这台设备上没保存的改动</small>
        </button>
        <button type="button" class="conflict-btn local" data-testid="conflict-keep-local" @click="emit('keepLocal')">
          <strong>保留本机进度</strong>
          <small>用这台设备的进度覆盖云端</small>
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.conflict-mask {
  position: fixed;
  z-index: 155;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(2, 10, 7, .82);
  color: var(--theme-text, #f8f3df);
}
.conflict-card {
  width: min(560px, 100%);
  max-height: min(88vh, 680px);
  overflow-y: auto;
  padding: 18px 18px 16px;
  border: 1px solid rgba(213, 171, 84, .6);
  border-radius: 14px;
  background: linear-gradient(158deg, rgba(22, 58, 43, .98), rgba(6, 22, 16, .99) 72%);
  box-shadow: 0 24px 70px rgba(0, 0, 0, .7), inset 0 1px rgba(255, 255, 255, .06);
}
.conflict-eyebrow { margin: 0 0 2px; color: #dfbd68; font-size: 11px; letter-spacing: .24em; }
.conflict-head h2 { margin: 0; color: #f5e8c4; font: 800 19px/1.3 "Noto Serif SC", "Microsoft YaHei", serif; letter-spacing: .06em; }
.conflict-desc { margin: 6px 0 12px; color: #b9c8bc; font-size: 12.5px; line-height: 1.6; }
.conflict-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.conflict-table th, .conflict-table td { padding: 7px 8px; border-bottom: 1px solid rgba(213, 171, 84, .16); text-align: left; vertical-align: top; }
.conflict-table thead th { color: #dfbd68; font-size: 11px; font-weight: 700; letter-spacing: .06em; }
.conflict-table tbody th { color: #93a79b; font-weight: 600; white-space: nowrap; }
.conflict-table tbody td { color: #f1e5c6; line-height: 1.45; }
.conflict-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 14px; }
.conflict-btn {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px 12px;
  border-radius: 9px;
  border: 1px solid rgba(213, 171, 84, .45);
  color: #f7edd2;
  text-align: left;
  cursor: pointer;
}
.conflict-btn strong { font: 800 14px/1.3 "Noto Serif SC", "Microsoft YaHei", serif; letter-spacing: .06em; }
.conflict-btn small { font-size: 11px; line-height: 1.4; opacity: .82; }
.conflict-btn.cloud { background: linear-gradient(150deg, rgba(34, 74, 56, .92), rgba(10, 30, 22, .98)); }
.conflict-btn.local { border-color: #d2aa58; background: linear-gradient(150deg, #b98737, #d9b65d 52%, #956622); color: #182218; }
.conflict-btn:hover { filter: brightness(1.08); }
@media (max-width: 460px) {
  .conflict-actions { grid-template-columns: 1fr; }
}
</style>
