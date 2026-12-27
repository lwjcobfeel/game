<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import TableControlIcon from '../table/TableControlIcon.vue'
import { BGM_TRACKS, useAudioControls } from '../../game/core/presentation/useAudio'
import { TABLE_THEME_OPTIONS, type TableThemeName } from '../table/three/tableTheme'
import { saveTableThemePreference } from '../table/three/tableThemePreference'
import { THEME_PRESENTATIONS } from '../../theme/themePresentation'
import { startingBalance } from '../../game/core/local/tableMoney'

const props = withDefaults(defineProps<{
  open: boolean
  themeName: TableThemeName
  /** 重置后恢复的起始资金（元）：1000 元。 */
  restartBalance?: number
  /** 当前账号是否已登录。 */
  hasAccount?: boolean
  /** 是否已退出排行榜（默认 false：参与排行榜）。 */
  leaderboardOptOut?: boolean
}>(), { restartBalance: startingBalance(), hasAccount: false, leaderboardOptOut: false })

const emit = defineEmits<{
  close: []
  changeTheme: [theme: TableThemeName]
  openRules: []
  resetProgress: []
  'update:leaderboardOptOut': [value: boolean]
}>()

const { soundOn, bgmOn, effectsOn, bgmTrack, setBgmTrack } = useAudioControls()
const bgmTracks = BGM_TRACKS.map((track) => ({ ...track }))
const themeOptions = TABLE_THEME_OPTIONS.map((option) => ({
  ...option,
  previewUrl: THEME_PRESENTATIONS[option.value].identity.previewUrl,
  previewBackground: THEME_PRESENTATIONS[option.value].shell.pageBackground,
}))
const resetConfirm = ref(false)
const resetConfirmBox = ref<HTMLElement | null>(null)

function hideBrokenPreview(event: Event) {
  ;(event.currentTarget as HTMLImageElement).hidden = true
}

function chooseTheme(theme: TableThemeName) {
  if (theme === props.themeName) return
  saveTableThemePreference(theme)
  emit('changeTheme', theme)
}

function confirmReset() {
  resetConfirm.value = false
  emit('resetProgress')
}

watch(resetConfirm, async (confirming) => {
  if (!confirming) return
  await nextTick()
  resetConfirmBox.value?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
})

watch(() => props.open, (open) => {
  if (!open) resetConfirm.value = false
})

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !props.open) return
  if (resetConfirm.value) resetConfirm.value = false
  else emit('close')
}

onMounted(() => document.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))
</script>

