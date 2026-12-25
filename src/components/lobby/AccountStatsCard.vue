<script setup lang="ts">
import { computed } from 'vue'
import { isBroke, startingBalance } from '../../game/core/local/tableMoney'

interface AccountStatsView {
  rounds?: number
  wins?: number
  bankruptcies?: number
  clears?: number
}

const props = defineProps<{
  name?: string
  username?: string
  emoji?: string
  avatar?: string
  balance?: number
  stats?: AccountStatsView | null
  /** 对局进行中（有未打完存档）时为 false：不能中途换角色，破产重新开始后才解锁。 */
  canSwitchCharacter?: boolean
  /** 云端保存状态文案（如「已保存 12:30」「离线中，联网后会自动保存」）。 */
  syncLabel?: string
  syncTone?: 'ok' | 'busy' | 'warn' | 'error'
  saveBusy?: boolean
}>()

const emit = defineEmits<{ switchCharacter: []; logoutAccount: []; save: [] }>()

const canSwitch = computed(() => props.canSwitchCharacter !== false)
function requestSwitchCharacter() {
  if (!canSwitch.value) return
  emit('switchCharacter')
}

const balance = computed(() => (Number.isFinite(props.balance) ? Math.round(Number(props.balance)) : startingBalance()))
const broke = computed(() => isBroke(balance.value))
const statItems = computed(() => {
  const stats = props.stats
  const value = (raw: unknown) => Math.max(0, Math.floor(Number(raw) || 0))
  return [
    { key: 'rounds', label: '局数', value: value(stats?.rounds) },
    { key: 'wins', label: '胡牌', value: value(stats?.wins) },
    { key: 'bankruptcies', label: '破产', value: value(stats?.bankruptcies) },
    { key: 'clears', label: '通关', value: value(stats?.clears) },
  ]
})
</script>

<template>
  <article v-if="name" class="account-card lobby-account" data-testid="lobby-account">
    <header class="account-head">
      <span class="account-avatar-frame">
        <img v-if="avatar" class="account-avatar" :src="avatar" alt="" aria-hidden="true">
        <span v-else class="account-avatar account-avatar-fallback" aria-hidden="true">{{ emoji }}</span>
      </span>
      <div class="account-identity">
        <strong class="account-name">{{ name }}</strong>
        <div class="account-sub">
          <span v-if="username" class="account-username">账号 {{ username }}</span>
          <i v-if="username" class="account-sub-sep" aria-hidden="true"></i>
          <button
            type="button"
            class="account-link"
            :class="{ locked: !canSwitch }"
            data-testid="switch-character"
            :aria-disabled="!canSwitch"
            :title="canSwitch ? '更换本家角色' : '对局进行中，破产重新开始后才能更换角色'"
            @click="requestSwitchCharacter"
          >换个角色<span v-if="!canSwitch" class="account-link-lock" aria-hidden="true">🔒</span></button>
          <i class="account-sub-sep" aria-hidden="true"></i>
          <button type="button" class="account-link" data-testid="logout-account" @click="$emit('logoutAccount')">退出登录</button>
        </div>
      </div>
    </header>

    <div class="account-overview">
      <div class="account-balance" :class="{ broke }" data-testid="lobby-balance">
        <span class="account-balance-label">余额</span>
        <strong v-if="broke" class="account-balance-value">已破产</strong>
        <strong v-else class="account-balance-value">{{ balance }}<small> 元</small></strong>
      </div>
      <dl class="account-stats">
        <div
          v-for="item in statItems"
          :key="item.key"
          class="account-stat"
          :class="[`is-${item.key}`, { 'has-value': item.value > 0 }]"
          :data-testid="`account-stat-${item.key}`"
        >
          <dt>{{ item.label }}</dt>
          <dd>{{ item.value }}</dd>
        </div>
      </dl>
    </div>

    <div v-if="syncLabel" class="account-sync" :class="`tone-${syncTone ?? 'ok'}`">
      <span class="account-sync-text" data-testid="account-sync-status">{{ syncLabel }}</span>
      <button
        type="button" class="account-save-btn" data-testid="save-account"
        :disabled="saveBusy" @click="emit('save')"
      >{{ saveBusy ? '保存中…' : '保存进度' }}</button>
    </div>
  </article>
</template>

