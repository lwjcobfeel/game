<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watch } from 'vue'
import DisclaimerDialog from './components/legal/DisclaimerDialog.vue'
import GameShellHeader from './components/shell/GameShellHeader.vue'
import OrientationGate from './components/shell/OrientationGate.vue'
import GameTableHud from './components/table/GameTableHud.vue'
import LobbyView from './components/lobby/LobbyView.vue'
import LobbySettingsDialog from './components/lobby/LobbySettingsDialog.vue'
import SeasonFinalDialog from './components/lobby/SeasonFinalDialog.vue'
import SettlementOverlay from './components/settlement/SettlementOverlay.vue'
import ReplayListView from './components/replay/ReplayListView.vue'
import { useJiananGame } from './game/variants/jianan/jiananGame'
import { createActiveGamePort } from './game/core/contracts/activeGamePort'
import { advanceMatchState } from './game/core/local/matchProgress'
import { useDisclaimerGate } from './components/legal/useDisclaimerGate'
import { useAudio } from './game/core/presentation/useAudio'
import type { TileType } from './game/core/contracts/types'
import { DEFAULT_RULE_VARIANT, getRuleVariant, type RuleVariant } from './game/core/rules/ruleVariants'
import type { TableThemeName } from './components/table/three/tableTheme'
import {
  readTableThemePreference,
  resolveInitialTableTheme,
} from './components/table/three/tableThemePreference'
import {
  themePresentationByName,
  themePresentationCssVariables,
} from './theme/themePresentation'
import { defaultAvatarForSeat } from './game/core/presentation/avatar'
import { HUMAN_SEED_NAME, RIVAL_SEED_NAMES } from './game/core/local/localGameConfig'
import {
  REGIONS, characterAvatarByName, characterById,
  type RegionId, type TableCharacter,
} from './game/core/local/tableCharacters'
import { buildRivalWall } from './game/core/local/rivalProfiles'
import { achievementById } from './game/core/local/achievements'
import { RELEGATION_TARGET, type RegionProgression, type SeasonFinalSnapshot } from './game/core/local/regionProgression'
import {
  normalizeHandSeed,
  normalizeHandSnapshot,
  type JiananHandSnapshot,
  type SavedHandSeed,
} from './game/variants/jianan/jiananHandSnapshot'
import {
  DEFAULT_BASE_AMOUNT,
  bankExcessBalance,
  isBroke,
  normalizeRivalRoster,
  quoteHumanReentry,
  resolveAiBankruptcies,
  resolveRivalProgress,
  startingBalance,
  type EliminatedRival,
} from './game/core/local/tableMoney'
import { isSavedMatchRulesOutdated } from './game/core/rules/rulesVersion'
import { localAccountStore } from './account/local/localAccountStore'
import AccountGate from './components/account/AccountGate.vue'
import AccountConflictDialog from './components/account/AccountConflictDialog.vue'
import type { RoundResult } from './game/core/contracts/gamePort'
import type { PlayerSeed } from './game/shared/runtime/localOpening'
import { useReplayRecorder } from './game/replay/useReplayRecorder'
import type { ReplayMatch, ReplayRound } from './game/replay/types'
import { fetchRemoteAppBuild, isNewAppBuild, readOwnAppBuild } from './startup/appVersion'

// 规则面板只在首次打开时加载；牌桌的 Three.js 场景由 GameTableHud 延迟加载。
const RulesPanel = defineAsyncComponent(() => import('./components/RulesPanel.vue'))
// 回放视图会拉起 3D 牌桌，按需加载。
const ReplayViewer = defineAsyncComponent(() => import('./components/replay/ReplayViewer.vue'))

const rulesOpen = ref(false)
const settingsOpen = ref(false)
const resultVisible = ref(true)
const selectedRule = ref<RuleVariant>(DEFAULT_RULE_VARIANT)
const gameTableReady = ref(false)
let tableReadyPromise: Promise<void> | null = null
let tableReadyResolve: (() => void) | null = null

function waitForTableReady() {
  if (gameTableReady.value) return Promise.resolve()
  if (!tableReadyPromise) {
    tableReadyPromise = new Promise<void>((resolve) => { tableReadyResolve = resolve })
  }
  return tableReadyPromise
}

function handleTableReady() {
  gameTableReady.value = true
  tableReadyResolve?.()
  tableReadyResolve = null
  tableReadyPromise = null
}

function resetTableReady() {
  gameTableReady.value = false
  // 解除已取消开局留下的等待，避免旧时间线永久挂起。
  tableReadyResolve?.()
  tableReadyResolve = null
  tableReadyPromise = null
}
const initialThemeCandidate = new URLSearchParams(window.location.search).get('theme')
const initialTableTheme = resolveInitialTableTheme(initialThemeCandidate, readTableThemePreference())
const tableThemeName = ref<TableThemeName>(initialTableTheme.theme)
const explicitTableThemeSelected = ref(initialTableTheme.explicit)
const themePresentation = computed(() => themePresentationByName(tableThemeName.value))
const themePresentationStyle = computed(() => themePresentationCssVariables(themePresentation.value))
if (initialThemeCandidate !== null && initialThemeCandidate !== initialTableTheme.theme) {
  const canonicalUrl = new URL(window.location.href)
  canonicalUrl.searchParams.set('theme', initialTableTheme.theme)
  window.history.replaceState(window.history.state, '', canonicalUrl)
}
const { playEffect, playEffectAndWait, startBgm, preloadTableVoices } = useAudio()

// 本家昵称/头像跟账号选的角色走（未登录 / 未选时兜底「吉州薄酥」）。
const localHumanSeed: PlayerSeed = {
  name: characterById(localAccountStore.current.value?.characterId)?.name ?? HUMAN_SEED_NAME,
  avatar: characterById(localAccountStore.current.value?.characterId)?.avatar ?? defaultAvatarForSeat(0),
}
// 账号换成别的角色 / 改选角色后，本家座位名字与头像同步（同一局中途不可改，下次开局生效）。
watch(() => localAccountStore.current.value?.characterId, (characterId) => {
  const character = characterById(characterId)
  localHumanSeed.name = character?.name ?? HUMAN_SEED_NAME
  localHumanSeed.avatar = character?.avatar ?? defaultAvatarForSeat(0)
})
// ── 对局回放（只存本机 IndexedDB，不上服务器）──
// 录制器在三个单机引擎之间共享：同一时刻只有所选玩法的引擎在跑，局序不会交错。
const replay = useReplayRecorder({
  meta: () => ({
    rulesetId: selectedRule.value,
    rulesetName: getRuleVariant(selectedRule.value).name,
    themeName: tableThemeName.value,
    humanSeat: 0,
  }),
})

const jiananGame = useJiananGame({
  playSound: playEffect,
  playSoundAndWait: playEffectAndWait,
  countdownEnabled: false,
  humanPlayerSeed: localHumanSeed,
  recorder: replay.hooks,
  // 单机翻精玩法统一走金额模式：全场固定 1 元场，引擎分数直接是余额（元）；无限局。
  getBaseAmount: () => DEFAULT_BASE_AMOUNT,
  infiniteRounds: true,
  // 账号断点续玩：每局发完牌记下进度与发牌种子；中局每个稳定点记下完整盘面快照。
  onHandStarted: handleHandStarted,
  onHandProgress: handleHandProgress,
})
// 单机金额模式：分数统一按元、无限局、有余额与破产。
// 类型安全的端口桥：共享状态与动作由 GamePort 显式约束，调试扩展能力不混入 UI 契约。
const game = createActiveGamePort(() => jiananGame)

