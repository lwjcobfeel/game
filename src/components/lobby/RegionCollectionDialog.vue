<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { localAccountStore } from '../../account/local/localAccountStore'
import {
  CHARACTERS_BY_REGION,
  REGION_IDS,
  REGIONS,
  characterById,
  type RegionId,
} from '../../game/core/local/tableCharacters'
import {
  collectionProgress,
  seasonSettlementLeftover,
  unlockPriceFor,
} from '../../game/core/local/regionProgression'
import { startingBalance } from '../../game/core/local/tableMoney'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const account = localAccountStore.current
const progression = computed(() => account.value?.progression ?? null)
const seatBalance = computed(() => startingBalance())
const banked = computed(() => Math.max(0, Math.round(Number(account.value?.savedMatch?.banked?.[0]) || 0)))
/** 角色解锁金：历史赛季/赛区结算时转入，专用于图鉴解锁角色（当前赛季余额与存入不可用来解锁）。 */
const unlockFunds = computed(() => Math.max(0, Math.round(Number(progression.value?.unlockFunds) || 0)))
/** 本季结余：赛季结算时超出起始资金的部分会转入角色解锁金（用于提示玩家钱不会凭空清零）。 */
const seasonLeftover = computed(() => seasonSettlementLeftover(account.value?.balance ?? seatBalance.value, banked.value))

const activeRegion = ref<RegionId>('jian')
const message = ref('')
const messageTone = ref<'ok' | 'warn'>('ok')

watch(() => props.open, (open) => {
  if (!open) return
  message.value = ''
  const region = progression.value?.region ?? 'jian'
  activeRegion.value = region
})

watch(progression, (value) => {
  if (!value) return
  if (!value.unlockedRegions.includes(activeRegion.value)) activeRegion.value = value.region
})

const characters = computed(() => CHARACTERS_BY_REGION[activeRegion.value] ?? [])
const ownedSet = computed(() => new Set(progression.value?.unlockedCharacters ?? []))
const regionProgress = computed(() => (
  progression.value
    ? collectionProgress(progression.value, activeRegion.value)
    : { owned: 0, total: characters.value.length }
))
const regionReached = computed(() => Boolean(progression.value?.unlockedRegions.includes(activeRegion.value)))
const currentCharacterId = computed(() => account.value?.characterId ?? '')
const canSwitch = computed(() => {
  const saved = account.value?.savedMatch
  return !saved || (account.value?.balance ?? 0) < 1
})

function regionTabLabel(region: RegionId): string {
  const progress = progression.value ? collectionProgress(progression.value, region) : { owned: 0, total: 0 }
  return `${REGIONS[region].name} ${progress.owned}/${progress.total}`
}

function isUnlocked(characterId: string): boolean {
  return ownedSet.value.has(characterId)
}

function priceOf(characterId: string): number {
  return unlockPriceFor(characterId)
}

function canBuy(characterId: string): boolean {
  if (!regionReached.value || isUnlocked(characterId)) return false
  return unlockFunds.value >= priceOf(characterId)
}

/** 还差多少解锁金才买得起（买得起返回 0）。 */
function shortfallOf(characterId: string): number {
  return Math.max(0, priceOf(characterId) - unlockFunds.value)
}

/** 当前赛区里现在就能用解锁金解锁的角色数。 */
const affordableCount = computed(() => (
  regionReached.value
    ? characters.value.filter((item) => !isUnlocked(item.id) && canBuy(item.id)).length
    : 0
))

function buy(characterId: string) {
  const result = localAccountStore.buyCharacter(characterId)
  if (!result.ok) {
    messageTone.value = 'warn'
    message.value = result.error ?? '解锁失败'
    return
  }
  const character = characterById(characterId)
  messageTone.value = 'ok'
  const extra = result.unlocked ? `已解锁「${character?.name ?? ''}」，可在角色选择里换用` : '已解锁'
  message.value = result.price ? `${extra}（花费 ${result.price} 元角色解锁金）` : extra
}

function selectCharacter(characterId: string) {
  if (!isUnlocked(characterId)) return
  const result = localAccountStore.setCharacter(characterId)
  if (!result.ok) {
    messageTone.value = 'warn'
    message.value = result.error ?? '暂时不能更换角色'
    return
  }
  messageTone.value = 'ok'
  message.value = `已换成本家角色「${characterById(characterId)?.name ?? ''}」`
}
</script>

