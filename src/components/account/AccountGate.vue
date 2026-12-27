<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { localAccountStore } from '../../account/local/localAccountStore'
import {
  CHARACTERS_BY_REGION, REGIONS, REGION_IDS, characterById,
  type RegionId, type TableCharacter,
} from '../../game/core/local/tableCharacters'

const props = defineProps<{
  /** true：已登录，从大厅点「换个角色」进来；false：未登录 / 刚注册还没选角色 */
  changing?: boolean
}>()

const emit = defineEmits<{ done: [] }>()

const account = localAccountStore.current
const needsCharacter = computed(() => Boolean(account.value) && (Boolean(props.changing) || !account.value?.characterId))

const authMode = ref<'login' | 'register'>('login')
const username = ref('')
const password = ref('')
const confirmPassword = ref('')
const error = ref(localAccountStore.consumeNotice())
const submitting = ref(false)
const usernameInput = ref<HTMLInputElement | null>(null)

function switchMode(mode: 'login' | 'register') {
  authMode.value = mode
  error.value = ''
}

function validateBeforeSubmit(): string {
  if (!username.value.trim()) return '请输入用户名'
  if (!password.value) return '请输入密码'
  if (authMode.value === 'register' && password.value !== confirmPassword.value) return '两次输入的密码不一样'
  return ''
}

async function submitAuth() {
  if (submitting.value) return
  error.value = validateBeforeSubmit()
  if (error.value) return
  submitting.value = true
  const result = authMode.value === 'register'
    ? await localAccountStore.register(username.value, password.value)
    : await localAccountStore.login(username.value, password.value)
  submitting.value = false
  if (!result.ok) {
    error.value = result.error ?? '操作失败，请再试一次'
    return
  }
  password.value = ''
  confirmPassword.value = ''
  error.value = ''
}

const selectedCharacterId = ref(account.value?.characterId ?? '')

watch(account, (value) => {
  if (value?.characterId && !selectedCharacterId.value) selectedCharacterId.value = value.characterId
})

const progression = computed(() => account.value?.progression ?? null)
const unlockedIds = computed(() => new Set(progression.value?.unlockedCharacters ?? []))
function isUnlocked(characterId: string): boolean {
  return unlockedIds.value.has(characterId)
}
function regionUnlockedCount(region: RegionId): number {
  return CHARACTERS_BY_REGION[region].filter((item) => isUnlocked(item.id)).length
}
function lockHint(region: RegionId): string {
  if (!progression.value?.unlockedRegions?.includes(region)) return '到达该赛区后解锁'
  return '击败它，或在大厅图鉴用角色解锁金解锁'
}
function pickCharacter(character: TableCharacter) {
  if (!isUnlocked(character.id)) return
  selectedCharacterId.value = character.id
}
const selectedCharacter = computed(() => {
  const character = characterById(selectedCharacterId.value)
  return character && isUnlocked(character.id) ? character : undefined
})
const confirmLabel = computed(() => (props.changing ? '换成这个角色' : '就选它，上桌'))

function confirmCharacter() {
  if (!selectedCharacterId.value) return
  const result = localAccountStore.setCharacter(selectedCharacterId.value)
  if (!result.ok) {
    error.value = result.error ?? '操作失败，请再试一次'
    return
  }
  error.value = ''
  emit('done')
}

function cancelChanging() {
  if (!props.changing) return
  error.value = ''
  emit('done')
}

watch(needsCharacter, async (needs) => {
  if (!needs) {
    await nextTick()
    usernameInput.value?.focus()
  }
}, { immediate: true })
</script>

