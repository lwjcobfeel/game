<script setup lang="ts">
import { computed } from 'vue'
import { localAccountStore } from '../../account/local/localAccountStore'
import { ACHIEVEMENTS, type AchievementDef } from '../../game/core/local/achievements'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const account = localAccountStore.current
const unlocked = computed<Record<string, number>>(() => account.value?.progression?.achievements ?? {})
const groups: AchievementDef['group'][] = ['赛区', '牌局', '图鉴', '历程']
const grouped = computed(() => groups.map((group) => ({
  group,
  items: ACHIEVEMENTS.filter((item) => item.group === group),
})))
const unlockedCount = computed(() => ACHIEVEMENTS.filter((item) => Boolean(unlocked.value[item.id])).length)
const percent = computed(() => Math.round(unlockedCount.value / ACHIEVEMENTS.length * 100))

function unlockedAt(id: string): string {
  const ts = unlocked.value[id]
  if (!ts) return ''
  const date = new Date(ts)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
</script>

<template>
  <Teleport to="body">
  <div v-if="props.open" class="ach-mask" role="dialog" aria-modal="true" aria-label="成就墙" data-testid="achievement-dialog" @click.self="emit('close')">
    <section class="ach-panel">
      <header class="ach-head">
        <div>
          <p class="ach-eyebrow">ACHIEVEMENTS</p>
          <h2>成就墙</h2>
          <p class="ach-sub">已达成 {{ unlockedCount }} / {{ ACHIEVEMENTS.length }}（{{ percent }}%）</p>
        </div>
        <button type="button" class="ach-close" data-testid="achievement-close" aria-label="关闭成就墙" @click="emit('close')">×</button>
      </header>

      <div class="ach-progress" role="progressbar" aria-label="成就进度" :aria-valuemin="0" :aria-valuemax="ACHIEVEMENTS.length" :aria-valuenow="unlockedCount">
        <i :style="{ width: `${percent}%` }"></i>
      </div>

      <div class="ach-scroll">
        <section v-for="section in grouped" :key="section.group" class="ach-section">
          <h3>{{ section.group }}</h3>
          <ul class="ach-grid">
            <li
              v-for="item in section.items"
              :key="item.id"
              class="ach-item"
              :class="{ unlocked: Boolean(unlocked[item.id]) }"
              :data-testid="`achievement-${item.id}`"
            >
              <span class="ach-icon" aria-hidden="true">{{ unlocked[item.id] ? item.icon : '🔒' }}</span>
              <span class="ach-copy">
                <strong>{{ item.name }}</strong>
                <small>{{ item.desc }}</small>
                <em v-if="unlocked[item.id]">达成于 {{ unlockedAt(item.id) }}</em>
                <em v-else>未达成</em>
              </span>
            </li>
          </ul>
        </section>
      </div>
    </section>
  </div>
  </Teleport>
</template>

<style scoped>
.ach-mask { position: fixed; z-index: 150; inset: 0; display: flex; align-items: flex-start; justify-content: center; overflow-y: auto; padding: 24px 12px calc(24px + var(--safe-bottom, 0px)); background: rgba(3, 12, 9, .82); backdrop-filter: blur(4px); }
.ach-panel { width: min(920px, 100%); padding: 18px 20px 20px; border: 1px solid rgba(213, 171, 84, .45); border-radius: 16px; background: linear-gradient(160deg, rgba(17, 48, 36, .98), rgba(5, 19, 14, .99) 72%); box-shadow: 0 28px 80px rgba(0, 0, 0, .62); color: #f4e8cc; text-align: left; }
.ach-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.ach-eyebrow { margin: 0 0 2px; color: #d9b96a; font-size: 10px; letter-spacing: .32em; }
.ach-head h2 { margin: 0; font: 800 22px "Noto Serif SC", "Microsoft YaHei", serif; letter-spacing: .1em; }
.ach-sub { margin: 4px 0 0; color: #a9bcae; font-size: 12px; }
.ach-close { flex: 0 0 auto; width: 34px; height: 34px; border: 1px solid rgba(213, 171, 84, .4); border-radius: 8px; background: transparent; color: #e8d4a2; font-size: 20px; line-height: 1; cursor: pointer; }
.ach-close:hover { border-color: #dfbd68; color: #fff2cd; }
.ach-progress { height: 7px; margin: 12px 0 14px; overflow: hidden; border-radius: 99px; background: rgba(2, 14, 10, .66); }
.ach-progress i { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, #b98737, #f0d283); }
.ach-scroll { max-height: 60vh; overflow-y: auto; padding-right: 4px; }
.ach-section h3 { margin: 0 0 7px; color: #dfc07a; font: 700 13px "Noto Serif SC", "Microsoft YaHei", serif; letter-spacing: .14em; }
.ach-section + .ach-section { margin-top: 14px; }
.ach-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 8px; margin: 0; padding: 0; list-style: none; }
.ach-item { display: flex; align-items: flex-start; gap: 9px; padding: 9px 10px; border: 1px solid rgba(213, 171, 84, .16); border-radius: 10px; background: rgba(3, 16, 11, .5); opacity: .72; }
.ach-item.unlocked { border-color: rgba(213, 171, 84, .5); background: linear-gradient(160deg, rgba(31, 72, 52, .78), rgba(6, 22, 15, .88)); opacity: 1; }
.ach-icon { flex: 0 0 auto; display: grid; place-items: center; width: 34px; height: 34px; border: 1px solid rgba(213, 171, 84, .3); border-radius: 50%; background: rgba(2, 12, 8, .7); font-size: 17px; }
.ach-copy { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.ach-copy strong { color: #f4e7c6; font-size: 13px; letter-spacing: .04em; }
.ach-copy small { color: #9db0a2; font-size: 11px; line-height: 1.45; }
.ach-copy em { margin-top: 2px; color: #8fa095; font-size: 10px; font-style: normal; }
.ach-item.unlocked .ach-copy em { color: #d9b96a; }
@media (max-width: 640px) {
  .ach-panel { padding: 14px 12px 16px; }
  .ach-grid { grid-template-columns: 1fr; }
  .ach-scroll { max-height: 62vh; }
}
</style>