<template>
    <Transition name="settings-fade">
      <div
        v-if="open"
        class="settings-backdrop"
        data-testid="lobby-settings"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lobby-settings-title"
        @click.self="emit('close')"
      >
        <section class="settings-card">
          <header class="settings-head">
            <div>
              <p class="settings-eyebrow">SETTINGS</p>
              <h2 id="lobby-settings-title">设置</h2>
            </div>
            <button
              type="button"
              class="settings-close"
              aria-label="关闭设置"
              data-testid="close-settings"
              @click="emit('close')"
            ><TableControlIcon name="close" /></button>
          </header>

          <div class="settings-body">
            <section class="settings-section" aria-label="牌桌主题">
              <h3>牌桌主题</h3>
              <div class="settings-theme-grid">
                <button
                  v-for="option in themeOptions"
                  :key="option.value"
                  type="button"
                  class="settings-theme-card"
                  :class="{ active: option.value === themeName }"
                  role="menuitemradio"
                  :aria-checked="option.value === themeName"
                  :data-testid="`settings-theme-${option.value}`"
                  @click="chooseTheme(option.value)"
                >
                  <span class="theme-thumb" :style="{ background: option.previewBackground }" aria-hidden="true">
                    <img :src="option.previewUrl" alt="" loading="lazy" @error="hideBrokenPreview" />
                  </span>
                  <span class="theme-copy">
                    <strong>{{ option.label }}</strong>
                    <small>{{ option.description }}</small>
                  </span>
                  <i aria-hidden="true"></i>
                </button>
              </div>
            </section>

            <section class="settings-section" aria-label="声音设置">
              <h3>声音</h3>
              <div class="settings-switches">
                <button
                  type="button" role="switch" :aria-checked="soundOn"
                  data-testid="settings-sound"
                  @click="soundOn = !soundOn"
                >
                  <span><strong>声音总开关</strong><small>同时控制 BGM 与音效</small></span>
                  <i :class="{ active: soundOn }" aria-hidden="true"></i>
                </button>
                <button
                  type="button" role="switch" :aria-checked="bgmOn" :disabled="!soundOn"
                  data-testid="settings-bgm"
                  @click="bgmOn = !bgmOn"
                >
                  <span><strong>BGM</strong><small>牌桌背景音乐</small></span>
                  <i :class="{ active: bgmOn }" aria-hidden="true"></i>
                </button>
                <button
                  type="button" role="switch" :aria-checked="effectsOn" :disabled="!soundOn"
                  data-testid="settings-effects"
                  @click="effectsOn = !effectsOn"
                >
                  <span><strong>音效</strong><small>牌声与提示音</small></span>
                  <i :class="{ active: effectsOn }" aria-hidden="true"></i>
                </button>
              </div>
              <div v-if="bgmTracks.length > 1" class="settings-tracks" role="group" aria-label="BGM 曲目">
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
            </section>

            <section class="settings-section" aria-label="玩法规则">
              <h3>玩法规则</h3>
              <button
                type="button"
                class="settings-action"
                data-testid="settings-open-rules"
                @click="emit('openRules')"
              >
                <span>查看吉安推精玩法说明</span><i aria-hidden="true">→</i>
              </button>
            </section>

            <section class="settings-section" aria-label="排行榜设置">
              <h3>排行榜</h3>
              <div v-if="hasAccount" class="settings-switches">
                <button
                  type="button" role="switch" :aria-checked="!leaderboardOptOut"
                  data-testid="settings-leaderboard"
                  @click="emit('update:leaderboardOptOut', !leaderboardOptOut)"
                >
                  <span><strong>参与排行榜</strong><small>公开显示用户名、本家角色、最高赛区、冠军数与胡牌数；关闭后从榜单隐藏</small></span>
                  <i :class="{ active: !leaderboardOptOut }" aria-hidden="true"></i>
                </button>
              </div>
              <p v-else class="settings-hint">登录账号后可设置是否参与排行榜。</p>
            </section>

            <section class="settings-section" aria-label="重置进度">
              <h3>重置进度</h3>
              <template v-if="!hasAccount">
                <p class="settings-hint">登录账号后可重置本轮进度。</p>
              </template>
              <template v-else-if="resetConfirm">
                <div ref="resetConfirmBox" class="settings-reset-confirm" role="alertdialog" aria-label="确认重置本轮进度">
                  <p>
                    将清空未打完的对局与当前赛季进度，余额恢复为起始资金
                    <b>{{ restartBalance }} 元</b>，累计输赢清零；账号、赛区、角色解锁、图鉴与成就保留。
                  </p>
                  <div class="settings-reset-actions">
                    <button type="button" class="danger" data-testid="confirm-reset-progress" @click="confirmReset">确认重置</button>
                    <button type="button" data-testid="cancel-reset-progress" @click="resetConfirm = false">取消</button>
                  </div>
                </div>
              </template>
              <template v-else>
                <p class="settings-hint">清空未打完的存档与当前赛季进度，重新从本赛季对手池第一位开始；赛区进度、角色解锁、图鉴与成就保留。</p>
                <button
                  type="button"
                  class="settings-action danger-ghost"
                  data-testid="settings-reset-progress"
                  @click="resetConfirm = true"
                >
                  <span>重置本轮进度</span><i aria-hidden="true">↺</i>
                </button>
              </template>
            </section>
          </div>
        </section>
      </div>
    </Transition>
</template>

