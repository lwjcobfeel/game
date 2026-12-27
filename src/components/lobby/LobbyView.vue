<script setup lang="ts">
import { computed, ref } from 'vue'
import LobbyAmbient from './LobbyAmbient.vue'
import AccountStatsCard from './AccountStatsCard.vue'
import RivalProgressCard from './RivalProgressCard.vue'
import RegionCollectionDialog from './RegionCollectionDialog.vue'
import AchievementWallDialog from './AchievementWallDialog.vue'
import SeasonStandingsDialog from './SeasonStandingsDialog.vue'
import SeasonFinalDialog from './SeasonFinalDialog.vue'
import LeaderboardDialog from './LeaderboardDialog.vue'
import type { RivalProgress } from '../../game/core/local/tableMoney'
import type { RivalWallItem } from '../../game/core/local/rivalProfiles'
import {
  REGIONS,
  REGION_IDS,
  type RegionId,
} from '../../game/core/local/tableCharacters'
import { RELEGATION_TARGET, canSwitchRegion, type RegionProgression } from '../../game/core/local/regionProgression'
import { DEFAULT_BASE_AMOUNT, isBroke, startingBalance } from '../../game/core/local/tableMoney'

interface AccountStatsView {
  rounds?: number
  wins?: number
  bankruptcies?: number
  clears?: number
}

interface RivalSeatView {
  name: string
  avatar?: string
  balance: number
  /** 累计存入（元） */
  banked?: number
  /** 本赛季当前对手出场局数（排名按场均净收益算） */
  rounds?: number
}

interface Props {
  /** 单机本地账号：当前角色名 / 头像 / 账号名 / 余额 / 存入；未登录（旧流程）时不传。 */
  accountName?: string
  accountEmoji?: string
  accountAvatar?: string
  accountUsername?: string
  accountStats?: AccountStatsView | null
  accountBalance?: number
  /** 对局进行中（有未打完存档）时不能换角色，破产重新开始后才解锁。 */
  canSwitchCharacter?: boolean
  /** 当前在座的对手（AI 名 / 头像 / 余额 / 存入），没有未打完存档时为空。 */
  rivals?: RivalSeatView[]
  /** 闯关进度：已击败 / 可上场总数 / 还需淘汰多少个对手进最后三人决赛。 */
  rivalProgress?: RivalProgress | null
  /** 本轮对手头像墙（在座 / 已击败 / 未上场）。 */
  rivalWall?: RivalWallItem[]
  /** 四赛区进度（当前赛区 / 赛季 / 冠军数 / 解锁角色 / 成就）。 */
  progression?: RegionProgression | null
  /** 晋级 / 降级 / 卫冕 / 新解锁与成就提示条。 */
  notice?: string
  /** 未打完的上次对局摘要；有值时「开始游戏」直接接着上次对局进入牌桌。 */
  savedMatchLabel?: string
  /** 云端保存状态文案 / 色调 / 是否正在保存。 */
  syncLabel?: string
  syncTone?: 'ok' | 'busy' | 'warn' | 'error'
  saveBusy?: boolean
  /** 破产待选择重新入场：总资产（存入 + 余额，负余额照扣）≥ 起始资金；未选择前存档保留。 */
  pendingReentry?: { cost: number; total: number; balance: number; banked: number } | null
}

const props = defineProps<Props>()
const emit = defineEmits<{
  startLocal: []
  reenter: []
  abandonReentry: []
  openReplay: []
  switchCharacter: []
  logoutAccount: []
  saveAccount: []
  dismissNotice: []
  switchRegion: [region: RegionId]
}>()

const clears = computed(() => Math.max(0, Math.floor(Number(props.accountStats?.clears) || 0)))
const aiStartBalance = computed(() => startingBalance())
const cycle = computed(() => Math.max(1, Math.floor(Number(props.progression?.season) || clears.value + 1)))
const balance = computed(() => Number.isFinite(props.accountBalance) ? Number(props.accountBalance) : startingBalance())
const broke = computed(() => isBroke(balance.value))