const {
  phase, players, wall, wallHeadDrawn, wallCount, currentPlayer, selectedIndex, turnSeconds, lastDiscard,
  actionPrompt, announcement, tableActionEvent, scoreFlowEvent, result, winEffect, winPresentation, revealHands, winningPlayerIndex,
  round, dealer, user, isUserTurn, userCanHu,
  matchName, matchFinished, honba, roundLabel, standings,
  userKongs, capabilities, userCurrentWaits, userTingOptions, userDiscardWaits, dealAnimation, openingStage, diceValues, diceThrowerIndex, startGame, selectTile, clearUserSelection, userDiscard, userPass, userPeng, userGangFromDiscard,
  userGang, userHu, nextRound, returnToLobby,
} = game

// 吉安麻将专属：翻精指示牌 / 癞子集合 / 3D 牌山断点（仅本地吉安麻将模式有意义）。
const jiananTable = computed(() => capabilities.value.jiananTable)
const userChi = (optionIndex: number) => capabilities.value.chi?.choose(optionIndex)
const flipTile = computed(() => jiananTable.value?.flipTile ?? null)
// 吉安麻将将精牌与白板替代能力分开传给界面。
const jokerTiles = computed<TileType[]>(() => {
  const jokers = jiananTable.value?.jokerTiles
  return jokers && jokers.length ? jokers : ['white']
})
const wildcardTiles = computed<TileType[]>(() => jiananTable.value?.wildcardTiles ?? [])
const wallBreakIndex = computed(() => jiananTable.value?.wallBreakIndex)
const flipStack = computed(() => jiananTable.value?.flipStack ?? undefined)
// 吉安推精：DOM 牌面与结算页精牌角标区分「正」/「副」（3D 牌桌在 GameTableHud 内按 rulesetId 传入）。
const tuiJingJokerRank = computed(() => true)
// 单机吉安麻将第二次掷骰（二骰）；掷出前为 null，不显示角标。
const jiananSecondDice = computed<[number, number] | undefined>(() => jiananGame.secondDice.value ?? undefined)

const disclaimerGate = useDisclaimerGate()

// ── 本地账号（登录 / 13 角色 / 余额 / 存入与未打完进度）──
const switchingCharacter = ref(false)
const accountProfile = computed(() => localAccountStore.current.value)
/** 当前口径下有效的未完成存档：旧规则版本的存档视为已作废（由下方 watcher 清档并提示重开）。 */
const activeSavedMatch = computed(() => {
  const saved = accountProfile.value?.savedMatch
  return saved && !isSavedMatchRulesOutdated(saved) ? saved : null
})
const accountCharacter = computed(() => characterById(accountProfile.value?.characterId))
const accountBalance = computed(() => accountProfile.value?.balance ?? startingBalance())
/** 破产恢复 / 新一轮起始资金：双方起始资金（1000 元，本家与对手同额）。 */
const restartBalance = computed(() => startingBalance())
/** 破产结算面板提示：说明「重新开始」后将重开/降级到哪个赛区。 */
const brokeHint = computed(() => {
  const target = RELEGATION_TARGET[currentRegion.value]
  return target === currentRegion.value
    ? '中途破产 · 回大厅点「重新开始」后吉安赛区强制重开，按起始资金重新发放（角色解锁、图鉴与成就保留）。'
    : `中途破产 · 回大厅点「重新开始」后降级至${REGIONS[target].name}，按该级起始资金重新发放（角色解锁、图鉴与成就保留）。`
})
/** 本家余额少于 1 元：破产，不能开下一局，只能「重新开始」。 */
const localBroke = computed(() => isBroke(accountBalance.value))
/**
 * 破产待选「重新入场」：有存档（待入场状态）且总资产（存入 + 结算后余额，负余额照扣）≥ 起始资金。
 * 结算面板与大厅共用；选重新入场后余额回到起始资金、剩余存入 = 总资产 − 起始资金；
 * 放弃则清空存档按现行破产规则淘汰（存档清空后此处为 null）。
 */
const pendingReentry = computed(() => {
  const saved = activeSavedMatch.value
  if (!saved || !localBroke.value) return null
  const quote = quoteHumanReentry(accountBalance.value, saved.banked?.[0] ?? 0, startingBalance())
  if (!quote.canReenter) return null
  return { ...quote, cost: startingBalance() }
})
const accountGateVisible = computed(() => (
  !accountProfile.value || !accountProfile.value.characterId || switchingCharacter.value
))
const accountUsername = computed(() => accountProfile.value?.username ?? '')
const accountStats = computed(() => accountProfile.value?.stats ?? null)
const savedMatchLabel = computed(() => {
  const saved = activeSavedMatch.value
  if (!saved || localBroke.value) return ''
  if (saved.rulesetId !== 'jianan-legacy') return ''
  const ruleName = '吉安麻将·推精'
  const record = Math.max(0, Math.round(Number(saved.banked?.[0]) || 0))
  const recordLabel = record > 0 ? ` · 存入 ${record} 元` : ''
  return `${ruleName} · 第 ${saved.round} 局 · 底注 ${DEFAULT_BASE_AMOUNT} 元 · 余额 ${saved.scores[0] ?? 0} 元${recordLabel}`
})

// 单机金额模式会话内状态：本轮 AI 循环已上场名单、四人存入与出场局数（[本家, AI1, AI2, AI3]）、结算面板提示。
const usedRivalNames = ref<string[]>([])
const bankedRecords = ref<number[]>([0, 0, 0, 0])
/** 四家当前在座角色本赛季出场局数（每结算一局 +1，换人后新对手归零），排名按场均净收益算。 */
const roundsPlayed = ref<number[]>([0, 0, 0, 0])
/** 本赛季已淘汰（被打光换下）对手的定格总资产与出场局数，供大厅「赛区排名」展示（随存档保存）。 */
const eliminatedRivals = ref<EliminatedRival[]>([])
const localClearNotice = ref('')
/** 大厅提示条：晋级 / 降级 / 卫冕 / 新解锁与成就（点 × 关闭）。 */
const lobbyNotice = ref('')
/** 刚结束的一季最终赛区排名：决赛结算后待查看，点「查看最终赛区排名」/「继续」时弹出，而不是直接重开。 */
const pendingSeasonFinal = ref<SeasonFinalSnapshot | null>(null)
const seasonFinalOpen = ref(false)
/** 结算面板主按钮文案：有待查看的赛季最终排名时改为「查看最终赛区排名」。 */
const settlementNextLabel = computed(() => (pendingSeasonFinal.value ? '查看最终赛区排名' : ''))

/** 四赛区进度（吉安 → 江西 → 全国 → 世界）；未登录时为 null。 */
const progression = computed<RegionProgression | null>(() => accountProfile.value?.progression ?? null)
const currentRegion = computed<RegionId>(() => progression.value?.region ?? 'jian')
const currentSeason = computed(() => progression.value?.season ?? 1)
/** 本赛季对手池（吉安 12 位、江西 11 位、全国/世界随机 10 位 + 种子），联赛结算后由 store 重建。 */
const rivalPool = computed<readonly string[]>(() => progression.value?.rivalPool ?? RIVAL_SEED_NAMES)

/** 把解锁角色 / 新成就拼成提示文案。 */
function formatRewards(unlocked: readonly TableCharacter[] = [], newAchievements: readonly string[] = []): string {
  const parts: string[] = []
  if (unlocked.length) parts.push(`解锁角色：${unlocked.map((item) => item.name).join('、')}`)
  if (newAchievements.length) {
    parts.push(`达成成就：${newAchievements.map((id) => achievementById(id)?.name ?? id).join('、')}`)
  }
  return parts.join('；')
}
/** 当前这一局的发牌种子（与存档一起保存，开局动画期间退出也能用同一副牌重开本局）。 */
const currentHandSeed = ref<SavedHandSeed | null>(null)