<style scoped>
.settings-backdrop {
  position: fixed;
  z-index: 130;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: max(14px, var(--safe-top)) max(14px, var(--safe-right)) max(14px, var(--safe-bottom)) max(14px, var(--safe-left));
  background: rgba(2, 8, 6, .68);
  backdrop-filter: blur(3px);
}
.settings-card {
  display: flex;
  flex-direction: column;
  width: min(540px, 100%);
  max-height: calc(100dvh - var(--safe-top) - var(--safe-bottom) - 28px);
  margin: auto;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--theme-border) 68%, transparent);
  border-radius: 16px;
  background: var(--theme-tooltip);
  color: var(--theme-text);
  box-shadow: 0 24px 72px rgba(0, 0, 0, .68), inset 0 1px rgba(255, 255, 255, .05);
  text-align: left;
}
.settings-head {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 14px 16px 12px 20px;
  border-bottom: 1px solid color-mix(in srgb, var(--theme-border) 30%, transparent);
}
.settings-eyebrow {
  margin: 0 0 2px;
  color: var(--theme-accent-text);
  font-size: 9px;
  letter-spacing: .34em;
}
.settings-head h2 {
  margin: 0;
  color: var(--theme-text);
  font: 800 20px "Noto Serif SC", "Microsoft YaHei", serif;
  letter-spacing: .12em;
}
.settings-close {
  display: grid;
  place-items: center;
  flex: none;
  width: var(--control-hit-target, 38px);
  height: var(--control-hit-target, 38px);
  padding: 0;
  border: 1px solid color-mix(in srgb, var(--theme-border) 48%, transparent);
  border-radius: 10px;
  background: color-mix(in srgb, var(--theme-panel) 72%, transparent);
  color: var(--theme-text);
  cursor: pointer;
}
.settings-close:hover { border-color: var(--theme-accent); }
.settings-close :deep(.table-control-icon) { width: 17px; }
.settings-body {
  flex: 1;
  min-height: 0;
  padding: 2px 20px 14px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--theme-accent) 55%, transparent) transparent;
}
.settings-section {
  padding: 10px 0 0;
}
.settings-section + .settings-section {
  margin-top: 10px;
  border-top: 1px solid color-mix(in srgb, var(--theme-border) 22%, transparent);
}
.settings-section h3 {
  margin: 0 0 6px;
  color: var(--theme-accent-text);
  font: 700 13px "Noto Serif SC", "Microsoft YaHei", serif;
  letter-spacing: .1em;
}
.settings-hint {
  margin: 0 0 8px;
  color: var(--theme-text-muted);
  font-size: 11.5px;
  line-height: 1.55;
}

/* 牌桌主题：三张预览卡并排，窄屏自动换列 */
.settings-theme-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.settings-theme-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  padding: 7px 7px 8px;
  border: 1px solid color-mix(in srgb, var(--theme-border) 28%, transparent);
  border-radius: 10px;
  background: color-mix(in srgb, var(--theme-panel) 62%, transparent);
  color: var(--theme-text);
  text-align: left;
  cursor: pointer;
  transition: border-color .15s ease, background .15s ease;
}
.settings-theme-card:hover { border-color: color-mix(in srgb, var(--theme-accent) 65%, transparent); }
.settings-theme-card.active {
  border-color: var(--theme-accent);
  background: color-mix(in srgb, var(--theme-accent) 14%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--theme-accent) 28%, transparent);
}
.theme-thumb {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 7;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--theme-border) 36%, transparent);
  border-radius: 6px;
}
.theme-thumb img { display: block; width: 100%; height: 100%; object-fit: cover; }
.theme-copy { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.theme-copy strong { color: var(--theme-text); font: 700 12.5px "Noto Serif SC", "Microsoft YaHei", serif; }
.theme-copy small {
  display: -webkit-box;
  overflow: hidden;
  color: var(--theme-text-muted);
  font-size: 9.5px;
  line-height: 1.3;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.settings-theme-card > i {
  position: absolute;
  top: 11px;
  right: 11px;
  width: 12px;
  height: 12px;
  border: 1px solid color-mix(in srgb, var(--theme-border) 60%, transparent);
  border-radius: 50%;
  background: rgba(5, 20, 14, .72);
  box-shadow: 0 1px 4px rgba(0, 0, 0, .4);
}
.settings-theme-card.active > i {
  border-color: var(--theme-accent);
  background: var(--theme-accent);
  box-shadow: inset 0 0 0 2.5px color-mix(in srgb, var(--theme-panel) 88%, transparent);
}

/* 声音开关 */
.settings-switches {
  display: grid;
  gap: 3px;
}
.settings-switches button,
.settings-tracks button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  padding: 5px 10px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: color-mix(in srgb, var(--theme-panel) 46%, transparent);
  color: var(--theme-text);
  text-align: left;
  cursor: pointer;
}
.settings-switches button:hover:not(:disabled),
.settings-tracks button:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--theme-border) 48%, transparent);
  background: color-mix(in srgb, var(--theme-accent) 12%, transparent);
}
.settings-switches button:disabled,
.settings-tracks button:disabled { opacity: .46; cursor: not-allowed; }
.settings-switches strong,
.settings-tracks strong { display: block; color: var(--theme-text); font: 700 13px "Noto Serif SC", "Microsoft YaHei", serif; }
.settings-switches small,
.settings-tracks small { display: block; margin-top: 1px; color: var(--theme-text-muted); font-size: 10px; }
.settings-switches button > i {
  position: relative;
  display: block;
  flex: 0 0 auto;
  width: 32px;
  height: 18px;
  border: 1px solid color-mix(in srgb, var(--theme-border) 48%, transparent);
  border-radius: 99px;
  background: var(--theme-panel-elevated);
  transition: background .18s ease, border-color .18s ease;
}
.settings-switches button > i::after {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--theme-text-muted);
  transition: transform .18s ease, background .18s ease;
}
.settings-switches button > i.active {
  border-color: var(--theme-accent);
  background: color-mix(in srgb, var(--theme-accent) 30%, transparent);
}
.settings-switches button > i.active::after {
  background: var(--theme-accent);
  transform: translateX(14px);
}
.settings-tracks {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px dashed color-mix(in srgb, var(--theme-border) 22%, transparent);
}
.settings-tracks > p {
  grid-column: 1 / -1;
  margin: 0 2px 0;
  color: var(--theme-accent-text);
  font-size: 10px;
  letter-spacing: .12em;
}
.settings-tracks button { min-width: 0; padding: 5px 8px; overflow: hidden; }
.settings-tracks button > span { min-width: 0; overflow: hidden; }
.settings-tracks button small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.settings-tracks button > i {
  display: block;
  flex: 0 0 auto;
  width: 9px;
  height: 9px;
  border: 1px solid #84785e;
  border-radius: 50%;
  box-shadow: inset 0 0 0 2px var(--theme-panel);
}
.settings-tracks button.active > i {
  border-color: var(--theme-accent);
  background: var(--theme-accent);
}