const currentRegion = computed<RegionId>(() => props.progression?.region ?? 'jian')
const currentRegionMeta = computed(() => REGIONS[currentRegion.value])
const championshipTotal = computed(() => REGION_IDS.reduce(
  (sum, id) => sum + Math.max(0, Math.floor(Number(props.progression?.championships?.[id]) || 0)),
  0,
))
function regionChampionships(id: RegionId): number {
  return Math.max(0, Math.floor(Number(props.progression?.championships?.[id]) || 0))
}
function regionReached(id: RegionId): boolean {
  return Boolean(props.progression?.unlockedRegions?.includes(id))
}
const collectionOpen = ref(false)
const standingsOpen = ref(false)
const lastSeasonOpen = ref(false)
const achievementOpen = ref(false)
const leaderboardOpen = ref(false)
/** 上一季最终赛区排名快照（晋级/留级/降级结算时写入；旧账号没有则为 null）。 */
const lastSeason = computed(() => props.progression?.lastSeason ?? null)
const lastSeasonLabel = computed(() => {
  const snap = lastSeason.value
  if (!snap) return ''
  const nextName = REGIONS[snap.nextRegion].name
  let outcome = '留级'
  if (snap.transition === 'promoted') outcome = `晋级${nextName}`
  else if (snap.transition === 'world-champion') outcome = '世界冠军'
  else if (snap.transition === 'world-defended') outcome = '卫冕'
  else if (snap.transition === 'world-relegated') outcome = `降级${nextName}`
  else if (snap.transition === 'relegated') outcome = `降级${nextName}`
  return `${REGIONS[snap.region].label} · 第 ${snap.season} 季 · 第 ${snap.humanRank} 名 · ${outcome}`
})
/** 待确认切回的已通关赛区（点赛区路线里的 ↺ 打开确认框）。 */
const pendingRegion = ref<RegionId | null>(null)
const highestRegion = computed<RegionId>(() => props.progression?.highestRegion ?? currentRegion.value)
const hasReplayable = computed(() => Boolean(props.progression)
  && !broke.value
  && REGION_IDS.some((id) => canSwitchRegion(props.progression!, id)))
/** 已到达（打通过）的非当前赛区且未破产：可点 ↺ 切回去重打。 */
function regionSwitchable(id: RegionId): boolean {
  const value = props.progression
  return Boolean(value) && !broke.value && canSwitchRegion(value, id)
}
function regionStepTitle(id: RegionId): string {
  if (id === currentRegion.value) return `当前在${REGIONS[id].name}`
  if (!regionReached(id)) return `还没到达${REGIONS[id].name}`
  if (broke.value) return `已破产：先点「重新开始」结算，再切换赛区`
  return `点 ↺ 回到${REGIONS[id].name}重打（按该赛区起始资金重开新一季）`
}
function confirmSwitchRegion() {
  const region = pendingRegion.value
  pendingRegion.value = null
  if (region) emit('switchRegion', region)
}

const demoteTarget = computed<RegionId>(() => RELEGATION_TARGET[currentRegion.value] ?? 'jian')
const startHint = computed(() => {
  if (broke.value) {
    return currentRegion.value === 'jian'
      ? '已破产 · 点击重新开始（吉安赛区强制重开，角色解锁与成就保留）'
      : `已破产 · 点击重新开始（降级至${REGIONS[demoteTarget.value].name}，按该级起始资金重新发放）`
  }
  if (props.savedMatchLabel) return `上次对局未打完 · 点击直接继续上次对局（${currentRegionMeta.value.name} · 第 ${cycle.value} 季）`
  return `${currentRegionMeta.value.name} · 第 ${cycle.value} 季 · 底注 ${DEFAULT_BASE_AMOUNT} 元 · 你和对手各 ${aiStartBalance.value} 元`
})
/** 放弃重新入场的淘汰后果提示（与「重新开始」的现行破产规则一致）。 */
const abandonReentryHint = computed(() => currentRegion.value === 'jian'
  ? '吉安赛区强制重开新一季，角色解锁与成就保留'
  : `降级至${REGIONS[demoteTarget.value].name}，按该级起始资金重新发放`)
</script>

