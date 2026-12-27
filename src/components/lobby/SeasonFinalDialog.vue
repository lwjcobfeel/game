<script setup lang="ts">
import { computed } from 'vue'
import SeasonFinalBoard from './SeasonFinalBoard.vue'
import {
  REGIONS,
  type RegionId,
} from '../../game/core/local/tableCharacters'
import type { SeasonFinalSnapshot } from '../../game/core/local/regionProgression'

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

        <SeasonFinalBoard :snapshot="snapshot" />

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
  .sf-footer { flex-direction: column-reverse; }
  .sf-btn { width: 100%; }
}
</style>