/* 动作按钮（规则 / 重置） */
.settings-action {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  min-height: 34px;
  padding: 6px 12px;
  border: 1px solid color-mix(in srgb, var(--theme-border) 48%, transparent);
  border-radius: 9px;
  background: color-mix(in srgb, var(--theme-panel) 58%, transparent);
  color: var(--theme-accent-text);
  font-size: 12.5px;
  font-weight: 700;
  letter-spacing: .04em;
  cursor: pointer;
}
.settings-action:hover {
  border-color: var(--theme-accent);
  background: color-mix(in srgb, var(--theme-accent) 14%, transparent);
}
.settings-action > i { font-style: normal; font-size: 14px; opacity: .85; }
.settings-action.danger-ghost {
  border-color: color-mix(in srgb, #d98a62 40%, transparent);
  color: #e8ab8f;
  background: color-mix(in srgb, #7a2f1c 16%, transparent);
}
.settings-action.danger-ghost:hover {
  border-color: #d98a62;
  background: color-mix(in srgb, #a5552f 24%, transparent);
  color: #ffd2bc;
}
.settings-reset-confirm {
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, #d98a62 45%, transparent);
  border-radius: 9px;
  background: color-mix(in srgb, #5a2415 22%, transparent);
}
.settings-reset-confirm p {
  margin: 0 0 9px;
  color: #f1d3c4;
  font-size: 11.5px;
  line-height: 1.6;
}
.settings-reset-confirm b { color: #ffe6a5; }
.settings-reset-actions { display: flex; gap: 8px; }
.settings-reset-actions button {
  flex: 1;
  min-height: 34px;
  border: 1px solid color-mix(in srgb, var(--theme-border) 40%, transparent);
  border-radius: 7px;
  background: color-mix(in srgb, var(--theme-panel) 72%, transparent);
  color: var(--theme-text);
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}
.settings-reset-actions button.danger {
  border-color: #d98a62;
  background: linear-gradient(180deg, #a5552f, #7f3c22);
  color: #ffe9dc;
}

@media (max-width: 520px) {
  .settings-body { padding: 2px 14px 14px; }
  .settings-head { padding: 12px 12px 10px 16px; }
  .settings-theme-grid { gap: 6px; }
  .theme-copy small { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .settings-backdrop,
  .settings-theme-card,
  .settings-switches button > i,
  .settings-switches button > i::after { transition: none; animation: none; }
}

.settings-fade-enter-active,
.settings-fade-leave-active { transition: opacity .16s ease; }
.settings-fade-enter-from,
.settings-fade-leave-to { opacity: 0; }
</style>