<template>
  <Teleport to="body">
  <div v-if="open && progression" class="collection-mask" role="dialog" aria-modal="true" aria-label="角色图鉴" data-testid="collection-dialog" @click.self="emit('close')">
    <section class="collection-panel">
      <header class="collection-head">
        <div>
          <p class="collection-eyebrow">COLLECTION</p>
          <h2>角色图鉴</h2>
          <p class="collection-sub">击败对手解锁角色；也可以用赛季结余结转的角色解锁金，提前解锁已到达赛区的图鉴角色。</p>
        </div>
        <button type="button" class="collection-close" data-testid="collection-close" aria-label="关闭图鉴" @click="emit('close')">×</button>
      </header>

      <div class="collection-meta">
        <span>角色解锁金 <b data-testid="collection-unlock-funds">{{ unlockFunds }}</b> 元</span>
        <span v-if="affordableCount" class="collection-meta-ready" data-testid="collection-affordable">当前可解锁 <b>{{ affordableCount }}</b> 个</span>
        <span class="collection-meta-tip">解锁金只用于解锁角色；当前赛季的余额与存入只用于本赛区打牌</span>
        <span class="collection-meta-tip" data-testid="collection-season-leftover">本季结余 {{ seasonLeftover }} 元，赛季结算时超出起始资金 {{ seatBalance }} 元的部分转入角色解锁金</span>
      </div>

      <nav class="collection-tabs" role="tablist" aria-label="赛区图鉴">
        <button
          v-for="region in REGION_IDS"
          :key="region"
          type="button"
          role="tab"
          class="collection-tab"
          :class="{ active: activeRegion === region, reached: progression.unlockedRegions.includes(region) }"
          :aria-selected="activeRegion === region"
          :data-testid="`collection-tab-${region}`"
          @click="activeRegion = region"
        >
          <span>{{ regionTabLabel(region) }}</span>
          <small v-if="!progression.unlockedRegions.includes(region)">未到达</small>
        </button>
      </nav>

      <div class="collection-region-line">
        <strong>{{ REGIONS[activeRegion].name }}赛区</strong>
        <span>已解锁 {{ regionProgress.owned }} / {{ regionProgress.total }}</span>
        <span v-if="!regionReached" class="collection-lock-tip">到达{{ REGIONS[activeRegion].name }}后，才可用角色解锁金解锁这里的图鉴角色</span>
      </div>

      <p v-if="message" class="collection-message" :class="`is-${messageTone}`" role="status" data-testid="collection-message">{{ message }}</p>

      <ul class="collection-grid">
        <li
          v-for="character in characters"
          :key="character.id"
          class="collection-item"
          :class="{ owned: isUnlocked(character.id), current: currentCharacterId === character.id, affordable: canBuy(character.id) }"
          :data-testid="`collection-item-${character.id}`"
        >
          <span class="collection-avatar-frame">
            <img :src="character.avatar" alt="" aria-hidden="true" loading="lazy" :class="{ dim: !isUnlocked(character.id) }">
            <i v-if="!isUnlocked(character.id)" class="collection-lock" aria-hidden="true">🔒</i>
          </span>
          <strong class="collection-name">{{ character.name }}</strong>
          <small class="collection-tagline">{{ character.tagline }}</small>
          <div class="collection-action">
            <template v-if="isUnlocked(character.id)">
              <span v-if="currentCharacterId === character.id" class="collection-current">当前本家</span>
              <button
                v-else
                type="button"
                class="collection-btn ghost"
                :disabled="!canSwitch"
                :title="canSwitch ? '换成这个角色' : '对局进行中，破产重新开始后才能更换角色'"
                :data-testid="`collection-select-${character.id}`"
                @click="selectCharacter(character.id)"
              >设为本家</button>
            </template>
            <template v-else>
              <span v-if="activeRegion === 'jian'" class="collection-hint">初始已解锁</span>
              <span v-else-if="!regionReached" class="collection-hint">未到达赛区</span>
              <template v-else>
                <span class="collection-price">解锁金 {{ priceOf(character.id) }} 元</span>
                <button
                  type="button"
                  class="collection-btn"
                  :disabled="!canBuy(character.id)"
                  :title="canBuy(character.id) ? '用角色解锁金解锁这个角色' : `解锁金不足：需要 ${priceOf(character.id)} 元，当前解锁金 ${unlockFunds} 元，还差 ${shortfallOf(character.id)} 元`"
                  :data-testid="`collection-buy-${character.id}`"
                  @click="buy(character.id)"
                >{{ canBuy(character.id) ? '用解锁金解锁' : `还差 ${shortfallOf(character.id)} 元` }}</button>
              </template>
            </template>
          </div>
        </li>
      </ul>
    </section>
  </div>
  </Teleport>
</template>

