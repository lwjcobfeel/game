<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { BASE_SCORE } from '../../game/core/rules/rules'
import type { GamePhase } from '../../game/core/contracts/gamePort'
import { BGM_TRACKS, useAudioControls } from '../../game/core/presentation/useAudio'
import { TABLE_THEME_OPTIONS, type TableThemeName } from '../table/three/tableTheme'
import { saveTableThemePreference } from '../table/three/tableThemePreference'
import { THEME_PRESENTATIONS } from '../../theme/themePresentation'
import TableControlIcon from '../table/TableControlIcon.vue'

interface Props {
  phase: GamePhase
  hasPlayers: boolean
  matchName: string
  roundLabel: string
  honba: number
  /** 庄家姓名；连庄时拼在「N连庄」后面。 */
  dealerName?: string
  baseScore?: number
  /** 金额模式顶栏徽章文案（如「底注 1元」）；不给时沿用「底分N」。 */
  baseLabel?: string
  /** 金额模式顶栏对手进度徽章（如「还差 10 个对手 · 进入终局结算」）。 */
  rivalLabel?: string
  themeName: TableThemeName
  /** 本地账号手动保存：给了文案才显示「保存」按钮。 */
  saveLabel?: string
  saveDirty?: boolean
  saveTitle?: string
  saveBusy?: boolean
  /** 大厅模式：右上角只保留「保存」与「设置」两个按钮，主题/声音/规则收进设置弹窗。 */
  settingsOnly?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  baseScore: BASE_SCORE,
  dealerName: '',
  saveLabel: '',
  saveDirty: false,
  saveTitle: '',
  saveBusy: false,
  settingsOnly: false,
})
const emit = defineEmits<{
  openRules: []
  openSettings: []
  changeTheme: [theme: TableThemeName]
  saveAccount: []
}>()

const themeMenuOpen = ref(false)
const audioMenuOpen = ref(false)
const themePicker = ref<HTMLElement | null>(null)
const audioPicker = ref<HTMLElement | null>(null)
const { soundOn, bgmOn, effectsOn, bgmTrack, setBgmTrack } = useAudioControls()
const bgmTracks = BGM_TRACKS.map((track) => ({ ...track }))
const hasAudibleAudio = computed(() => soundOn.value && (bgmOn.value || effectsOn.value))
/** 当前庄家文案：如「庄家 张三」；未知庄家名时为空。 */
const dealerLabel = computed(() => (props.dealerName ? `庄家 ${props.dealerName}` : ''))
/** 连庄次数文案：如「3连庄」；未连庄时为空。 */
const honbaText = computed(() => (props.honba ? `${props.honba}连庄` : ''))
/** 顶栏局数胶囊：如「第68局 · 庄家 张三 · 3连庄」；「无限局」不展示，未连庄时不显示连庄段。 */
const roundSummary = computed(() => [
  props.matchName && props.matchName !== '无限局' ? props.matchName : '',
  props.roundLabel,
  dealerLabel.value,
  honbaText.value,
].filter(Boolean).join(' · '))
/** 亮牌阶段替代胶囊的徽章文案：如「庄家 张三 · 3连庄」。 */
const honbaBadgeLabel = computed(() => [dealerLabel.value, honbaText.value].filter(Boolean).join(' · '))
const themeOptions = TABLE_THEME_OPTIONS.map((option) => ({
  ...option,
  previewUrl: THEME_PRESENTATIONS[option.value].identity.previewUrl,
  previewBackground: THEME_PRESENTATIONS[option.value].shell.pageBackground,
}))

function hideBrokenPreview(event: Event) {
  ;(event.currentTarget as HTMLImageElement).hidden = true
}

function chooseTheme(theme: TableThemeName) {
  themeMenuOpen.value = false
  if (theme !== props.themeName) {
    saveTableThemePreference(theme)
    emit('changeTheme', theme)
  }
}