<template>
  <section class="lobby">
    <LobbyAmbient />
    <header class="lobby-brand">
      <p class="eyebrow">JIAN MAHJONG COLLECTIONS</p>
      <h1>吉安<span>麻将</span></h1>
      <p class="subtitle">吉安推精 · 精致单机麻将</p>
    </header>

    <div class="lobby-layout">
      <div class="lobby-stack">
        <section class="lobby-card" aria-label="我的信息与对手进度">
          <h2 class="lobby-title" data-testid="lobby-title">
            <span class="lobby-title-wing" aria-hidden="true"></span>
            <span class="lobby-title-core">
              <strong>世界麻将争霸赛</strong>
              <small aria-hidden="true">WORLD MAHJONG CHAMPIONSHIP</small>
            </span>
            <span class="lobby-title-wing" aria-hidden="true"></span>
          </h2>
          <div class="region-bar" data-testid="region-bar">
            <div class="region-bar-head">
              <span class="region-badge" data-testid="region-current">{{ currentRegionMeta.name }}</span>
              <span class="region-season" data-testid="region-season">第 {{ cycle }} 季</span>
              <span v-if="championshipTotal" class="region-cups" data-testid="region-cups">🏆 已夺冠 {{ championshipTotal }} 次</span>
              <span class="region-blurb">{{ currentRegionMeta.blurb }}</span>
            </div>
            <ol class="region-steps" aria-label="四赛区闯关路线">
              <li
                v-for="(id, index) in REGION_IDS"
                :key="id"
                :class="{ current: id === currentRegion, reached: regionReached(id), switchable: regionSwitchable(id) }"
                :data-testid="`region-step-${id}`"
                :title="regionStepTitle(id)"
              >
                <button
                  v-if="regionSwitchable(id)"
                  type="button"
                  class="region-step-btn"
                  :data-testid="`region-step-switch-${id}`"
                  :aria-label="`回到${REGIONS[id].name}重打`"
                  @click="pendingRegion = id"
                >
                  <em>{{ index + 1 }}</em>
                  <span>
                    <b>{{ REGIONS[id].label }}</b>
                    <small v-if="regionChampionships(id)">🏆 {{ regionChampionships(id) }}</small>
                    <i class="region-step-replay" aria-hidden="true">↺</i>
                  </span>
                </button>
                <template v-else>
                  <em>{{ index + 1 }}</em>
                  <span>
                    <b>{{ REGIONS[id].label }}</b>
                    <small v-if="regionChampionships(id)">🏆 {{ regionChampionships(id) }}</small>
                  </span>
                </template>
              </li>
            </ol>
            <div class="region-links">
              <span v-if="hasReplayable" class="region-replay-tip">点 ↺ 可回已通关赛区重打</span>
              <button
                v-if="lastSeason"
                type="button"
                class="region-link region-link-final"
                data-testid="open-last-season"
                :title="`查看上季最终赛区排名（${lastSeasonLabel}）`"
                @click="lastSeasonOpen = true"
              >上季 {{ lastSeasonLabel }}</button>
              <button type="button" class="region-link" data-testid="open-standings" @click="standingsOpen = true">赛区排名</button>
              <button type="button" class="region-link" data-testid="open-collection" @click="collectionOpen = true">角色图鉴</button>
              <button type="button" class="region-link" data-testid="open-achievements" @click="achievementOpen = true">成就墙</button>
              <button type="button" class="region-link" data-testid="open-leaderboard" @click="leaderboardOpen = true">排行榜</button>
            </div>
          </div>

          <p v-if="notice" class="lobby-notice" role="status" data-testid="lobby-notice">
            <span>{{ notice }}</span>
            <button type="button" aria-label="关闭提示" data-testid="lobby-notice-close" @click="emit('dismissNotice')">×</button>
          </p>

          <AccountStatsCard
            :name="accountName"
            :username="accountUsername"
            :emoji="accountEmoji"
            :avatar="accountAvatar"
            :balance="accountBalance"
            :stats="accountStats"
            :can-switch-character="canSwitchCharacter"
            :sync-label="syncLabel"
            :sync-tone="syncTone"
            :save-busy="saveBusy"
            @switch-character="$emit('switchCharacter')"
            @logout-account="$emit('logoutAccount')"
            @save="$emit('saveAccount')"
          />
          <div class="lobby-card-divider" aria-hidden="true"></div>
          <RivalProgressCard
            :rivals="rivals"
            :progress="rivalProgress"
            :wall="rivalWall"
            :ai-initial-balance="aiStartBalance"
            :cycle="cycle"
          />
        </section>

        <div class="lobby-cta">
          <div v-if="pendingReentry" class="lobby-reentry" data-testid="lobby-reentry">
            <p class="lobby-reentry-note" role="status" data-testid="lobby-reentry-notice">
              已破产（余额不足 1 元）· 当前总资产 {{ pendingReentry.total }} 元 ≥ {{ pendingReentry.cost }} 元：可消耗 {{ pendingReentry.cost }} 元重新入场（余额 {{ pendingReentry.balance }} 元，剩余存入 {{ pendingReentry.banked }} 元）继续本赛季；放弃则判定淘汰（{{ abandonReentryHint }}）。
            </p>
            <button
              class="start-button"
              data-action-role="primary"
              data-testid="reenter-local"
              @click="emit('reenter')"
            >
              <b>消耗 {{ pendingReentry.cost }} 元重新入场</b>
              <span>余额 {{ pendingReentry.balance }} 元 · 剩余存入 {{ pendingReentry.banked }} 元 · 继续本赛季</span>
            </button>
            <button
              type="button"
              class="text-button lobby-abandon"
              data-testid="abandon-reentry-local"
              @click="emit('abandonReentry')"
            >放弃并淘汰（{{ abandonReentryHint }}）</button>
          </div>
          <button
            v-else
            class="start-button"
            :class="{ 'restart-button': broke }"
            data-action-role="primary"
            :data-testid="broke ? 'restart-local' : 'start-local'"
            @click="$emit('startLocal')"
          >
            <b>{{ broke ? '重新开始' : '开始游戏' }}</b>
            <span>{{ startHint }}</span>
          </button>

          <div class="lobby-links">
            <button class="text-button" data-action-role="light" data-testid="open-replay" @click="$emit('openReplay')">对局回放 →</button>
          </div>
        </div>
      </div>
    </div>

    <Teleport to="body">
      <div
        v-if="pendingRegion"
        class="region-switch-mask"
        role="dialog"
        aria-modal="true"
        aria-label="切换赛区"
        data-testid="region-switch-dialog"
        @click.self="pendingRegion = null"
      >
        <section class="region-switch-panel">
          <h2>回到{{ REGIONS[pendingRegion].name }}重打？</h2>
          <p>
            将在{{ REGIONS[pendingRegion].name }}开启第 {{ cycle + 1 }} 季：余额恢复为该赛区起始资金
            <b>{{ aiStartBalance }} 元</b>，当前（{{ currentRegionMeta.name }} · 第 {{ cycle }} 季）未打完的对局与累计输赢清零。
          </p>
          <p class="region-switch-keep">
            最高赛区记录、角色解锁、图鉴、成就与各赛区冠军数都保留{{
              pendingRegion === highestRegion ? '' : `；之后可随时在赛区路线切回${REGIONS[highestRegion].name}`
            }}。
          </p>
          <div class="region-switch-actions">
            <button type="button" class="region-switch-cancel" data-testid="region-switch-cancel" @click="pendingRegion = null">再想想</button>
            <button type="button" class="region-switch-confirm" data-testid="region-switch-confirm" @click="confirmSwitchRegion">确认切换</button>
          </div>
        </section>
      </div>
    </Teleport>

    <SeasonStandingsDialog :open="standingsOpen" @close="standingsOpen = false" />
    <SeasonFinalDialog :open="lastSeasonOpen" :snapshot="lastSeason" @close="lastSeasonOpen = false" />
    <RegionCollectionDialog :open="collectionOpen" @close="collectionOpen = false" />
    <AchievementWallDialog :open="achievementOpen" @close="achievementOpen = false" />
    <LeaderboardDialog :open="leaderboardOpen" @close="leaderboardOpen = false" />
  </section>