<template>
  <div class="account-gate" data-testid="account-gate" role="dialog" aria-modal="true" :aria-label="needsCharacter ? '选择角色' : '登录或注册'">
    <div class="account-gate-inner">
      <header class="account-brand">
        <p class="account-eyebrow">JIAN MAHJONG COLLECTIONS</p>
        <h1>吉安麻将</h1>
        <p class="account-brand-sub">{{ needsCharacter ? '挑一个自己的角色，以后上桌就用这个名字' : '登录账号，回来接着打' }}</p>
      </header>

      <!-- 登录 / 注册 -->
      <section v-if="!needsCharacter" class="account-card" aria-label="账号登录注册">
        <div class="account-tabs" role="tablist" aria-label="登录或注册">
          <button
            type="button" role="tab" data-testid="auth-tab-login"
            :class="{ active: authMode === 'login' }" :aria-selected="authMode === 'login'"
            @click="switchMode('login')"
          >登录</button>
          <button
            type="button" role="tab" data-testid="auth-tab-register"
            :class="{ active: authMode === 'register' }" :aria-selected="authMode === 'register'"
            @click="switchMode('register')"
          >注册新账号</button>
        </div>

        <form class="account-form" novalidate @submit.prevent="submitAuth">
          <label class="account-field">
            <span>用户名</span>
            <input
              ref="usernameInput" v-model="username" data-testid="auth-username" type="text"
              name="username" autocomplete="username" maxlength="12" placeholder="2–12 位中文、字母、数字或下划线"
            />
          </label>
          <label class="account-field">
            <span>密码</span>
            <input
              v-model="password" data-testid="auth-password" type="password"
              name="password" :autocomplete="authMode === 'register' ? 'new-password' : 'current-password'"
              maxlength="32" placeholder="至少 4 位"
            />
          </label>
          <label v-if="authMode === 'register'" class="account-field">
            <span>确认密码</span>
            <input
              v-model="confirmPassword" data-testid="auth-confirm" type="password"
              name="confirm-password" autocomplete="new-password" maxlength="32" placeholder="再输一次密码"
            />
          </label>

          <p v-if="error" class="account-error" data-testid="auth-error" role="alert">{{ error }}</p>

          <button class="account-primary" data-testid="auth-submit" type="submit" :disabled="submitting">
            {{ submitting ? '请稍等…' : authMode === 'register' ? '注册并选角色' : '登录' }}
          </button>
        </form>

        <p class="account-note">账号和进度保存在云端：电脑、安卓 App、手机浏览器登录同一个账号，余额、存入和未打完的牌局都同步。</p>
      </section>

      <!-- 十三位角色 -->
      <section v-else class="account-card account-characters" aria-label="选择角色">
        <div class="account-character-head">
          <h2>{{ changing ? '换个角色' : '选一个你的角色' }}</h2>
          <p>新档可选吉安 13 位角色；江西 / 全国 / 世界的角色要在赛区里击败后解锁，也可以在大厅「角色图鉴」用角色解锁金提前解锁（赛季结算时超出起始资金的结余会转入解锁金）。</p>
        </div>

        <div class="account-character-scroll">
          <section
            v-for="region in REGION_IDS"
            :key="region"
            class="account-character-region"
            :data-testid="`character-region-${region}`"
          >
            <header class="account-character-region-head">
              <b>{{ REGIONS[region].name }}</b>
              <small>{{ regionUnlockedCount(region) }} / {{ CHARACTERS_BY_REGION[region].length }} 已解锁 · {{ REGIONS[region].blurb }}</small>
            </header>
            <div class="account-character-grid" role="radiogroup" :aria-label="`${REGIONS[region].name}角色`">
              <button
                v-for="character in CHARACTERS_BY_REGION[region]" :key="character.id" type="button" role="radio"
                class="account-character"
                :class="{ selected: selectedCharacterId === character.id, locked: !isUnlocked(character.id) }"
                :disabled="!isUnlocked(character.id)"
                :data-testid="`character-${character.id}`"
                :aria-checked="selectedCharacterId === character.id"
                :aria-disabled="!isUnlocked(character.id)"
                :title="isUnlocked(character.id) ? character.tagline : lockHint(region)"
                @click="pickCharacter(character)"
              >
                <span class="account-character-avatar-frame">
                  <img class="account-character-avatar" :class="{ dim: !isUnlocked(character.id) }" :src="character.avatar" alt="" aria-hidden="true" loading="lazy" data-testid="character-avatar">
                  <i v-if="!isUnlocked(character.id)" class="account-character-lock" aria-hidden="true">🔒</i>
                </span>
                <strong class="account-character-name">{{ character.name }}</strong>
                <small class="account-character-tagline">{{ isUnlocked(character.id) ? character.tagline : lockHint(region) }}</small>
              </button>
            </div>
          </section>
        </div>

        <p v-if="error" class="account-error" role="alert">{{ error }}</p>

        <div class="account-character-actions">
          <button v-if="changing" type="button" class="account-ghost" data-testid="character-cancel" @click="cancelChanging">先不换</button>
          <button
            type="button" class="account-primary" data-testid="character-confirm"
            :disabled="!selectedCharacter" @click="confirmCharacter"
          >{{ selectedCharacter ? `${confirmLabel} · ${selectedCharacter.name}` : '先选一个角色' }}</button>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.account-gate {
  position: fixed;
  z-index: 140;
  inset: 0;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  padding: clamp(8px, 2.4vh, 44px) 12px calc(clamp(12px, 3vh, 24px) + var(--safe-bottom, 0px));
  background:
    radial-gradient(ellipse at 50% 30%, rgba(38, 117, 82, .34), transparent 46%),
    linear-gradient(160deg, rgba(4, 20, 14, .97), rgba(3, 12, 9, .99));
  color: var(--theme-text, #f8f3df);
  text-align: center;
}
.account-gate-inner { display: flex; flex-direction: column; align-items: center; width: min(920px, 100%); margin: auto 0; }
.account-brand { margin-bottom: clamp(6px, 1.8vh, 22px); }
.account-eyebrow { margin: 0 0 2px; color: var(--theme-accent-text, #dfbd68); font-size: clamp(9px, 1.4vh, 11px); letter-spacing: .34em; }
.account-brand h1 {
  margin: 0;
  color: #f1e7cd;
  font: 900 clamp(26px, min(5.6vw, 6.6vh), 56px) "ZCOOL XiaoWei", "Noto Serif SC", serif;
  line-height: 1.12;
  letter-spacing: .14em;
  text-shadow: 0 4px 15px #000;
}
.account-brand-sub { margin: clamp(2px, 1vh, 8px) 0 0; color: #d0c39e; font-size: clamp(11px, 1.7vh, 13px); letter-spacing: .1em; }
.account-card {
  width: min(420px, 100%);
  padding: clamp(12px, 2.6vh, 22px) 18px clamp(10px, 2vh, 18px);
  border: 1px solid rgba(213, 171, 84, .55);
  border-radius: 14px;
  background: linear-gradient(158deg, rgba(19, 52, 39, .96), rgba(6, 22, 16, .98) 72%);
  box-shadow: 0 24px 70px rgba(0, 0, 0, .66), inset 0 1px rgba(255, 255, 255, .05);
  text-align: left;
}
.account-card.account-characters { width: min(880px, 100%); }
.account-tabs { display: flex; gap: 8px; margin-bottom: clamp(8px, 1.8vh, 16px); padding: 3px; border: 1px solid rgba(213, 171, 84, .22); border-radius: 10px; background: rgba(2, 12, 8, .5); }
.account-tabs button {
  flex: 1;
  min-height: clamp(32px, 4.6vh, 38px);
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--theme-text-muted, #aebdb1);
  font-size: 14px;
  letter-spacing: .08em;
  cursor: pointer;
}
.account-tabs button.active { border-color: rgba(213, 171, 84, .65); background: linear-gradient(180deg, rgba(42, 83, 63, .95), rgba(12, 36, 27, .96)); color: #f5e8c4; font-weight: 700; }
.account-form { display: flex; flex-direction: column; gap: clamp(6px, 1.4vh, 12px); }
.account-field { display: flex; flex-direction: column; gap: clamp(2px, 0.8vh, 6px); }
.account-field > span { color: var(--theme-accent-text, #dfbd68); font-size: 12px; letter-spacing: .16em; }
.account-field input {
  width: 100%;
  min-height: clamp(36px, 5.2vh, 44px);
  padding: clamp(6px, 1.2vh, 10px) 12px;
  border: 1px solid rgba(213, 171, 84, .34);
  border-radius: 8px;
  background: rgba(2, 12, 8, .62);
  color: var(--theme-text, #f8f3df);
  font-size: 15px;
  outline: none;
}
.account-field input::placeholder { color: rgba(174, 189, 177, .62); font-size: 13px; }
.account-field input:focus { border-color: var(--theme-accent, #dfbd68); box-shadow: 0 0 0 2px rgba(223, 189, 104, .18); }
.account-error { margin: 0; color: var(--theme-negative, #f19c90); font-size: 13px; line-height: 1.5; }
.account-primary {
  width: 100%;
  min-height: clamp(38px, 5.4vh, 46px);
  margin-top: 2px;
  padding: 10px 18px;
  border: 1px solid #d2aa58;
  border-radius: 6px;
  background: linear-gradient(135deg, #b98737, #d9b65d 48%, #956622);
  color: #182218;
  font: 800 16px "Noto Serif SC", "Microsoft YaHei", serif;
  letter-spacing: .12em;
  box-shadow: 0 7px 22px rgba(0, 0, 0, .38), inset 0 1px rgba(255, 255, 255, .48);
  cursor: pointer;
}
.account-primary:hover:not(:disabled) { filter: brightness(1.08); }
.account-primary:disabled { opacity: .55; cursor: default; }
.account-note { margin: clamp(6px, 1.4vh, 14px) 0 0; color: var(--theme-text-muted, #aebdb1); font-size: 11px; line-height: 1.55; }
.account-character-head h2 { margin: 0; color: #f1dfb4; font: 900 clamp(18px, 2vh + 8px, 22px) "Noto Serif SC", "Microsoft YaHei", serif; letter-spacing: .12em; }
.account-character-head p { margin: clamp(3px, 1vh, 7px) 0 clamp(6px, 1.6vh, 14px); color: var(--theme-text-muted, #aebdb1); font-size: clamp(11px, 1.6vh, 13px); line-height: 1.55; }
.account-character-scroll {
  max-height: clamp(150px, 50vh, 460px);
  overflow-y: auto;
  padding: 2px 4px 2px 2px;
}
.account-character-region + .account-character-region { margin-top: clamp(8px, 1.8vh, 14px); }
.account-character-region-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 10px;
  margin-bottom: 6px;
  padding-bottom: 4px;
  border-bottom: 1px solid rgba(213, 171, 84, .18);
}
.account-character-region-head b { color: #f1dfb4; font: 700 13px "Noto Serif SC", "Microsoft YaHei", serif; letter-spacing: .08em; }
.account-character-region-head small { color: #9fb4a8; font-size: 11px; }
.account-character-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(148px, 1fr));
  gap: clamp(6px, 1.4vh, 10px);
}
.account-character {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: clamp(2px, 0.8vh, 4px);
  padding: clamp(6px, 1.6vh, 12px) 6px clamp(5px, 1.2vh, 10px);
  border: 1px solid rgba(213, 171, 84, .26);
  border-radius: 10px;
  background: rgba(3, 16, 11, .55);
  color: var(--theme-text, #f8f3df);
  text-align: center;
  cursor: pointer;
  transition: border-color .15s ease, transform .15s ease, background .15s ease;
}
.account-character:hover:not(:disabled) { border-color: rgba(223, 189, 104, .7); transform: translateY(-1px); }
.account-character.locked, .account-character:disabled { opacity: .62; cursor: default; border-style: dashed; }
.account-character.locked:hover { transform: none; border-color: rgba(213, 171, 84, .26); }
.account-character-avatar-frame { position: relative; display: inline-block; width: clamp(38px, 6.4vh, 52px); height: clamp(38px, 6.4vh, 52px); }
.account-character-avatar-frame .account-character-avatar { display: block; }
.account-character-avatar.dim { filter: grayscale(.9) brightness(.58); }
.account-character-lock {
  position: absolute;
  right: -3px;
  bottom: -3px;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border: 1px solid rgba(213, 171, 84, .4);
  border-radius: 50%;
  background: #0b1f16;
  font-size: 10px;
  font-style: normal;
}
.account-character.selected { border-color: var(--theme-accent, #dfbd68); background: linear-gradient(160deg, rgba(48, 92, 68, .92), rgba(10, 34, 25, .96)); box-shadow: 0 0 0 2px rgba(223, 189, 104, .26), 0 10px 24px rgba(0, 0, 0, .35); }
.account-character-avatar {
  width: clamp(38px, 6.4vh, 52px);
  height: clamp(38px, 6.4vh, 52px);
  border: 1px solid rgba(213, 171, 84, .45);
  border-radius: 50%;
  background: rgba(3, 16, 11, .7);
  object-fit: cover;
}
.account-character-name { font-size: clamp(13px, 1.9vh, 15px); letter-spacing: .06em; color: #f4e7c6; }
.account-character-tagline { color: var(--theme-text-muted, #aebdb1); font-size: clamp(10px, 1.4vh, 11px); line-height: 1.4; }
.account-character-actions { display: flex; align-items: center; gap: 10px; margin-top: clamp(6px, 1.6vh, 14px); }
.account-character-actions .account-primary { margin-top: 0; }
.account-ghost {
  flex: 0 0 auto;
  min-height: clamp(38px, 5.4vh, 46px);
  padding: 8px 16px;
  border: 1px solid rgba(213, 171, 84, .38);
  border-radius: 6px;
  background: transparent;
  color: var(--theme-text-muted, #aebdb1);
  font-size: 14px;
  cursor: pointer;
}
.account-ghost:hover { color: #f1dfb4; border-color: rgba(223, 189, 104, .7); }
</style>