function closeThemeMenu(event: PointerEvent) {
  const target = event.target as Node
  if (!themePicker.value?.contains(target)) themeMenuOpen.value = false
  if (!audioPicker.value?.contains(target)) audioMenuOpen.value = false
}

function toggleThemeMenu() {
  audioMenuOpen.value = false
  themeMenuOpen.value = !themeMenuOpen.value
}

function toggleAudioMenu() {
  themeMenuOpen.value = false
  audioMenuOpen.value = !audioMenuOpen.value
}

function closeMenusOnEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  themeMenuOpen.value = false
  audioMenuOpen.value = false
}

onMounted(() => {
  document.addEventListener('pointerdown', closeThemeMenu)
  document.addEventListener('keydown', closeMenusOnEscape)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', closeThemeMenu)
  document.removeEventListener('keydown', closeMenusOnEscape)
})
</script>

<template>
  <header
    class="top-bar"
    :data-sound-enabled="soundOn ? 'true' : 'false'"
    :data-bgm-enabled="bgmOn ? 'true' : 'false'"
    :data-effects-enabled="effectsOn ? 'true' : 'false'"
  >
    <div v-if="hasPlayers" class="table-meta">
      <div class="round-info">{{ roundSummary }}</div>
      <div class="base-score-badge">
        <span>{{ baseLabel ?? `底分${baseScore}` }}</span>
        <span v-if="rivalLabel" class="badge-rival" data-testid="rival-badge">{{ rivalLabel }}</span>
        <span v-if="honba" class="badge-honba">{{ honbaBadgeLabel }}</span>
      </div>
    </div>
    <nav>
      <button
        v-if="saveLabel"
        type="button"
        class="topbar-control save-account-control"
        :class="{ dirty: saveDirty, busy: saveBusy }"
        data-testid="header-save-account"
        :title="saveTitle || '保存进度到云端'"
        :aria-label="saveTitle || '保存进度到云端'"
        :disabled="saveBusy"
        @click="emit('saveAccount')"
      >
        <TableControlIcon name="save" />
      </button>
      <button
        v-if="settingsOnly"
        type="button"
        class="topbar-control"
        aria-label="设置"
        title="设置"
        data-testid="open-settings"
        @click="emit('openSettings')"
      >
        <TableControlIcon name="settings" />
      </button>
      <template v-else>
      <div ref="themePicker" class="theme-picker">
        <button
          type="button"
          class="theme-toggle topbar-control"
          aria-label="切换牌桌主题"
          aria-haspopup="menu"
          :aria-expanded="themeMenuOpen"
          title="切换牌桌主题"
          @click.stop="toggleThemeMenu"
        >
          <TableControlIcon name="theme" />
        </button>
        <div v-if="themeMenuOpen" class="theme-menu" role="menu" aria-label="牌桌主题">
          <p>牌桌主题</p>
          <button
            v-for="option in themeOptions"
            :key="option.value"
            :class="{ active: option.value === themeName }"
            role="menuitemradio"
            :aria-checked="option.value === themeName"
            @click="chooseTheme(option.value)"
          >
            <span class="theme-card-preview" :style="{ background: option.previewBackground }" aria-hidden="true">
              <img :src="option.previewUrl" alt="" loading="lazy" @error="hideBrokenPreview" />
            </span>
            <span class="theme-card-copy"><strong>{{ option.label }}</strong><small>{{ option.description }}</small></span>
            <i aria-hidden="true"></i>
          </button>
        </div>
      </div>
      <div ref="audioPicker" class="audio-picker">
        <button
          type="button"
          class="topbar-control"
          aria-label="声音设置"
          :aria-expanded="audioMenuOpen"
          title="声音设置"
          @click.stop="toggleAudioMenu"
        >
          <TableControlIcon :name="hasAudibleAudio ? 'audio' : 'mute'" />
        </button>
        <div v-if="audioMenuOpen" class="audio-menu" role="group" aria-label="声音设置">
          <p>声音设置</p>
          <button role="switch" :aria-checked="soundOn" @click="soundOn = !soundOn">
            <span><strong>声音总开关</strong><small>同时控制 BGM 与音效</small></span>
            <i :class="{ active: soundOn }" aria-hidden="true"></i>
          </button>
          <button role="switch" :aria-checked="bgmOn" :disabled="!soundOn" @click="bgmOn = !bgmOn">
            <span><strong>BGM</strong><small>牌桌背景音乐</small></span>
            <i :class="{ active: bgmOn }" aria-hidden="true"></i>
          </button>
          <button role="switch" :aria-checked="effectsOn" :disabled="!soundOn" @click="effectsOn = !effectsOn">
            <span><strong>音效</strong><small>牌声、提示音与角色语音</small></span>
            <i :class="{ active: effectsOn }" aria-hidden="true"></i>
          </button>
          <div v-if="bgmTracks.length > 1" class="audio-tracks" role="group" aria-label="BGM 曲目">
            <p>BGM 曲目</p>
            <button
              v-for="track in bgmTracks"
              :key="track.file"
              type="button"
              role="menuitemradio"
              :aria-checked="bgmTrack === track.file"
              :class="{ active: bgmTrack === track.file }"
              :disabled="!soundOn || !bgmOn"
              @click="setBgmTrack(track.file)"
            >
              <span><strong>{{ track.label }}</strong><small>{{ track.description }}</small></span>
              <i aria-hidden="true"></i>
            </button>
          </div>
        </div>
      </div>
      <button type="button" class="topbar-control" aria-label="查看规则" title="查看规则" @click="emit('openRules')">
        <TableControlIcon name="rules" />
      </button>
      </template>
    </nav>
  </header>