// 规则口径升级：读到旧版本存档时按新口径清档重开，避免新旧口径混在同一个赛季里算不清。
// 必须等档案与云端确认一致（cloudSynced）后才判定：启动瞬间本机缓存可能还留着旧版本号的存档，
// 此时直接清档并同步会拿旧缓存把云端已有的新存档覆盖掉（2026-12-27 事故）。
watch(
  [() => accountProfile.value?.savedMatch, () => localAccountStore.cloudSynced.value],
  ([saved, synced]) => {
    if (!synced) return
    if (!isSavedMatchRulesOutdated(saved)) return
    localAccountStore.clearSavedMatch()
    usedRivalNames.value = []
    bankedRecords.value = [0, 0, 0, 0]
    roundsPlayed.value = [0, 0, 0, 0]
    eliminatedRivals.value = []
    currentHandSeed.value = null
    localClearNotice.value = ''
    lobbyNotice.value = '规则已更新：旧赛季存档已按新口径清空，请重新开始新赛季。'
  },
  { immediate: true },
)

/** 本家当前角色名（AI 对手池排除同名角色，通关进度按它算）。 */
const accountCharacterName = computed(() => accountCharacter.value?.name ?? HUMAN_SEED_NAME)
/** 当前牌桌会用到的四人名单（开局后取实际在座名单，大厅有未完成存档时取存档名单），用于按桌预加载 AI 声线。 */
const tableVoiceNames = computed(() => {
  if (players.value.length) return players.value.map((player) => player.name)
  const saved = activeSavedMatch.value
  if (!saved) return []
  return [accountCharacterName.value, ...saved.rivalNames]
})
watch(tableVoiceNames, (names) => {
  if (names.length) preloadTableVoices(names)
}, { immediate: true })
/** 开局后有未打完存档时不能换角色，破产重新开始（或清档）后才解锁；破产待选重新入场仍属对局进行中。 */
const canSwitchCharacter = computed(() => !activeSavedMatch.value || (localBroke.value && !pendingReentry.value))
function openSwitchCharacter() {
  if (!canSwitchCharacter.value) return
  switchingCharacter.value = true
}
/** 大厅赛区路线里切回已通关赛区重打：该赛区新开一季、余额恢复起始资金、存档作废；解锁/图鉴/成就保留。 */
function switchRegionFromLobby(region: RegionId) {
  const result = localAccountStore.switchRegion(region)
  if (!result.ok) {
    lobbyNotice.value = result.error ?? '切换赛区失败'
    return
  }
  usedRivalNames.value = []
  bankedRecords.value = [0, 0, 0, 0]
  roundsPlayed.value = [0, 0, 0, 0]
  eliminatedRivals.value = []
  currentHandSeed.value = null
  localClearNotice.value = ''
  pendingSeasonFinal.value = null
  const rewardText = formatRewards([], result.newAchievements ?? [])
  lobbyNotice.value = rewardText ? `${result.notice ?? ''}　${rewardText}` : result.notice ?? ''
}
/** 当前在座的三家 AI 与余额/存入/出场局数（取最近一次存档；破产时存档保留为闯关进度，所以也显示在座对手）。 */
const lobbyRivals = computed(() => {
  const saved = activeSavedMatch.value
  if (!saved) return []
  return saved.rivalNames.slice(0, 3).map((name, index) => ({
    name,
    avatar: characterAvatarByName(name) ?? '',
    balance: Math.round(Number(saved.scores[index + 1]) || 0),
    banked: Math.max(0, Math.round(Number(saved.banked?.[index + 1]) || 0)),
    rounds: Math.max(0, Math.floor(Number(saved.roundsPlayed?.[index + 1]) || 0)),
  }))
})
/** 闯关进度：已击败对手数 / 可上场对手总数 / 还需淘汰多少个对手进入最后三人终局（破产保留进度）。 */
const rivalProgress = computed(() => {
  const saved = activeSavedMatch.value
  return resolveRivalProgress({
    humanName: accountCharacterName.value,
    rivalNames: saved?.rivalNames ?? [],
    usedRivalNames: saved?.usedRivalNames ?? [],
    rivalPool: rivalPool.value,
  })
})
/** 对手头像墙：本赛季对手池里谁在座、谁已被击败、谁还没上场。 */
const rivalWall = computed(() => buildRivalWall({
  humanName: accountCharacterName.value,
  rivalNames: activeSavedMatch.value?.rivalNames,
  usedRivalNames: activeSavedMatch.value?.usedRivalNames,
  rosterNames: rivalPool.value,
}))
/** 牌桌顶栏徽章：还需淘汰多少个对手进入终局结算（不是另开一场决赛）。 */
const headerRivalLabel = computed(() => (
  accountProfile.value
    ? `还差 ${rivalProgress.value.remaining} 个对手 · 进入终局结算`
    : undefined
))

// ── 本地账号：手动保存按钮 / 保存状态 / 多设备版本冲突选择 ──
// 账号类一次性提示（云端被重置后自动载入云端最新进度、旧账号迁移冲突等）统一转成大厅提示条。
watch(
  () => localAccountStore.notice.value,
  (text) => {
    if (!text) return
    const message = localAccountStore.consumeNotice()
    if (message) lobbyNotice.value = message
  },
)
const accountConflict = localAccountStore.conflict
const accountSyncStatus = localAccountStore.syncStatus
const accountDirty = localAccountStore.dirty
const accountLastSavedAt = localAccountStore.lastSavedAt
const accountLastError = localAccountStore.lastError
const accountSaveBusy = ref(false)
const accountSaveFeedback = ref('')
let accountSaveFeedbackTimer: ReturnType<typeof setTimeout> | null = null

// ── 发版自动更新：线上构建号与当前页面不一致时不再让旧页面继续写档 ──
// 服务端会拒收旧协议的保存；旧页面在大厅时直接整页刷新，对局中则提示并在本局结束回大厅/继续时刷新。
const appBuild = import.meta.env.PROD ? readOwnAppBuild() : ''
const updateReady = ref(false)
const updateApplying = ref(false)
let versionCheckTimer: ReturnType<typeof setInterval> | null = null
let updateReloading = false

async function checkAppUpdate() {
  if (!appBuild || updateReloading) return
  const remoteBuild = await fetchRemoteAppBuild()
  if (!isNewAppBuild(appBuild, remoteBuild)) return
  updateReady.value = true
  maybeAutoApplyUpdate()
}

function isSafeToReloadForUpdate(): boolean {
  return showLobby.value
    && !accountGateVisible.value
    && !localAccountStore.conflict.value
    && !accountSaveBusy.value
}

function applyAppUpdateNow() {
  if (updateReloading) return
  updateApplying.value = true
  updateReloading = true
  // 本机进度每次改动都已同步写入 localStorage；这里再给云端保存至多 1.2 秒，
  // 随后整页刷新到新构建（新构建启动时会读取并补传本机未保存草稿）。
  const flush = localAccountStore.current.value && localAccountStore.dirty.value
    ? localAccountStore.saveNow().catch(() => undefined)
    : Promise.resolve()
  const timeout = new Promise<void>((resolve) => { window.setTimeout(resolve, 1200) })
  void Promise.race([flush, timeout]).finally(() => {
    window.location.reload()
  })
}

function maybeAutoApplyUpdate() {
  if (updateReady.value && isSafeToReloadForUpdate()) applyAppUpdateNow()
}

function handleClientOutdated() {
  updateReady.value = true
  maybeAutoApplyUpdate()
}

function showAccountSaveFeedback(text: string, clearAfterMs = 3200) {
  accountSaveFeedback.value = text
  if (accountSaveFeedbackTimer) clearTimeout(accountSaveFeedbackTimer)
  accountSaveFeedbackTimer = setTimeout(() => {
    accountSaveFeedback.value = ''
    accountSaveFeedbackTimer = null
  }, clearAfterMs)
}
onUnmounted(() => {
  if (accountSaveFeedbackTimer) clearTimeout(accountSaveFeedbackTimer)
})