<style scoped>
/* 大厅单卡上段：横向一行展示头像/身份、余额、四项战绩与同步状态。 */
.account-card {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
  text-align: left;
}
.account-head {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 0 0 auto;
  min-width: 232px;
}
.account-avatar-frame {
  position: relative;
  flex: 0 0 auto;
  width: 46px;
  height: 46px;
  padding: 2px;
  border-radius: 50%;
  background: linear-gradient(150deg, #f4d78d, #b07f32 55%, #6f4a1c);
  box-shadow: 0 3px 10px rgba(0, 0, 0, .36);
}
.account-avatar {
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  border-radius: 50%;
  background: #0a2018;
  object-fit: cover;
  font-size: 22px;
  line-height: 1;
}
.account-identity { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.account-name {
  color: #f7e8c3;
  font: 800 18px "Noto Serif SC", "Microsoft YaHei", serif;
  letter-spacing: .06em;
  line-height: 1.2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.account-sub {
  display: flex;
  align-items: center;
  gap: 6px;
  color: #9fb4a8;
  font-size: 11px;
  line-height: 1.3;
  letter-spacing: .02em;
  white-space: nowrap;
}
.account-username {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.account-sub-sep {
  flex: 0 0 auto;
  width: 1px;
  height: 9px;
  background: rgba(213, 171, 84, .32);
}
.account-link {
  flex: 0 0 auto;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--theme-accent-text, #dfbd68);
  font: inherit;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: color .15s ease;
}
.account-link:hover { color: #ffe6a5; }
.account-link.locked,
.account-link.locked:hover { color: #7f8c82; cursor: not-allowed; }
.account-link-lock { margin-left: 1px; font-size: .9em; opacity: .85; }

.account-overview {
  display: flex;
  align-items: stretch;
  gap: 8px;
  flex: 1 1 auto;
  min-width: 0;
}
.account-balance {
  display: flex;
  flex: 0 0 108px;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 1px;
  padding: 5px 12px;
  border: 1px solid rgba(213, 171, 84, .42);
  border-radius: 10px;
  background: linear-gradient(150deg, rgba(154, 108, 44, .42), rgba(24, 40, 26, .55));
  box-shadow: inset 0 1px rgba(255, 255, 255, .07);
}
.account-balance-label {
  color: #cdb377;
  font-size: 10px;
  letter-spacing: .16em;
  line-height: 1.2;
}
.account-balance-value {
  color: #ffe6a5;
  font: 900 24px/1.1 "Noto Serif SC", "Microsoft YaHei", serif;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  text-shadow: 0 1px 6px rgba(0, 0, 0, .4);
}
.account-balance-value small { font-size: 12px; font-weight: 700; opacity: .85; }
.account-balance.broke {
  border-color: rgba(224, 138, 106, .62);
  background: linear-gradient(150deg, rgba(140, 50, 32, .5), rgba(34, 18, 12, .62));
}
.account-balance.broke .account-balance-label { color: #d99a84; }
.account-balance.broke .account-balance-value {
  color: #ffb596;
  font-size: 16px;
  letter-spacing: .06em;
}

.account-stats {
  display: grid;
  flex: 1 1 auto;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, .07);
  border-radius: 10px;
  background: rgba(2, 14, 10, .48);
}
.account-stat {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  min-width: 0;
  padding: 5px 2px;
}
.account-stat + .account-stat { border-left: 1px solid rgba(255, 255, 255, .07); }
.account-stat dt {
  color: #9db2a5;
  font-size: 10px;
  letter-spacing: .06em;
  line-height: 1.2;
  white-space: nowrap;
}
.account-stat dd {
  margin: 0;
  color: #e9dab6;
  font: 800 19px/1.15 "Noto Serif SC", "Microsoft YaHei", serif;
  font-variant-numeric: tabular-nums;
}
.account-stat.is-wins.has-value dd { color: #ffd98a; }
.account-stat.is-bankruptcies.has-value dd { color: #f0a585; }
.account-stat.is-clears.has-value dd { color: #9ee0b4; }

.account-sync {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 10px;
  padding-left: 14px;
  border-left: 1px solid rgba(213, 171, 84, .16);
}
.account-sync-text {
  max-width: 150px;
  color: #9fb4a8;
  font-size: 11.5px;
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.account-sync.tone-busy .account-sync-text { color: #dfc684; }
.account-sync.tone-warn .account-sync-text { color: #e8b37a; }
.account-sync.tone-error .account-sync-text { color: #f19c90; }
.account-save-btn {
  flex: 0 0 auto;
  padding: 5px 12px;
  border: 1px solid rgba(213, 171, 84, .55);
  border-radius: 999px;
  background: linear-gradient(180deg, rgba(52, 96, 72, .9), rgba(14, 40, 29, .95));
  color: #f4e4bb;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: .04em;
  line-height: 1.3;
  white-space: nowrap;
  cursor: pointer;
}
.account-save-btn:hover:not(:disabled) { border-color: #e2bf72; color: #ffe9b0; }
.account-save-btn:disabled { opacity: .6; cursor: default; }

/* 窄屏（竖屏手机）：身份一行、余额+战绩一行、同步一行 */
@container game (max-width: 700px) {
  .account-card {
    flex-wrap: wrap;
    gap: 8px 10px;
  }
  .account-head { flex: 1 1 100%; min-width: 0; }
  .account-overview { flex: 1 1 100%; }
  .account-balance { flex-basis: 92px; padding: 4px 9px; }
  .account-balance-value { font-size: 20px; }
  .account-sync {
    flex: 1 1 100%;
    justify-content: space-between;
    padding: 7px 0 0;
    border-top: 1px solid rgba(213, 171, 84, .16);
    border-left: 0;
  }
  .account-sync-text { max-width: none; }
}

/* 矮屏横屏：保持一行，压缩头像与数值 */
@container game (max-height: 460px) {
  .account-card { gap: 8px; }
  .account-head { gap: 6px; min-width: 0; flex: 0 1 auto; }
  .account-avatar-frame { width: 32px; height: 32px; padding: 1.5px; }
  .account-avatar { font-size: 16px; }
  .account-name { font-size: 13.5px; }
  .account-sub { gap: 4px; font-size: 9.5px; }
  .account-overview { gap: 4px; }
  .account-balance { flex-basis: 74px; padding: 2px 7px; border-radius: 6px; }
  .account-balance-label { font-size: 8px; letter-spacing: .1em; }
  .account-balance-value { font-size: 15px; }
  .account-balance.broke .account-balance-value { font-size: 11px; letter-spacing: .04em; }
  .account-stats { border-radius: 6px; }
  .account-stat { padding: 2px 1px 3px; }
  .account-stat dt { font-size: 8.5px; letter-spacing: .02em; }
  .account-stat dd { font-size: 13px; }
  .account-sync { gap: 6px; padding-left: 8px; }
  .account-sync-text { max-width: 84px; font-size: 9.5px; }
  .account-save-btn { padding: 3px 8px; font-size: 9.5px; }
}
</style>
