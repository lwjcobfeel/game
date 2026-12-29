<script setup lang="ts">
import { ref, watch } from 'vue'
import { defaultAvatarForSeat } from '../game/core/presentation/avatar'
import { displayImageSrc, materializedImageVersion } from '../game/core/presentation/imagePreload'
import type { GamePlayer } from '../game/core/contracts/types'
import type { TableThemeName } from './table/three/tableTheme'
import { scoreDirection } from '../theme/themeEventPresentation'

const props = withDefaults(defineProps<{
  player: GamePlayer
  active?: boolean
  actionActive?: boolean
  scoreDelta?: number
  scoreFlowId?: number
  position: string
  /** 手机上昵称不占位；点头像查看完整昵称。 */
  nicknameOnTap?: boolean
  dealer?: boolean
  themeName?: TableThemeName
  /** 主题表现头像覆盖，不修改权威玩家 avatar。 */
  avatarOverride?: string
  /** 分数单位（单机金额模式传「元」）；不传保持裸数字。 */
  scoreUnit?: string
  /** AI 思考气泡的台词（为空不显示）。 */
  thought?: string
  /** 气泡语气：calm / alert / happy。 */
  thoughtTone?: string
}>(), { active: false, actionActive: false, scoreDelta: 0, scoreFlowId: 0, dealer: false, avatarOverride: undefined, scoreUnit: '', thought: '', thoughtTone: 'calm' })

// 外部头像加载失败 → 回退到本地座位默认头像
// 已物化的头像用本地 blob（座位会随快照重建，避免每次重建都做一次协商校验）。
const nicknameOpen = ref(false)
function activateAvatar() {
  nicknameOpen.value = !nicknameOpen.value
}
const avatarSrc = ref(displayImageSrc(props.avatarOverride || props.player.avatar))
watch(() => [props.avatarOverride, props.player.avatar, materializedImageVersion.value], () => {
  avatarSrc.value = displayImageSrc(props.avatarOverride || props.player.avatar)
})
function onAvatarError() {
  avatarSrc.value = displayImageSrc(props.avatarOverride && avatarSrc.value !== props.player.avatar
    ? props.player.avatar
    : defaultAvatarForSeat(props.player.seat))
}
</script>

<template>
  <section class="player-seat" :class="[`seat-${position}`, { active, 'action-active': actionActive, 'nickname-open': nicknameOpen }]" :aria-label="player.name" :data-table-seat="player.seat">
    <div class="avatar-wrap">
      <span v-if="dealer" class="dealer-badge">庄</span>
      <button v-if="nicknameOnTap" type="button" class="avatar-button"
        :aria-label="`查看${player.name}的昵称`" :aria-expanded="nicknameOpen"
        @click.stop="activateAvatar" @keydown.esc="nicknameOpen = false" @blur="nicknameOpen = false">
        <img class="avatar" :src="avatarSrc" :alt="`${player.name}头像`" @error="onAvatarError" />
      </button>
      <img v-else class="avatar" :src="avatarSrc" :alt="`${player.name}头像`" @error="onAvatarError" />
      <div class="player-info">
        <strong><span class="player-name">{{ player.name }}</span></strong>
        <span>{{ player.score }}{{ scoreUnit }}</span>
      </div>
      <Transition name="ai-thought">
        <p v-if="thought" class="ai-thought" :class="[`tone-${thoughtTone || 'calm'}`]"
          :data-ai-thought="player.seat" role="status" aria-live="polite">{{ thought }}</p>
      </Transition>
      <Transition name="nickname-reveal">
        <div v-if="nicknameOpen && nicknameOnTap" class="nickname-popover" role="status" aria-live="polite">{{ player.name }}</div>
      </Transition>
      <slot name="footer" />
      <span v-if="active" class="turn-dot"></span>
      <Transition name="score-flow">
        <strong
          v-if="scoreDelta"
          :key="`${scoreFlowId}-${player.seat}`"
          class="score-delta"
          :class="scoreDirection(scoreDelta)"
          :data-score-direction="scoreDirection(scoreDelta)"
        >{{ scoreDelta > 0 ? '+' : '' }}{{ scoreDelta }}{{ scoreUnit }}</strong>
      </Transition>
    </div>
  </section>
</template>