<style scoped>
.collection-mask {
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
.collection-panel {
  width: min(1040px, 100%);
  padding: 18px 20px 20px;
  border: 1px solid rgba(213, 171, 84, .45);
  border-radius: 16px;
  background: linear-gradient(160deg, rgba(17, 48, 36, .98), rgba(5, 19, 14, .99) 72%);
  box-shadow: 0 28px 80px rgba(0, 0, 0, .62);
  color: #f4e8cc;
  text-align: left;
}
.collection-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.collection-eyebrow { margin: 0 0 2px; color: #d9b96a; font-size: 10px; letter-spacing: .32em; }
.collection-head h2 { margin: 0; font: 800 22px "Noto Serif SC", "Microsoft YaHei", serif; letter-spacing: .1em; }
.collection-sub { margin: 4px 0 0; color: #a9bcae; font-size: 12px; line-height: 1.55; }
.collection-close { flex: 0 0 auto; width: 34px; height: 34px; border: 1px solid rgba(213, 171, 84, .4); border-radius: 8px; background: transparent; color: #e8d4a2; font-size: 20px; line-height: 1; cursor: pointer; }
.collection-close:hover { border-color: #dfbd68; color: #fff2cd; }
.collection-meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 14px; margin: 12px 0 10px; padding: 8px 12px; border: 1px solid rgba(213, 171, 84, .22); border-radius: 10px; background: rgba(3, 16, 11, .55); font-size: 13px; }
.collection-meta b { color: #ffd873; font-size: 18px; font-variant-numeric: tabular-nums; }
.collection-meta-ready { color: #c7eed2; font-size: 12px; }
.collection-meta-tip { color: #96a89d; font-size: 11px; }
.collection-tabs { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
.collection-tab { display: flex; align-items: baseline; gap: 6px; padding: 6px 12px; border: 1px solid rgba(213, 171, 84, .25); border-radius: 999px; background: rgba(3, 16, 11, .5); color: #bfcdc2; font-size: 13px; cursor: pointer; }
.collection-tab small { color: #8b9a90; font-size: 10px; }
.collection-tab.reached { color: #efe2c2; }
.collection-tab.active { border-color: #d9b96a; background: linear-gradient(180deg, rgba(52, 95, 72, .95), rgba(14, 40, 29, .96)); color: #fff3d2; font-weight: 700; }
.collection-region-line { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 12px; margin-bottom: 8px; color: #c9d6c9; font-size: 12px; }
.collection-region-line strong { color: #f3e2b9; font-size: 14px; letter-spacing: .06em; }
.collection-lock-tip { color: #e0a777; }
.collection-message { margin: 0 0 8px; padding: 6px 10px; border-radius: 8px; font-size: 12px; line-height: 1.5; }
.collection-message.is-ok { border: 1px solid rgba(126, 200, 147, .45); background: rgba(30, 82, 52, .55); color: #d8f3dc; }
.collection-message.is-warn { border: 1px solid rgba(224, 150, 110, .5); background: rgba(82, 40, 24, .55); color: #ffd9c2; }
.collection-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; max-height: 56vh; margin: 0; padding: 2px 4px 2px 2px; overflow-y: auto; list-style: none; }
.collection-item { display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 10px 8px 8px; border: 1px solid rgba(213, 171, 84, .2); border-radius: 12px; background: rgba(3, 16, 11, .55); text-align: center; }
.collection-item.owned { border-color: rgba(213, 171, 84, .46); background: linear-gradient(165deg, rgba(28, 66, 48, .7), rgba(6, 22, 15, .85)); }
.collection-item.current { box-shadow: 0 0 0 2px rgba(223, 189, 104, .3); }
.collection-item.affordable { border-color: rgba(244, 204, 106, .6); box-shadow: inset 0 0 0 1px rgba(244, 204, 106, .18); }
.collection-avatar-frame { position: relative; width: 58px; height: 58px; }
.collection-avatar-frame img { width: 100%; height: 100%; border: 1px solid rgba(213, 171, 84, .45); border-radius: 50%; background: rgba(3, 16, 11, .75); object-fit: cover; }
.collection-avatar-frame img.dim { filter: grayscale(.85) brightness(.62); }
.collection-lock { position: absolute; right: -2px; bottom: -2px; display: grid; place-items: center; width: 22px; height: 22px; border: 1px solid rgba(213, 171, 84, .4); border-radius: 50%; background: #0b1f16; font-size: 11px; font-style: normal; }
.collection-name { color: #f4e7c6; font-size: 13px; letter-spacing: .04em; line-height: 1.3; }
.collection-tagline { color: #9db0a2; font-size: 10.5px; line-height: 1.4; min-height: 2.8em; }
.collection-action { display: flex; flex-direction: column; align-items: center; gap: 4px; width: 100%; margin-top: 2px; min-height: 42px; justify-content: flex-end; }
.collection-btn { width: 100%; padding: 5px 8px; border: 1px solid #d2aa58; border-radius: 7px; background: linear-gradient(135deg, #b98737, #d9b65d 48%, #956622); color: #182218; font: 700 12px "Noto Sans SC", "Microsoft YaHei", sans-serif; letter-spacing: .04em; cursor: pointer; }
.collection-btn.ghost { border-color: rgba(213, 171, 84, .4); background: transparent; color: #e8d4a2; }
.collection-btn:hover:not(:disabled) { filter: brightness(1.08); }
.collection-btn:disabled { opacity: .45; cursor: default; }
.collection-price { color: #d9b96a; font-size: 11px; }
.collection-hint { color: #8fa095; font-size: 11px; }
.collection-current { padding: 3px 8px; border: 1px solid rgba(126, 200, 147, .45); border-radius: 999px; color: #c7eed2; font-size: 11px; }
@media (max-width: 640px) {
  .collection-panel { padding: 14px 12px 16px; }
  .collection-grid { grid-template-columns: repeat(auto-fill, minmax(116px, 1fr)); gap: 8px; max-height: 58vh; }
  .collection-avatar-frame { width: 48px; height: 48px; }
}
</style>