</template>

<style scoped>
.save-account-control::after {
  content: "";
  position: absolute;
  top: 6px;
  right: 6px;
  width: 6px;
  height: 6px;
  border: 1px solid rgba(4, 18, 13, .9);
  border-radius: 50%;
  background: #7fbf95;
  opacity: 0;
  transform: scale(.5);
  transition: opacity .16s ease, transform .16s ease, background-color .16s ease;
  pointer-events: none;
}
.save-account-control.dirty::after {
  background: #f0a55e;
  box-shadow: 0 0 6px rgba(232, 166, 94, .85);
  opacity: 1;
  transform: scale(1);
}
.save-account-control.busy .table-control-icon { opacity: .5; animation: save-pulse 1s ease-in-out infinite; }
.save-account-control.dirty:not(:disabled) { color: #ffd9a0; }
@keyframes save-pulse {
  0%, 100% { opacity: .35; }
  50% { opacity: .85; }
}
.audio-tracks { display: grid; gap: 2px; margin-top: 6px; padding-top: 6px; border-top: 1px solid rgba(213, 171, 84, .22); }
.audio-tracks > p { margin: 2px 7px 4px; color: var(--theme-accent-text); font-size: 11px; letter-spacing: .12em; white-space: nowrap; }
.audio-tracks button { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; min-height: 34px; padding: 5px 8px; border: 1px solid transparent; border-radius: 6px; background: transparent; text-align: left; cursor: pointer; }
.audio-tracks button:hover:not(:disabled) { border-color: color-mix(in srgb, var(--theme-border) 48%, transparent); background: color-mix(in srgb, var(--theme-accent) 12%, transparent); }
.audio-tracks button:disabled { opacity: .46; cursor: not-allowed; }
.audio-tracks strong { display: block; color: var(--theme-text); font: 700 13px "Noto Serif SC", serif; }
.audio-tracks small { display: block; margin-top: 1px; color: var(--theme-text-muted); font-size: 10px; white-space: nowrap; }
.audio-tracks button > i { flex: 0 0 auto; width: 9px; height: 9px; border: 1px solid #84785e; border-radius: 50%; box-shadow: inset 0 0 0 2px #092018; }
.audio-tracks button.active > i { border-color: var(--theme-accent); background: var(--theme-accent); }
</style>