</template>

<style scoped>
/* 大厅：品牌区 + 单张信息卡（我的信息在上、对手墙在下）+ 居中开始游戏按钮。 */
.lobby-layout {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  width: min(1040px, 100%);
  min-height: 0;
  margin: 0 auto;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
.lobby-stack {
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: 100%;
  margin: auto 0;
}
.lobby-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 14px 20px;
  border: 1px solid color-mix(in srgb, var(--theme-border) 30%, transparent);
  border-radius: 16px;
  background: color-mix(in srgb, var(--theme-panel) 84%, transparent);
  box-shadow: 0 24px 64px rgba(0, 0, 0, .28), inset 0 1px rgba(255, 255, 255, .04);
  text-align: left;
}
.lobby-card-divider {
  height: 1px;
  margin: 12px 0 11px;
  background: linear-gradient(90deg, rgba(213, 171, 84, .06), rgba(213, 171, 84, .3) 14%, rgba(213, 171, 84, .3) 86%, rgba(213, 171, 84, .06));
}
.lobby-cta {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
}
.lobby-cta .start-button {
  width: min(560px, 100%);
  min-width: 0;
  min-height: 64px;
  padding: 10px 24px 9px;
}
.lobby-cta .start-button b { font-size: 25px; letter-spacing: .14em; text-indent: .14em; line-height: 1.15; }
.lobby-cta .start-button span { margin-top: 2px; font-size: 11px; letter-spacing: .04em; }
.lobby-cta .lobby-links { justify-content: center; margin-top: 0; }
.lobby-reentry {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  width: min(560px, 100%);
}
.lobby-reentry-note {
  margin: 0;
  padding: 8px 12px;
  border: 1px solid rgba(224, 138, 106, .55);
  border-radius: 8px;
  background: rgba(120, 42, 26, .28);
  color: #ffcdb4;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.5;
  letter-spacing: .02em;
  text-align: center;
}
.lobby-reentry .start-button { width: 100%; }
.lobby-reentry .lobby-abandon {
  padding: 4px 10px;
  font-size: 12px;
  color: #e0b295;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.lobby-reentry .lobby-abandon:hover { color: #ffe0c8; }

.start-button.restart-button {
  border-color: #d98a62;
  background: linear-gradient(135deg, #a5552f, #d98a62 48%, #8a3f22);
  color: #1d0d07;
}

/* 卡片顶部题头：金色渐变主标题 + 两侧细线菱形饰翼 + 英文小字衬底 */
.lobby-title {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  margin: 0 0 11px;
  text-align: center;
}
.lobby-title-wing {
  position: relative;
  flex: 0 1 210px;
  min-width: 24px;
  height: 1px;
}
.lobby-title-wing::before {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(90deg, rgba(213, 171, 84, 0), rgba(213, 171, 84, .55));
}
.lobby-title-wing::after {
  content: '';
  position: absolute;
  top: 50%;
  right: -1px;
  width: 5px;
  height: 5px;
  border: 1px solid rgba(232, 197, 118, .85);
  background: rgba(213, 171, 84, .38);
  transform: translateY(-50%) rotate(45deg);
}
.lobby-title-wing:last-child::before { transform: scaleX(-1); }
.lobby-title-wing:last-child::after { right: auto; left: -1px; }
.lobby-title-core { display: flex; flex-direction: column; align-items: center; gap: 3px; flex: 0 0 auto; }
.lobby-title-core strong {
  background: linear-gradient(180deg, #fff7dd 0%, #f7dc96 46%, #d9a946 80%, #b8852f 100%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  font: 900 clamp(18px, 1.9cqw, 23px)/1.15 "ZCOOL XiaoWei", "Noto Serif SC", serif;
  letter-spacing: .3em;
  margin-right: -.3em;
  filter: drop-shadow(0 2px 5px rgba(0, 0, 0, .5));
  white-space: nowrap;
}
.lobby-title-core small {
  color: #c7ad74;
  font: 600 8.5px/1 Georgia, "Times New Roman", serif;
  letter-spacing: .42em;
  margin-right: -.42em;
  white-space: nowrap;
}

/* 赛区进度条：当前赛区 / 第几季 / 四站路线 / 图鉴·成就·排行入口 */
.region-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 14px;
  padding-bottom: 10px;
  border-bottom: 1px solid rgba(213, 171, 84, .18);
}
.region-bar-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; min-width: 0; }
.region-badge {
  padding: 3px 10px;
  border: 1px solid rgba(213, 171, 84, .55);
  border-radius: 999px;
  background: linear-gradient(135deg, rgba(185, 135, 55, .32), rgba(14, 42, 30, .6));
  color: #ffe4a6;
  font: 700 14px "Noto Serif SC", "Microsoft YaHei", serif;
  letter-spacing: .1em;
}
.region-season { color: #d9c490; font-size: 12px; letter-spacing: .04em; }
.region-cups { color: #ffd873; font-size: 12px; font-weight: 700; }
.region-blurb { color: #9fb4a8; font-size: 11.5px; }
.region-steps { display: flex; align-items: center; gap: 6px; margin: 0 0 0 auto; padding: 0; list-style: none; }
.region-steps li { display: flex; align-items: center; gap: 5px; padding: 3px 9px 3px 4px; border: 1px solid rgba(213, 171, 84, .18); border-radius: 999px; color: #7f8f85; font-size: 11px; }
.region-steps li em { display: grid; place-items: center; width: 18px; height: 18px; border-radius: 50%; background: rgba(213, 171, 84, .12); font-size: 10px; font-style: normal; }
.region-steps li span { display: flex; align-items: center; gap: 4px; white-space: nowrap; }
.region-steps li b { font-weight: 700; letter-spacing: .04em; white-space: nowrap; }
.region-steps li small { color: #ffd873; font-size: 10px; }
.region-steps li.reached { border-color: rgba(213, 171, 84, .38); color: #d7c79c; }
.region-steps li.switchable { border-color: rgba(213, 171, 84, .55); color: #ecd9a8; cursor: pointer; }
.region-steps li.switchable:hover { border-color: #dfbd68; background: rgba(213, 171, 84, .14); color: #fff3d2; }
.region-step-btn {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 0;
  border: none;
  background: none;
  color: inherit;
  font: inherit;
  letter-spacing: inherit;
  cursor: pointer;
}
.region-step-replay { color: #ffd873; font-size: 11px; font-style: normal; line-height: 1; }
.region-steps li.current { border-color: #d9b96a; background: linear-gradient(180deg, rgba(52, 95, 72, .9), rgba(14, 40, 29, .95)); color: #fff3d2; box-shadow: 0 0 0 2px rgba(223, 189, 104, .16); }
.region-links { display: flex; align-items: center; gap: 6px; }
.region-replay-tip { color: #b9a577; font-size: 11px; letter-spacing: .02em; }
.region-link {
  padding: 4px 10px;
  border: 1px solid rgba(213, 171, 84, .34);
  border-radius: 999px;
  background: rgba(3, 16, 11, .45);
  color: #e8d4a2;
  font-size: 12px;
  letter-spacing: .04em;
  cursor: pointer;
}
.region-link:hover { border-color: #dfbd68; color: #fff3d2; }
.region-link-final {
  border-color: rgba(240, 210, 131, .68);
  background: linear-gradient(135deg, rgba(120, 92, 34, .55), rgba(15, 42, 29, .7));
  color: #ffe3a0;
  font-weight: 700;
}
.region-link-final:hover { border-color: #ffe3a0; box-shadow: 0 0 12px rgba(223, 189, 104, .25); }
.lobby-notice {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  margin: 10px 0 8px;
  padding: 8px 12px;
  border: 1px solid rgba(213, 171, 84, .45);
  border-radius: 10px;
  background: linear-gradient(135deg, rgba(50, 92, 66, .55), rgba(6, 24, 16, .7));
  color: #f6e8c4;
  font-size: 12.5px;
  line-height: 1.55;
}
.lobby-notice button {
  flex: 0 0 auto;
  width: 22px;
  height: 22px;
  border: none;
  border-radius: 50%;
  background: rgba(213, 171, 84, .16);
  color: #e8d4a2;
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}

/* 回到已通关赛区重打的二次确认弹窗 */
.region-switch-mask {
  position: fixed;
  z-index: 160;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px 12px calc(20px + var(--safe-bottom, 0px));
  background: rgba(3, 12, 9, .82);
  backdrop-filter: blur(4px);
}
.region-switch-panel {
  width: min(460px, 100%);
  padding: 18px 20px 16px;
  border: 1px solid rgba(213, 171, 84, .45);
  border-radius: 16px;
  background: linear-gradient(160deg, rgba(17, 48, 36, .98), rgba(5, 19, 14, .99) 72%);
  box-shadow: 0 28px 80px rgba(0, 0, 0, .62);
  color: #f4e8cc;
  text-align: left;
}
.region-switch-panel h2 {
  margin: 0 0 8px;
  color: #ffe4a6;
  font: 700 17px "Noto Serif SC", "Microsoft YaHei", serif;
  letter-spacing: .06em;
}
.region-switch-panel p { margin: 0 0 8px; color: #d9cdb0; font-size: 13px; line-height: 1.6; }
.region-switch-panel b { color: #ffd873; }
.region-switch-panel .region-switch-keep { color: #9fb4a8; font-size: 12px; }
.region-switch-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
.region-switch-actions button {
  padding: 7px 16px;
  border-radius: 999px;
  font-size: 13px;
  letter-spacing: .04em;
  cursor: pointer;
}
.region-switch-cancel { border: 1px solid rgba(213, 171, 84, .32); background: transparent; color: #d9c490; }
.region-switch-cancel:hover { border-color: rgba(213, 171, 84, .6); color: #fff3d2; }
.region-switch-confirm { border: 1px solid #dfbd68; background: linear-gradient(180deg, rgba(210, 160, 62, .92), rgba(140, 95, 30, .95)); color: #1d1505; font-weight: 700; }
.region-switch-confirm:hover { filter: brightness(1.08); }

/* 手机竖屏：卡片内边距收紧，按钮保持整宽可点 */
@container game (max-width: 700px) {
  .lobby-stack { gap: 12px; }
  .lobby-card { padding: 12px 12px 11px; border-radius: 12px; }
  .lobby-card-divider { margin: 10px 0 9px; }
  .lobby-title { gap: 8px; margin-bottom: 8px; }
  .lobby-title-wing { flex-basis: 48px; min-width: 12px; }
  .lobby-title-core { gap: 2px; }
  .lobby-title-core strong { font-size: 17px; letter-spacing: .2em; margin-right: -.2em; }
  .lobby-title-core small { font-size: 7.5px; letter-spacing: .26em; margin-right: -.26em; }
  .lobby-cta .start-button { width: 100%; min-height: 56px; padding: 8px 14px 7px; }
  .lobby-cta .start-button b { font-size: 21px; }
  .region-steps { margin-left: 0; width: 100%; flex-wrap: wrap; }
  .region-links { width: 100%; flex-wrap: wrap; }
  .region-replay-tip { flex: 1 1 100%; order: -1; }
  .region-link { flex: 1 1 0; text-align: center; padding: 5px 4px; }
}

/* 矮屏横屏（手机/平板横置）：品牌收成一行小字、卡片与按钮全面压缩，整屏一屏放完 */
@container game (max-height: 460px) {
  .lobby-stack { gap: 5px; }
  .lobby-card { padding: 5px 8px; border-radius: 10px; }
  .lobby-card-divider { margin: 5px 0 5px; }
  /* 品牌缩小为单行：保留吉安麻将字样，只占一行高度，把空间让给题头与开始按钮 */
  .lobby-brand { display: flex; align-items: baseline; gap: 10px; margin: 0 auto 4px; }
  .lobby-brand .eyebrow { display: none; }
  .lobby-brand h1 { margin: 0; font-size: 21px; line-height: 1; letter-spacing: .1em; margin-right: -.1em; text-shadow: 0 2px 8px #000; }
  .lobby-brand .subtitle { margin: 0; font-size: 10px; letter-spacing: .1em; text-align: left; text-align-last: left; }
  .lobby-title { gap: 8px; margin-bottom: 6px; }
  .lobby-title-wing { flex-basis: 120px; min-width: 16px; }
  .lobby-title-core { gap: 1px; }
  .lobby-title-core strong { font-size: 15px; letter-spacing: .2em; margin-right: -.2em; }
  .lobby-title-core small { font-size: 7px; letter-spacing: .22em; margin-right: -.22em; }
  .lobby-cta { gap: 2px; }
  .lobby-cta .start-button { width: min(380px, 100%); min-height: 40px; padding: 3px 12px 3px; }
  .lobby-cta .start-button b { font-size: 17px; line-height: 1.1; }
  .lobby-cta .start-button span { margin-top: 0; font-size: 9.5px; line-height: 1.2; }
  .lobby-cta .lobby-links .text-button { font-size: 11px; }
  .region-bar { padding-bottom: 5px; gap: 4px 8px; }
  .region-blurb { display: none; }
  .region-steps li { padding: 1px 6px 1px 2px; }
  .region-replay-tip { display: none; }
  .region-links .region-link { font-size: 10.5px; padding: 2px 6px; }
}

/* ── 大厅氛围点缀：背景光尘层之上的鎏金流光 / 扫光 / 外发光，全部不接收指针事件 ── */
.lobby > .lobby-brand,
.lobby > .lobby-layout {
  position: relative;
  z-index: 1;
}

/* 题头「世界麻将争霸赛」：高光带叠在原有纵向金色渐变上，周期性从左扫到右 */
.lobby-title-core strong {
  background-image:
    linear-gradient(105deg, transparent 38%, rgba(255, 252, 233, .9) 50%, transparent 62%),
    linear-gradient(180deg, #fff7dd 0%, #f7dc96 46%, #d9a946 80%, #b8852f 100%);
  background-size: 240% 100%, 100% 100%;
  background-repeat: no-repeat;
  background-position: 100% 0, 0 0;
  animation: lobby-title-shine 7s ease-in-out infinite;
}
@keyframes lobby-title-shine {
  0%, 16% { background-position: 100% 0, 0 0; }
  62%, 100% { background-position: -100% 0, 0 0; }
}

/* 信息卡上沿：一道呼吸的细金线 */
.lobby-card {
  position: relative;
}
.lobby-card::before {
  content: '';
  position: absolute;
  top: -1px;
  left: 14%;
  right: 14%;
  height: 1px;
  border-radius: 999px;
  background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--theme-accent) 88%, #fff) 50%, transparent);
  opacity: .5;
  pointer-events: none;
  animation: lobby-card-edge 6.5s ease-in-out infinite;
}
@keyframes lobby-card-edge {
  0%, 100% { opacity: .28; left: 20%; right: 20%; }
  50% { opacity: .9; left: 7%; right: 7%; }
}

/* 开始按钮：一道缓慢扫过的柔光；默认墨玉主题再加金色外发光呼吸 */
.lobby-cta .start-button {
  position: relative;
  overflow: hidden;
}
.lobby-cta .start-button::after {
  content: '';
  position: absolute;
  top: -35%;
  bottom: -35%;
  left: 0;
  width: 30%;
  background: linear-gradient(100deg, transparent, rgba(255, 253, 240, .85), transparent);
  transform: translateX(-140%) skewX(-18deg);
  pointer-events: none;
  mix-blend-mode: soft-light;
  animation: lobby-cta-sheen 5.6s ease-in-out infinite;
}
@keyframes lobby-cta-sheen {
  0%, 42% { transform: translateX(-140%) skewX(-18deg); }
  74%, 100% { transform: translateX(460%) skewX(-18deg); }
}
:global(.game-app[data-table-theme="jade"] .lobby-cta > .start-button) {
  animation: lobby-cta-glow 3.8s ease-in-out infinite;
}
@keyframes lobby-cta-glow {
  0%, 100% {
    box-shadow: 0 7px 24px rgba(0, 0, 0, .4), inset 0 1px rgba(255, 255, 255, .5), 0 0 0 0 rgba(223, 189, 104, 0);
  }
  50% {
    box-shadow: 0 7px 26px rgba(0, 0, 0, .4), inset 0 1px rgba(255, 255, 255, .5), 0 0 26px 3px rgba(223, 189, 104, .34);
  }
}

@media (prefers-reduced-motion: reduce) {
  .lobby-title-core strong,
  .lobby-card::before,
  .lobby-cta .start-button::after,
  :global(.game-app[data-table-theme="jade"] .lobby-cta > .start-button) {
    animation: none !important;
  }
  .lobby-title-core strong {
    background-image: linear-gradient(180deg, #fff7dd 0%, #f7dc96 46%, #d9a946 80%, #b8852f 100%);
  }
  .lobby-cta .start-button::after { display: none; }
}
</style>