function formatClock(ts: number): string {
  const date = new Date(ts)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

const accountSyncTone = computed<'ok' | 'busy' | 'warn' | 'error'>(() => {
  if (accountConflict.value || accountSyncStatus.value === 'error') return 'error'
  if (accountSyncStatus.value === 'offline') return 'warn'
  if (accountSyncStatus.value === 'syncing' || accountSaveBusy.value) return 'busy'
  if (accountDirty.value) return 'warn'
  return 'ok'
})

const accountSyncLabel = computed(() => {
  if (!accountProfile.value) return ''
  if (accountSaveFeedback.value) return accountSaveFeedback.value
  if (accountConflict.value) return '云端进度有更新，等你选择保留哪一份'
  if (accountSyncStatus.value === 'syncing' || accountSaveBusy.value) return '正在保存…'
  if (accountSyncStatus.value === 'offline') return '离线中，联网后会自动保存'
  if (accountSyncStatus.value === 'error') return accountLastError.value || '保存失败，请稍后重试'
  if (accountDirty.value) return '有改动还没保存到云端'
  if (accountLastSavedAt.value) return `已保存 ${formatClock(accountLastSavedAt.value)}`
  return '进度已同步到云端'
})

const headerSaveLabel = computed(() => {
  if (!accountProfile.value) return ''
  return accountSaveBusy.value ? '保存中' : '保存'
})
const headerSaveTitle = computed(() => accountSyncLabel.value || '保存进度到云端')

async function saveAccountNow() {
  if (accountSaveBusy.value || !accountProfile.value) return
  accountSaveBusy.value = true
  try {
    const result = await localAccountStore.saveNow()
    if (result.ok) showAccountSaveFeedback('已保存到云端')
    else if (!result.conflict) showAccountSaveFeedback(result.error ?? '保存失败，请稍后再试', 4200)
  } finally {
    accountSaveBusy.value = false
  }
}

function keepLocalAccountProgress() {
  localAccountStore.resolveConflict('local')
  showAccountSaveFeedback('已选择本机进度，正在覆盖云端')
}

function loadCloudAccountProgress() {
  localAccountStore.resolveConflict('cloud')
  showAccountSaveFeedback('已载入云端进度')
}

/** 设置弹窗「重置本轮进度」：清空存档并恢复起始资金（1000 元），保留账号/角色/通关次数，方便从头重开。 */
function resetLocalRoundProgress() {
  if (!accountProfile.value) return
  const result = localAccountStore.resetRoundProgress()
  if (!result.ok) return
  usedRivalNames.value = []
  bankedRecords.value = [0, 0, 0, 0]
  roundsPlayed.value = [0, 0, 0, 0]
  eliminatedRivals.value = []
  currentHandSeed.value = null
  localClearNotice.value = ''
  lobbyNotice.value = ''
  settingsOpen.value = false
  showAccountSaveFeedback('已重置本轮进度')
}

function handleHandStarted(info: {
  round: number
  honba: number
  dealer: number
  scores: number[]
  initialWall: TileType[]
  openingDice: [number, number]
  openingSecondDice: [number, number]
}) {
  if (!localAccountStore.current.value) return
  const roster = players.value.slice(1, 4).map((player) => player.name)
  const rivalNames = roster.length === 3
    ? roster
    : normalizeRivalRoster(undefined, usedRivalNames.value, localHumanSeed.name, rivalPool.value).rivalNames
  usedRivalNames.value = [...new Set([...usedRivalNames.value, ...rivalNames])]
  const seed = normalizeHandSeed({
    initialWall: info.initialWall,
    openingDice: info.openingDice,
    openingSecondDice: info.openingSecondDice,
  })
  currentHandSeed.value = seed
  // 每一局（含新赛季第一局）发完牌就落存档与发牌种子：中途退出/刷新后同一副牌重开，不能换牌重摇庄位。
  localAccountStore.saveMatchProgress({
    rulesetId: selectedRule.value,
    baseAmount: DEFAULT_BASE_AMOUNT,
    round: info.round,
    dealer: info.dealer,
    honba: info.honba,
    scores: info.scores.map((score) => Math.round(score)),
    rivalNames,
    usedRivalNames: usedRivalNames.value,
    banked: [...bankedRecords.value],
    roundsPlayed: [...roundsPlayed.value],
    eliminated: eliminatedRivals.value.map((item) => ({ ...item })),
    ...(seed ? { handSeed: seed } : {}),
  }, { deferPush: true })
}

/** 中局快照（每回合决策前 / 每次出牌待响应时）：把当前手牌、牌墙、各家副露与流程恢复点落存档。 */
function handleHandProgress(snapshot: JiananHandSnapshot) {
  if (!localAccountStore.current.value) return
  const state = snapshot.state
  const roster = state.players.slice(1, 4).map((player) => player.name)
  const rivalNames = roster.length === 3
    ? roster
    : normalizeRivalRoster(undefined, usedRivalNames.value, localHumanSeed.name, rivalPool.value).rivalNames
  usedRivalNames.value = [...new Set([...usedRivalNames.value, ...rivalNames])]
  localAccountStore.saveMatchProgress({
    rulesetId: selectedRule.value,
    baseAmount: DEFAULT_BASE_AMOUNT,
    round: state.round,
    dealer: state.dealer,
    honba: state.honba,
    scores: state.players.map((player) => Math.round(Number(player.score) || 0)),
    rivalNames,
    usedRivalNames: usedRivalNames.value,
    banked: [...bankedRecords.value],
    roundsPlayed: [...roundsPlayed.value],
    eliminated: eliminatedRivals.value.map((item) => ({ ...item })),
    ...(currentHandSeed.value ? { handSeed: currentHandSeed.value } : {}),
    handSnapshot: snapshot,
  }, { deferPush: true })
}

function handleLocalRoundSettled(settled: RoundResult) {
  if (!localAccountStore.current.value) return
  localClearNotice.value = ''
  currentHandSeed.value = null
  const seatBalance = startingBalance()
  const humanName = localHumanSeed.name
  let humanBalance = Math.round(Number(players.value[0]?.score) || 0)
  const humanBanked = Math.max(0, Math.round(Number(bankedRecords.value[0]) || 0))
  const aiPlayers = players.value.slice(1, 4)
  const humanBroke = isBroke(humanBalance)
  // 本局已打完：四家当前角色出场局数各 +1（用于场均净收益排名；换人后新对手在下方归零）。
  roundsPlayed.value = roundsPlayed.value.map((count) => count + 1)
  // AI 三家与本家每轮带同样的钱（全场固定 1 元场 1000 元）：
  // - 余额不足 1 元的对手换下一位新对手（从本赛季对手池里按顺序补位，带起始资金上场、出场局数归零）；
  //   只要有人换下，在场所有人（含本家）余额向起始资金对齐：超出部分自动存入，低于部分先用各自存入回补，避免老对手滚雪球又让存入闲置。
  //   本家刚被打光时先跳过本家自动对齐（alignHuman=false）：改由玩家选择是否花起始资金重新入场。
  // - 没有新对手可换（对手池里只剩最后两位对手）：进入赛区决赛，所有座位按「场均净收益 =（余额 + 存入 − 起始资金）÷ 出场局数」排名
  //   （被打光者负余额与出场局数保留），避免后来上场的高强度对手因积蓄少被早场对手压住；
  //   前 2 名晋级上一级（世界赛前 2 名卫冕，3/4 名降回全国），并解锁决赛中排名低于本家的对手。
  let clears = 0
  let outcome: ReturnType<typeof resolveAiBankruptcies> | null = null
  if (aiPlayers.length === 3) {
    outcome = resolveAiBankruptcies({
      seats: aiPlayers.map((player, index) => ({
        name: player.name,
        balance: Math.round(Number(player.score) || 0),
        banked: Math.max(0, Math.round(Number(bankedRecords.value[index + 1]) || 0)),
        rounds: roundsPlayed.value[index + 1] ?? 0,
      })),
      usedRivalNames: usedRivalNames.value,
      humanName,
      humanBalance,
      humanBanked,
      humanRounds: roundsPlayed.value[0] ?? 0,
      aiBalance: seatBalance,
      rivalPool: rivalPool.value,
      alignHuman: !humanBroke,
    })
    clears = outcome.clears
  }
  if (humanBroke && !outcome?.endgame) {
    // 本家打光但总资产（结算后余额 + 存入，负余额照扣）≥ 起始资金：可消耗起始资金重新入场。
    const quote = quoteHumanReentry(humanBalance, humanBanked, seatBalance)
    if (quote.canReenter) {
      // 待玩家选择：先按 AI 同局破产结果落位（含换人 / 对齐），记本局战绩并保留存入与负数余额存档，
      // 刷新或回大厅后仍能选择「重新入场」或「放弃并淘汰」，不会退回上一手重打。
      if (outcome) {
        aiPlayers.forEach((player, index) => {
          const seat = outcome!.seats[index]
          if (!seat) return
          player.name = seat.name
          player.score = seat.balance
          player.avatar = characterAvatarByName(seat.name) ?? player.avatar
        })
        bankedRecords.value = [
          humanBanked,
          ...outcome.seats.map((seat) => Math.max(0, Math.round(Number(seat.banked) || 0))),
        ]
        roundsPlayed.value = [
          roundsPlayed.value[0] ?? 0,
          ...outcome.seats.map((seat) => Math.max(0, Math.floor(Number(seat.rounds) || 0))),
        ]
        eliminatedRivals.value = [
          ...eliminatedRivals.value,
          ...(outcome.eliminated ?? []).map((item) => ({ ...item })),
        ]
        usedRivalNames.value = outcome.usedRivalNames
      }
      localAccountStore.applyRoundOutcome({ result: settled, balance: humanBalance, bankrupt: true })
      const matchType = game.matchType.value
      const next = advanceMatchState({
        round: round.value,
        dealer: dealer.value,
        honba: honba.value,
        matchType,
        result: settled,
        playerCount: players.value.length || 4,
        infinite: true,
      })
      const finalRoster = players.value.slice(1, 4).map((player) => player.name)
      localAccountStore.saveMatchProgress({
        rulesetId: selectedRule.value,
        baseAmount: DEFAULT_BASE_AMOUNT,
        round: next.round,
        dealer: next.dealer,
        honba: next.honba,
        scores: players.value.map((player) => Math.round(Number(player.score) || 0)),
        rivalNames: finalRoster.length === 3
          ? finalRoster
          : normalizeRivalRoster(undefined, usedRivalNames.value, humanName, rivalPool.value).rivalNames,
        usedRivalNames: usedRivalNames.value,
        banked: [...bankedRecords.value],
        roundsPlayed: [...roundsPlayed.value],
        eliminated: eliminatedRivals.value.map((item) => ({ ...item })),
      })
      return
    }
    // 总资产不足起始资金：判定淘汰，沿用现行破产规则（市级重开 / 其余降一级，点「重新开始」时结算并重建对手池）。
    // 角色解锁、图鉴与成就保留；余额按本局结算记入（不足 1 元），存档清空避免续玩旧赛季。
    localAccountStore.applyRoundOutcome({ result: settled, balance: humanBalance, bankrupt: true })
    localAccountStore.clearSavedMatch()
    usedRivalNames.value = []
    bankedRecords.value = [0, 0, 0, 0]
    roundsPlayed.value = [0, 0, 0, 0]
    eliminatedRivals.value = []
    const region = currentRegion.value
    const target = RELEGATION_TARGET[region]
    localClearNotice.value = target === region
      ? '中途破产 · 吉安赛区新一季强制重开（角色解锁、图鉴与成就保留），回大厅点「重新开始」'
      : `中途破产 · 将降级至${REGIONS[target].name}（按该级起始资金重新发放，角色解锁、图鉴与成就保留），回大厅点「重新开始」`
    return
  }
  if (outcome?.endgame) {
    const standings = outcome.standings
    const humanStanding = standings.find((item) => item.isHuman)
    const humanRank = humanStanding?.rank ?? standings.length
    const seasonEliminated = [...eliminatedRivals.value, ...(outcome.eliminated ?? [])]
    // 赛区结算：晋级 / 留级 / 卫冕 / 降级，解锁被击败对手，刷新成就，余额回到起始资金并清空存档；
    // 同时把本季最终赛区排名快照写进进度，供结算面板「查看最终赛区排名」与大厅回看（不再只是单纯重开）。
    const finish = localAccountStore.finishRegionSeason({
      standings: standings.map((item) => ({
        name: item.name,
        isHuman: item.isHuman,
        rank: item.rank,
        balance: item.balance,
        banked: item.banked,
        total: item.total,
        rounds: item.rounds,
        averageNet: item.averageNet,
      })),
      eliminated: seasonEliminated,
      humanRank,
    })
    pendingSeasonFinal.value = finish.lastSeason ?? localAccountStore.current.value?.progression.lastSeason ?? null
    const current = localAccountStore.current.value
    const nextPool = current?.progression.rivalPool ?? rivalPool.value
    const freshRoster = normalizeRivalRoster(undefined, [], humanName, nextPool)
    aiPlayers.forEach((player, index) => {
      const name = freshRoster.rivalNames[index] ?? player.name
      player.name = name
      player.score = seatBalance
      player.avatar = characterAvatarByName(name) ?? player.avatar
    })
    humanBalance = seatBalance
    players.value[0].score = seatBalance
    bankedRecords.value = [0, 0, 0, 0]
    roundsPlayed.value = [0, 0, 0, 0]
    eliminatedRivals.value = []
    usedRivalNames.value = freshRoster.usedRivalNames
    // 夺冠的 clears +1 已由 finishRegionSeason 记入；这里只记本局存入与牌局成就，避免重复 +1
    const roundEffects = localAccountStore.applyRoundOutcome({ result: settled, balance: humanBalance, clears: 0 })
    const rewardText = formatRewards(
      [...(finish.unlocked ?? []), ...roundEffects.unlocked],
      [...(finish.newAchievements ?? []), ...roundEffects.newAchievements],
    )
    const baseNotice = finish.ok && finish.outcome
      ? finish.outcome.notice
      : `决赛结束 · 第 ${humanRank} 名，新一季重新出发`
    const fullNotice = rewardText ? `${baseNotice}　${rewardText}` : baseNotice
    localClearNotice.value = fullNotice
    lobbyNotice.value = fullNotice
    currentHandSeed.value = null
    return
  }
  if (outcome?.replaced) {
    aiPlayers.forEach((player, index) => {
      const seat = outcome!.seats[index]
      if (!seat) return
      player.name = seat.name
      player.score = seat.balance
      player.avatar = characterAvatarByName(seat.name) ?? player.avatar
    })
    humanBalance = outcome.humanBalance
    players.value[0].score = humanBalance
    bankedRecords.value = [
      outcome.humanBanked,
      ...outcome.seats.map((seat) => Math.max(0, Math.round(Number(seat.banked) || 0))),
    ]
    roundsPlayed.value = [
      roundsPlayed.value[0] ?? 0,
      ...outcome.seats.map((seat) => Math.max(0, Math.floor(Number(seat.rounds) || 0))),
    ]
    eliminatedRivals.value = [
      ...eliminatedRivals.value,
      ...(outcome.eliminated ?? []).map((item) => ({ ...item })),
    ]
    usedRivalNames.value = outcome.usedRivalNames
    localClearNotice.value = `有人被打光换人：超出 ${seatBalance} 元自动存入，低于的用存入补足（不足补多少算多少）`
  }
  localAccountStore.applyRoundOutcome({ result: settled, balance: humanBalance, clears })
  const matchType = game.matchType.value
  const next = advanceMatchState({
    round: round.value,
    dealer: dealer.value,
    honba: honba.value,
    matchType,
    result: settled,
    playerCount: players.value.length || 4,
    infinite: true,
  })
  const finalRoster = players.value.slice(1, 4).map((player) => player.name)
  localAccountStore.saveMatchProgress({
    rulesetId: selectedRule.value,
    baseAmount: DEFAULT_BASE_AMOUNT,
    round: next.round,
    dealer: next.dealer,
    honba: next.honba,
    scores: players.value.map((player) => Math.round(Number(player.score) || 0)),
    rivalNames: finalRoster.length === 3
      ? finalRoster
      : normalizeRivalRoster(undefined, usedRivalNames.value, humanName, rivalPool.value).rivalNames,
    usedRivalNames: usedRivalNames.value,
    banked: [...bankedRecords.value],
    roundsPlayed: [...roundsPlayed.value],
    eliminated: eliminatedRivals.value.map((item) => ({ ...item })),
  })
}

function resumeSavedMatch() {
  const saved = activeSavedMatch.value
  if (!saved || accountGateVisible.value || localBroke.value) return
  if (saved.rulesetId !== 'jianan-legacy') return
  selectedRule.value = saved.rulesetId
  const roster = normalizeRivalRoster(saved.rivalNames, saved.usedRivalNames, localHumanSeed.name, rivalPool.value)
  usedRivalNames.value = roster.usedRivalNames
  bankedRecords.value = [0, 1, 2, 3].map((index) => Math.max(0, Math.round(Number(saved.banked?.[index]) || 0)))
  roundsPlayed.value = [0, 1, 2, 3].map((index) => Math.max(0, Math.floor(Number(saved.roundsPlayed?.[index]) || 0)))
  eliminatedRivals.value = (saved.eliminated ?? []).map((item) => ({ ...item }))
  currentHandSeed.value = normalizeHandSeed(saved.handSeed)
  localClearNotice.value = ''
  resetTableReady()
  startBgm()
  // 优先用中局盘面快照：从上次退出时的那一手牌继续（同一手牌、同一庄位、已打出的牌都在），
  // 退出不能换牌、也不能靠退出一直坐庄。
  const snapshot = normalizeHandSnapshot(saved.handSnapshot)
  if (snapshot && jiananGame.resumeHand(snapshot, { waitForTableReady })) return
  // 没有快照（开局动画期间退出/旧存档）：用同一副牌山 + 同一组骰点重开本局，同样不能换牌。
  const seed = currentHandSeed.value
  startGame('east', {
    waitForTableReady,
    dealer: saved.dealer,
    round: saved.round,
    honba: saved.honba,
    scores: saved.scores,
    rivalNames: roster.rivalNames,
    ...(seed ? {
      initialWall: seed.initialWall,
      openingDice: seed.openingDice,
      openingSecondDice: seed.openingSecondDice,
    } : {}),
  })
}

function startNewLocalMoneyMatch() {
  // 有待选择重新入场的存档时不能直接走「重新开始」绕过选择（须由结算面板 / 大厅的重新入场或放弃按钮处理）。
  if (pendingReentry.value) return
  const wasBroke = localBroke.value
  if (wasBroke) {
    // 破产结算：市级强制重开、其余降一级（按该级起始资金重新发放，不带上级余额）；保留解锁/图鉴/成就。
    const result = localAccountStore.handleBankruptcy()
    if (!result.ok) return
    const rewardText = formatRewards([], result.newAchievements ?? [])
    const notice = result.notice ?? ''
    const full = rewardText ? `${notice}　${rewardText}` : notice
    lobbyNotice.value = full
  }
  currentHandSeed.value = null
  localClearNotice.value = ''
  const seatBalance = startingBalance()
  const balance = localAccountStore.current.value?.balance ?? seatBalance
  const pool = localAccountStore.current.value?.progression.rivalPool ?? rivalPool.value
  // 新赛季从本赛季对手池最温和的三位开始（之后换人按顺序越来越凶），存入清零。
  const roster = normalizeRivalRoster(undefined, [], localHumanSeed.name, pool)
  usedRivalNames.value = roster.usedRivalNames
  bankedRecords.value = [0, 0, 0, 0]
  roundsPlayed.value = [0, 0, 0, 0]
  eliminatedRivals.value = []
  // 新开一局：本家带当前余额（新赛季即起始资金），三家 AI 带起始余额（无限局，打到破产或进入终局结算）。
  startGame('east', {
    waitForTableReady,
    scores: [balance, seatBalance, seatBalance, seatBalance],
    rivalNames: roster.rivalNames,
  })
}

/** 把重新入场结果同步到牌局会话（余额 / 存入 / 三家对手），并提示入场信息。 */
function applyReenteredState(result: {
  balance?: number
  banked?: number
  seats?: Array<{ balance?: number; banked?: number }>
}): void {
  const seats = result.seats ?? []
  const bankedAfter = Math.max(0, Math.round(Number(result.banked) || 0))
  bankedRecords.value = [
    bankedAfter,
    ...seats.map((seat) => Math.max(0, Math.round(Number(seat.banked) || 0))),
  ]
  const humanBalance = Math.round(Number(result.balance) || 0)
  if (players.value.length) {
    players.value[0].score = humanBalance
    seats.forEach((seat, index) => {
      const player = players.value[index + 1]
      if (player) player.score = Math.round(Number(seat.balance) || 0)
    })
  }
  const cap = startingBalance()
  localClearNotice.value = bankedAfter > 0
    ? `已消耗 ${cap} 元重新入场：余额 ${humanBalance} 元，剩余存入 ${bankedAfter} 元`
    : `已消耗 ${cap} 元重新入场：余额 ${humanBalance} 元`
}

/** 结算面板：花起始资金重新入场（全桌按换人规则对齐后继续本赛季，下一局开始带起始资金）。 */
function handleReenterFromSettlement() {
  const result = localAccountStore.reenterAfterBankruptcy()
  if (!result.ok) {
    localClearNotice.value = result.error ?? '重新入场失败'
    return
  }
  applyReenteredState(result)
}

/** 结算面板：放弃重新入场（判定淘汰），沿用现行破产规则，回大厅点「重新开始」结算降级 / 重开。 */
function handleAbandonReentry() {
  localAccountStore.clearSavedMatch()
  currentHandSeed.value = null
  usedRivalNames.value = []
  bankedRecords.value = [0, 0, 0, 0]
  roundsPlayed.value = [0, 0, 0, 0]
  eliminatedRivals.value = []
  localClearNotice.value = ''
}

/** 大厅（刷新后仍保留待入场存档）：花起始资金重新入场，并直接接着本赛季下一局。 */
function reenterFromLobby() {
  if (updateReady.value) {
    applyAppUpdateNow()
    return
  }
  const result = localAccountStore.reenterAfterBankruptcy()
  if (!result.ok) {
    lobbyNotice.value = result.error ?? '重新入场失败'
    return
  }
  applyReenteredState(result)
  lobbyNotice.value = ''
  localClearNotice.value = ''
  resumeSavedMatch()
}

/** 大厅：放弃重新入场（判定淘汰），按现行破产规则结算（市级重开 / 其余降一级）并开新赛季。 */
function abandonReentryFromLobby() {
  const result = localAccountStore.handleBankruptcy()
  if (!result.ok) return
  const rewardText = formatRewards([], result.newAchievements ?? [])
  const notice = result.notice ?? ''
  lobbyNotice.value = rewardText ? `${notice}　${rewardText}` : notice
  startNewLocalMoneyMatch()
}

async function logoutLocalAccount() {
  if (phase.value !== 'lobby') return
  const result = await localAccountStore.logout()
  if (!result.ok) {
    showAccountSaveFeedback(result.error ?? '退出登录失败，请稍后再试', 5200)
    return
  }
  switchingCharacter.value = false
  usedRivalNames.value = []
  bankedRecords.value = [0, 0, 0, 0]
  roundsPlayed.value = [0, 0, 0, 0]
  eliminatedRivals.value = []
  currentHandSeed.value = null
  localClearNotice.value = ''
  lobbyNotice.value = ''
  pendingSeasonFinal.value = null
  seasonFinalOpen.value = false
}

function startGameWithAudio() {
  if (accountGateVisible.value) return
  if (updateReady.value) {
    applyAppUpdateNow()
    return
  }
  pendingSeasonFinal.value = null
  seasonFinalOpen.value = false
  const saved = activeSavedMatch.value
  // 有未打完的存档且未破产：点「开始游戏」直接接着上次对局进入牌桌；
  // 要重开新一轮，走设置里的「重置本轮进度」清档后再点开始。
  if (saved && !localBroke.value && saved.rulesetId === 'jianan-legacy') {
    resumeSavedMatch()
    return
  }
  resetTableReady()
  startBgm()
  // 金额模式：破产时这里先恢复初始余额「重新开始」，再开局。
  startNewLocalMoneyMatch()
}

/** 结算面板的「继续 / 查看最终赛区排名」：决赛结束后先看本季最终排名，确认后再开新赛季。 */
function handleNextRound() {
  // 新版本已就绪：本局已结算并落盘，先刷新到新构建，避免旧页面继续按旧口径写档。
  if (updateReady.value) {
    applyAppUpdateNow()
    return
  }
  if (pendingSeasonFinal.value) {
    resultVisible.value = false
    seasonFinalOpen.value = true
    return
  }
  if (localBroke.value) {
    handleReturnToLobby()
    return
  }
  nextRound()
}

/** 最终赛区排名面板：进入新赛季（开新一季第一局）。 */
function handleSeasonFinalContinue() {
  if (updateReady.value) {
    applyAppUpdateNow()
    return
  }
  seasonFinalOpen.value = false
  pendingSeasonFinal.value = null
  nextRound()
}

/** 最终赛区排名面板：先回大厅（本季排名随时可在大厅赛区路线回看）。 */
function handleSeasonFinalLobby() {
  seasonFinalOpen.value = false
  pendingSeasonFinal.value = null
  handleReturnToLobby()
}

/** 结算面板的「回大厅」：有新版本时先刷新，再回到新版本大厅。 */
function handleReturnToLobby() {
  pendingSeasonFinal.value = null
  seasonFinalOpen.value = false
  if (updateReady.value) {
    applyAppUpdateNow()
    return
  }
  returnToLobby()
}


// 云端账号：回到前台 / 重新联网 / 每 30 秒从账号服务器拉一次最新进度
// （另一台设备刚打完的局、余额、底注、存档都能同步过来；离线改动先排队，联网后自动补传）。
let accountSyncTimer: ReturnType<typeof setInterval> | null = null
function refreshAccountFromCloud() {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
  if (!localAccountStore.current.value) return
  void localAccountStore.sync()
}
function handleForegroundRefresh() {
  refreshAccountFromCloud()
  void checkAppUpdate()
}
onMounted(() => {
  refreshAccountFromCloud()
  document.addEventListener('visibilitychange', handleForegroundRefresh)
  window.addEventListener('online', handleForegroundRefresh)
  window.addEventListener('focus', handleForegroundRefresh)
  window.addEventListener('cobfeel:client-outdated', handleClientOutdated)
  accountSyncTimer = setInterval(refreshAccountFromCloud, 30000)
  if (appBuild) {
    void checkAppUpdate()
    versionCheckTimer = setInterval(() => { void checkAppUpdate() }, 30000)
  }
})
onUnmounted(() => {
  document.removeEventListener('visibilitychange', handleForegroundRefresh)
  window.removeEventListener('online', handleForegroundRefresh)
  window.removeEventListener('focus', handleForegroundRefresh)
  window.removeEventListener('cobfeel:client-outdated', handleClientOutdated)
  if (accountSyncTimer) clearInterval(accountSyncTimer)
  if (versionCheckTimer) clearInterval(versionCheckTimer)
})
// ── 对局回放：列表与查看（只读本机 IndexedDB）──
const replayOpen = ref(false)
const replayView = ref<{ match: ReplayMatch; rounds: ReplayRound[] } | null>(null)

async function openReplay(matchId: string) {
  const match = await replay.storage.loadMatch(matchId)
  if (!match) return
  const rounds = await replay.storage.loadRounds(matchId)
  replayOpen.value = false
  replayView.value = { match, rounds }
}
const showLobby = computed(() => phase.value === 'lobby')
watch(showLobby, (value) => {
  if (value) {
    resetTableReady()
    void checkAppUpdate()
    maybeAutoApplyUpdate()
  } else {
    settingsOpen.value = false
  }
}, { immediate: true })

// 回放落库时机：场末按引擎最终 standings 记录名次；中途回大厅按已打完的局收尾（标「未完成」）。
watch(matchFinished, (finished) => {
  if (!finished) return
  replay.finishAuto(standings.value.map((entry) => ({
    seat: entry.playerIndex,
    name: entry.name,
    score: entry.score,
    rank: entry.rank,
  })))
})
watch(showLobby, (lobby) => {
  if (lobby) replay.finishAuto()
})

watch(result, (value) => {
  if (value || !matchFinished.value) resultVisible.value = Boolean(value)
  // 本地账号：记存入 + 把「继续上次对局」的进度推进到下一局（或整场打完清掉）。
  if (value) {
    handleLocalRoundSettled(value)
    // 每局结算后顺便检查线上版本：若玩到一半发布了新版本，此时提示并等继续/回大厅时刷新。
    void checkAppUpdate()
  }
})

const lastRound = computed(() => {
  // 单机金额模式是无限局：只有本家破产才会结束（由结算面板单独处理），不按局数封顶。
  return false
})
/** 顶栏徽章：全场固定 1 元场，显示「底注 1元 · 存入 X元」。 */
const headerBaseLabel = computed(() => (
  `底注 ${DEFAULT_BASE_AMOUNT}元 · 存入 ${Math.max(0, Math.round(Number(bankedRecords.value[0]) || 0))}元`
))
/** 牌桌座位/结算的分数单位：单机金额模式按「元」显示。 */
const tableScoreUnit = '元'
/** 顶栏局数胶囊里的庄家角色名：按本局庄家座位（0..3）取在座角色名，取不到时不显示庄家段。 */
const headerDealerName = computed(() => {
  const seat = Math.round(Number(dealer.value))
  if (!Number.isInteger(seat) || seat < 0) return ''
  return players.value[seat]?.name ?? ''
})


function changeTableTheme(theme: TableThemeName) {
  tableThemeName.value = theme
  explicitTableThemeSelected.value = true
  const url = new URL(window.location.href)
  // 手动选择（包括墨玉）始终写入 URL，刷新后仍尊重用户覆盖。
  url.searchParams.set('theme', theme)
  window.history.replaceState(window.history.state, '', url)
}

</script>

<template>
  <OrientationGate v-if="!replayOpen && !replayView" :theme-name="tableThemeName" />
  <main
    class="game-app"
    :class="[{ 'is-lobby': showLobby }, themePresentation.typography.headingClass]"
    :data-table-theme="tableThemeName"
    :data-theme-player-frame="themePresentation.hud.playerFrame"
    :data-theme-particle="themePresentation.shell.particle"
    :data-theme-loading="themePresentation.presentation.loading"
    :style="themePresentationStyle"
  >
    <div :class="{ 'has-three-scene': players.length }">
      <GameShellHeader
        :phase="showLobby ? 'lobby' : phase"
        :has-players="Boolean(players.length)"
        :match-name="matchName"
        :round-label="roundLabel"
        :honba="honba"
        :dealer-name="headerDealerName"
        :base-label="headerBaseLabel"
        :rival-label="headerRivalLabel"
        :theme-name="tableThemeName"
        :save-label="headerSaveLabel"
        :save-dirty="accountDirty || Boolean(accountConflict)"
        :save-title="headerSaveTitle"
        :save-busy="accountSaveBusy"
        :settings-only="showLobby"
        @open-rules="rulesOpen = true"
        @open-settings="settingsOpen = true"
        @change-theme="changeTableTheme"
        @save-account="saveAccountNow"
      />

      <GameTableHud
        v-if="players.length && user"
        :players="players"
        :user="user"
        :phase="phase"
        :wall="wall"
        :wall-head-drawn="wallHeadDrawn"
        :wall-count="wallCount"
        :current-player="currentPlayer"
        :selected-index="selectedIndex"
        :turn-seconds="turnSeconds"
        :last-discard="lastDiscard"
        :action-prompt="actionPrompt"
        :announcement="announcement"
        :table-action-event="tableActionEvent"
        :score-flow-event="scoreFlowEvent"
        :result="result"
        :win-effect="winEffect"
        :win-presentation="winPresentation"
        :reveal-hands="revealHands"
        :match-finished="matchFinished"
        :winning-player-index="winningPlayerIndex"
        :dealer="dealer"
        :is-user-turn="isUserTurn"
        :user-can-hu="userCanHu"
        :match-name="matchName"
        :round-label="roundLabel"
        :deal-animation="dealAnimation"
        :opening-stage="openingStage"
        :dice-values="diceValues"
        :dice-thrower-index="diceThrowerIndex"
        :user-current-waits="userCurrentWaits"
        :user-ting-options="userTingOptions"
        :user-discard-waits="userDiscardWaits"
        :user-kongs="userKongs"
        :joker-tiles="jokerTiles"
        :wildcard-tiles="wildcardTiles"
        :theme-name="tableThemeName"
        :ruleset-id="selectedRule"
        :second-dice="jiananSecondDice"
        :flip-tile="flipTile"
        :wall-break-index="wallBreakIndex"
        :flip-stack="flipStack"
        :score-unit="tableScoreUnit"
        @select-tile="selectTile"
        @clear-selection="clearUserSelection"
        @discard="userDiscard"
        @pass="userPass"
        @peng="userPeng"
        @chi="userChi"
        @gang-from-discard="userGangFromDiscard"
        @gang="userGang"
        @hu="userHu"
        @ready="handleTableReady"
        @next-round="handleNextRound"
        @return-to-lobby="handleReturnToLobby"
      />

      <LobbyView
        v-if="showLobby"
        :account-name="accountCharacter?.name"
        :account-emoji="accountCharacter?.emoji"
        :account-avatar="accountCharacter?.avatar"
        :account-username="accountUsername"
        :account-stats="accountStats"
        :account-balance="accountBalance"
        :can-switch-character="canSwitchCharacter"
        :rivals="lobbyRivals"
        :rival-progress="rivalProgress"
        :rival-wall="rivalWall"
        :progression="progression"
        :notice="lobbyNotice"
        :saved-match-label="savedMatchLabel"
        :sync-label="accountSyncLabel"
        :sync-tone="accountSyncTone"
        :save-busy="accountSaveBusy"
        :pending-reentry="pendingReentry"
        @switch-character="openSwitchCharacter"
        @logout-account="logoutLocalAccount"
        @save-account="saveAccountNow"
        @start-local="startGameWithAudio"
        @reenter="reenterFromLobby"
        @abandon-reentry="abandonReentryFromLobby"
        @open-replay="replayOpen = true"
        @dismiss-notice="lobbyNotice = ''"
        @switch-region="switchRegionFromLobby"
      />

      <SettlementOverlay
        v-model:result-visible="resultVisible"
        :result="result"
        :match-finished="matchFinished"
        :last-round="lastRound"
        :dealer="dealer"
        :match-name="matchName"
        :standings="standings"
        :joker-tiles="jokerTiles"
        :wildcard-tiles="wildcardTiles"
        :joker-rank="tuiJingJokerRank"
        :theme-name="tableThemeName"
        :money-mode="true"
        :local-broke="localBroke"
        :restart-balance="restartBalance"
        :broke-hint="brokeHint"
        :reentry-available="Boolean(pendingReentry)"
        :reentry-total="pendingReentry?.total ?? 0"
        :reentry-banked-after="pendingReentry?.banked ?? 0"
        :settlement-notice="localClearNotice"
        :next-label="settlementNextLabel"
        @next-round="handleNextRound"
        @return-to-lobby="handleReturnToLobby"
        @reenter="handleReenterFromSettlement"
        @abandon-reentry="handleAbandonReentry"
      />
      <SeasonFinalDialog
        :open="seasonFinalOpen"
        :snapshot="pendingSeasonFinal"
        can-continue
        @close="handleSeasonFinalLobby"
        @continue="handleSeasonFinalContinue"
      />
      <ReplayListView
        v-model:open="replayOpen"
        :storage="replay.storage"
        :available="replay.available.value"
        @view="openReplay"
      />
      <DisclaimerDialog
        :open="disclaimerGate.open.value"
        @accept="disclaimerGate.accept"
        @decline="disclaimerGate.decline"
      />
    </div>
    <RulesPanel :open="rulesOpen" @close="rulesOpen = false" />
    <LobbySettingsDialog
      :open="settingsOpen"
      :theme-name="tableThemeName"
      :restart-balance="restartBalance"
      :has-account="Boolean(accountProfile)"
      :leaderboard-opt-out="progression?.leaderboardOptOut ?? false"
      @close="settingsOpen = false"
      @change-theme="changeTableTheme"
      @open-rules="settingsOpen = false; rulesOpen = true"
      @reset-progress="resetLocalRoundProgress"
      @update:leaderboard-opt-out="localAccountStore.setLeaderboardOptOut($event)"
    />
    <ReplayViewer
      v-if="replayView"
      :match="replayView.match"
      :rounds="replayView.rounds"
      @close="replayView = null"
    />
    <AccountGate
      v-if="accountGateVisible"
      :changing="switchingCharacter"
      @done="switchingCharacter = false"
    />
    <AccountConflictDialog
      v-if="accountConflict && accountProfile"
      :conflict="accountConflict"
      :local="accountProfile"
      @keep-local="keepLocalAccountProgress"
      @load-cloud="loadCloudAccountProgress"
    />
  </main>
  <Teleport to="body">
    <div v-if="updateReady" class="app-update-banner" role="status" aria-live="polite" data-testid="app-update-banner">
      <span>{{ updateApplying ? '正在更新到新版本…' : '发现新版本，本局结束后自动更新' }}</span>
      <button v-if="!updateApplying" type="button" data-testid="app-update-reload" @click="applyAppUpdateNow">立即刷新</button>
    </div>
  </Teleport>
</template>

<style scoped>
.app-update-banner {
  position: fixed;
  left: 50%;
  bottom: calc(14px + env(safe-area-inset-bottom, 0px));
  transform: translateX(-50%);
  z-index: 4000;
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: calc(100vw - 24px);
  padding: 8px 12px 8px 14px;
  border-radius: 999px;
  border: 1px solid rgba(217, 182, 94, 0.55);
  background: rgba(20, 18, 14, 0.94);
  color: #f6e7c1;
  font-size: 13px;
  line-height: 1.35;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.35);
}
.app-update-banner button {
  flex: none;
  padding: 5px 12px;
  border: 0;
  border-radius: 999px;
  background: linear-gradient(180deg, #f0d78c, #c9a24c);
  color: #2a1f0c;
  font-weight: 700;
  font-size: 12px;
  cursor: pointer;
}
</style>
