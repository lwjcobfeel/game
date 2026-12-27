// 单机账号（云端同步版）：账号、密码哈希、所选角色、余额/战绩与未打完的牌局都存在 NAS 账号服务（/api/account）里，
// 电脑浏览器、安卓 App、手机浏览器登录同一个账号就是同一份数据。
// 本机保留「当前档案 + 最后同步到的版本号（rev）」：对局过程随时改本机档案并自动/手动整档保存；
// 保存带 baseRev 做版本校验，云端已被别的设备改过时进入冲突状态，由玩家选择保留本机还是载入云端，不会后写覆盖。
// 旧版（纯本地）账号数据在首次登录/启动时自动迁移上云。
import { computed, ref, type ComputedRef } from 'vue'
import type { RoundResult } from '../../game/core/contracts/gamePort'
import { canonicalCharacterName, characterById, type RegionId, type TableCharacter } from '../../game/core/local/tableCharacters'
import {
  DEFAULT_BASE_AMOUNT,
  isBroke,
  normalizeBalance,
  quoteHumanReentry,
  resolveHumanReentry,
  startingBalance,
} from '../../game/core/local/tableMoney'
import {
  buildSeasonFinalSnapshot,
  buyCharacterWithUnlockFunds,
  carryToUnlockFunds,
  finishSeason,
  normalizeProgression,
  resolveRelegation,
  switchRegion as switchProgressionRegion,
  syncPoolWithCharacter,
  unlockCharacters,
  type BuyCharacterResult,
  type RegionProgression,
  type SeasonFinalInputEliminated,
  type SeasonFinalInputStanding,
  type SeasonFinalSnapshot,
  type SeasonOutcome,
  type StandingLike,
} from '../../game/core/local/regionProgression'
import {
  achievementById,
  deriveAchievementIds,
  deriveRoundAchievementIds,
  mergeAchievementRecords,
} from '../../game/core/local/achievements'
import {
  cloudAccountApi,
  type CloudAccountApi,
  type CloudAccountResult,
  type CloudSaveSnapshot,
} from '../cloud/cloudAccountApi'
import {
  normalizeHandSeed,
  normalizeHandSnapshot,
  type JiananHandSnapshot,
  type SavedHandSeed,
} from '../../game/variants/jianan/jiananHandSnapshot'
import { TABLE_RULES_VERSION } from '../../game/core/rules/rulesVersion'

// 旧版纯本地账号（用于迁移）：cobfeel_local_accounts_v1 / cobfeel_local_session_v1
const LEGACY_ACCOUNTS_KEY = 'cobfeel_local_accounts_v1'
const LEGACY_SESSION_KEY = 'cobfeel_local_session_v1'
// 云端模式本机状态
const STATE_KEY = 'cobfeel_cloud_state_v1'
const CACHE_KEY = 'cobfeel_cloud_profile_v1' // 旧版缓存键；新版本仍同步写一份便于降级读取
const SESSION_KEY = 'cobfeel_cloud_session_v1' // 旧版会话键（仅启动迁移时读一次）
const PENDING_KEY = 'cobfeel_cloud_pending_v1' // 旧版离线命令队列（仅启动迁移时读一次）

/** 账号数据版本：v2 = 按「元」记余额/输赢、无限局存档；v1 旧数据读入时迁移。 */
const STORE_VERSION = 2
export const PASSWORD_MIN_LENGTH = 4
const USERNAME_PATTERN = /^[\u4e00-\u9fa5A-Za-z0-9_]{2,12}$/

export interface LocalAccountStats {
  /** 已打完的局数（含流局） */
  rounds: number
  /** 胡牌局数（本家胡） */
  wins: number
  /** 本轮从初始余额起算的累计净输赢（元） */
  netScore: number
  /** 本家破产次数 */
  bankruptcies: number
  /** 通关次数（终局按场均净收益夺冠） */
  clears: number
}

/** 赛区排名里的已淘汰对手：total 为出局当局结算后的总资产（可为负）；balance/banked/rounds 为新版明细。 */
export interface SavedEliminatedRival {
  name: string
  total: number
  balance?: number
  banked?: number
  /** 出局时本赛季出场局数（旧记录没有） */
  rounds?: number
}

/** 没打完的一局：下次登录可以接着打（记录规则、底注、第几局、庄家、本庄、四家余额与战绩、在座 AI）。 */
export interface SavedLocalMatch {
  rulesetId: string
  /** 保存时的牌桌规则口径版本（缺省为旧版 v1）；与当前版本不一致时按新口径清档重开 */
  rulesVersion?: number
  /** 底注（元 / 底分）：全场固定 1 元场，字段保留用于兼容旧存档，值恒为 1 */
  baseAmount: number
  round: number
  dealer: number
  honba: number
  /** 四家余额（元）：[本家, AI1, AI2, AI3] */
  scores: number[]
  /** 四家累计存入（元）：[本家, AI1, AI2, AI3]；每次换人截断时超过起始资金的余额存入这里 */
  banked: number[]
  /** 四家当前在座角色本赛季出场局数：[本家, AI1, AI2, AI3]；每结算一局 +1，换人后新对手归零（供赛区排名算场均净收益） */
  roundsPlayed?: number[]
  /** 已被淘汰（被打光换下）对手出局当局结算后的总资产（元，可为负），供「赛区排名」展示 */
  eliminated?: SavedEliminatedRival[]
  /** 当前在座的三家 AI 名字 */
  rivalNames: string[]
  /** 本轮循环里已经上过场的 AI 名字（含在座三家） */
  usedRivalNames: string[]
  /** 本局发牌种子（同一副牌山 + 骰点）：开局动画期间尚无中局快照时按同局重开，防退出换牌。 */
  handSeed?: SavedHandSeed
  /** 当前手牌进行中的完整盘面快照：退出/刷新后从同一手牌接着打，防换牌与无限坐庄。 */
  handSnapshot?: JiananHandSnapshot
  updatedAt: number
}

export interface LocalAccountProfile {
  username: string
  /** 所选角色 id（tableCharacters）；空串表示还没选 */
  characterId: string
  /** 本家余额（元）；少于 1 元即破产，不能开局 */
  balance: number
  /** 底注（元 / 底分）：全场固定 1 元场，字段保留用于兼容旧存档，值恒为 1 */
  baseAmount: number
  stats: LocalAccountStats
  savedMatch: SavedLocalMatch | null
  /** 四赛区闯关进度、已解锁角色、成就与排行榜开关 */
  progression: RegionProgression
  createdAt: number
  lastLoginAt: number
  /** 云端版本号：每次服务端保存/变更 +1；本机用它作为下次保存的 baseRev */
  rev?: number
  /** 云端整体重置次数标记：云端大于本机时，说明本机草稿是重置前的旧进度，直接让位给云端不再弹冲突框 */
  resetEpoch?: number
}

interface StoredLocalAccount extends LocalAccountProfile {
  version: number
  salt: string
  passwordHash: string
}

export interface LocalAuthResult {
  ok: boolean
  error?: string
}

export interface LocalSaveResult {
  ok: boolean
  conflict?: boolean
  error?: string
}

export type LocalStorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export type CloudSyncStatus = 'idle' | 'syncing' | 'offline' | 'conflict' | 'error'

export interface LocalRoundOutcome {
  result: RoundResult
  /** 本局结算后本家余额（元） */
  balance: number
  /** 本局是否把本家打到破产（余额 <1 元） */
  bankrupt?: boolean
  /** 本局触发通关的次数（终局按场均净收益夺冠才 +1） */
  clears?: number
  /** 本局被击败（余额打光换下 / 决赛排名低于本家）的对手姓名，用于解锁角色 */
  defeatedRivalNames?: string[]
}

export interface RoundOutcomeEffects {
  /** 本局新解锁的角色 */
  unlocked: TableCharacter[]
  /** 本局新解锁的成就 id */
  newAchievements: string[]
}

export interface SeasonFinishResult {
  ok: boolean
  error?: string
  outcome?: SeasonOutcome
  /** 决赛中击败的对手新解锁的角色 */
  unlocked?: TableCharacter[]
  newAchievements?: string[]
  /** 刚结束的一季最终赛区排名快照（同步保存在 progression.lastSeason） */
  lastSeason?: SeasonFinalSnapshot | null
  /** 四赛区各自最近一次完赛的最终排名快照（本次完赛赛区已覆盖为最新） */
  regionFinals?: Partial<Record<RegionId, SeasonFinalSnapshot>>
  /** 本次结算转入角色解锁金的结余（元） */
  carriedToUnlockFunds?: number
  /** 结算后累计的角色解锁金（元） */
  unlockFunds?: number
}

export interface BankruptcyResult {
  ok: boolean
  error?: string
  /** 新赛季所在赛区 */
  region?: RegionId
  demoted?: boolean
  notice?: string
  newAchievements?: string[]
  /** 本次结算转入角色解锁金的结余（元） */
  carriedToUnlockFunds?: number
  /** 结算后累计的角色解锁金（元） */
  unlockFunds?: number
}

export interface ReenterAfterBankruptcyResult {
  ok: boolean
  error?: string
  /** 重新入场前的总资产（结算后余额 + 存入，元；可为负） */
  total?: number
  /** 重新入场后的桌上余额（元） */
  balance?: number
  /** 重新入场后的剩余存入（元） */
  banked?: number
  /** 全桌按换人规则对齐后的三家对手（余额 / 存入 / 出场局数） */
  seats?: Array<{ name: string; balance: number; banked: number; rounds: number }>
}

export interface StoreBuyCharacterResult extends BuyCharacterResult {
  unlocked?: TableCharacter
  newAchievements?: string[]
}

export interface StoreSwitchRegionResult {
  ok: boolean
  error?: string
  /** 切换后的赛区 */
  region?: RegionId
  /** 给玩家看的一句话提示 */
  notice?: string
  newAchievements?: string[]
  /** 本次结算转入角色解锁金的结余（元） */
  carriedToUnlockFunds?: number
  /** 结算后累计的角色解锁金（元） */
  unlockFunds?: number
}

export interface ResetRoundProgressResult extends LocalAuthResult {
  /** 本次重置转入角色解锁金的结余（元） */
  carriedToUnlockFunds?: number
  /** 重置后累计的角色解锁金（元） */
  unlockFunds?: number
}

/** 云端与本机进度分叉：等玩家选「保留本机覆盖云端」或「载入云端」。 */
export interface CloudConflict {
  cloud: LocalAccountProfile
  cloudRev: number
}

interface StoredCloudState {
  username: string
  token: string
  baseRev: number
  dirty: boolean
  profile: LocalAccountProfile
}

interface CloudSessionCache {
  username: string
  token: string
}

export interface LocalAccountStoreOptions {
  /** 测试可注入假的云端接口；默认走站点同源 /api/account */
  api?: CloudAccountApi
  /** 离线时是否自动 5 秒后重试（测试里可关掉） */
  autoRetry?: boolean
  /** 随机源（全国/世界抽签用；测试可注入固定值） */
  random?: () => number
}

export interface LocalAccountStore {
  /** 当前登录账号（未登录 / 会话失效为 null） */
  current: ComputedRef<LocalAccountProfile | null>
  /** 同步状态：idle 已同步 / syncing 保存中 / offline 离线 / conflict 云端有分叉待处理 / error 保存被拒 */
  syncStatus: ComputedRef<CloudSyncStatus>
  /** 本机是否有尚未保存到云端的改动 */
  dirty: ComputedRef<boolean>
  /** 版本冲突详情（非 null 时等待 resolveConflict） */
  conflict: ComputedRef<CloudConflict | null>
  /** 最近一次保存成功的时间戳（毫秒） */
  lastSavedAt: ComputedRef<number | null>
  /** 最近一次保存失败的原因 */
  lastError: ComputedRef<string>
  /** 兼容旧字段：有未保存改动时为 1，否则 0 */
  pendingSyncCount: ComputedRef<number>
  /** 一次性提示文案（云端重置已自动载入、旧账号迁移冲突、登录失效等），由页面监听展示后 consumeNotice 取走 */
  notice: ComputedRef<string>
  /**
   * 当前档案是否已与云端确认一致：登录/注册/成功拉取/保存成功/冲突选云端/云端重置自动载入后为 true；
   * 启动读到的本地缓存（尚未同步）、离线、冲突待处理、本地有未保存改动时为 false。
   * 页面只在为 true 时按规则版本清旧档——启动瞬间本机缓存可能还留着旧版本号（或过期草稿），
   * 直接用它会拿旧缓存把云端已有的新存档清掉。
   */
  cloudSynced: ComputedRef<boolean>
  /** 启动时的后台恢复/迁移任务（测试可 await） */
  ready: Promise<void>
  /** 取走一次性提示文案（旧账号迁移冲突、登录失效等），读完即清空。 */
  consumeNotice(): string
  register(rawUsername: string, password: string): Promise<LocalAuthResult>
  login(rawUsername: string, password: string): Promise<LocalAuthResult>
  /** 退出登录：本机有未保存改动（离线/保存失败/冲突）时先尝试保存，失败则取消退出，避免丢进度。 */
  logout(): Promise<LocalAuthResult>
  setCharacter(characterId: string): LocalAuthResult
  /** 结算一局：记局数/胡数/累计输赢（元）/破产次数/通关次数，并更新余额；解锁被击败的角色。 */
  applyRoundOutcome(outcome: LocalRoundOutcome): RoundOutcomeEffects
  /** 决赛结束：按名次晋级/留级/降级/卫冕，进入新赛季并重建对手池；同时保存本季最终赛区排名快照。 */
  finishRegionSeason(input: {
    standings: Array<StandingLike & Partial<Omit<SeasonFinalInputStanding, 'name' | 'rank'>>>
    eliminated?: readonly SeasonFinalInputEliminated[]
    humanRank: number
  }): SeasonFinishResult
  /** 中途破产：市级强制重开，其余降一级；余额恢复起始资金（1000 元）并清空存档。 */
  handleBankruptcy(): BankruptcyResult
  /**
   * 本家破产后花起始资金重新入场：要求存档仍在且总资产（结算后余额 + 存入，负余额照扣）≥ 起始资金；
   * 入场后余额 = 起始资金、剩余存入 = 总资产 − 起始资金，三家对手按换人规则对齐同一存档里。
   */
  reenterAfterBankruptcy(): ReenterAfterBankruptcyResult
  /** 用角色解锁金购买图鉴角色（已到达赛区里尚未解锁的角色）；不动当前赛季余额与存入。 */
  buyCharacter(characterId: string): StoreBuyCharacterResult
  /** 切回已到达（打通过）的赛区重打：该赛区新开一季、余额恢复起始资金并清空存档（结余转角色解锁金）；解锁/图鉴/成就保留。 */
  switchRegion(region: RegionId): StoreSwitchRegionResult
  /** 排行榜参与开关：默认参与，可退出。 */
  setLeaderboardOptOut(optOut: boolean): LocalAuthResult
  saveMatchProgress(snapshot: Omit<SavedLocalMatch, 'updatedAt'>, options?: { deferPush?: boolean }): void
  clearSavedMatch(): void
  /** 重置本轮进度：作废未打完存档，余额恢复起始资金（1000 元），本季结余转角色解锁金，累计输赢清零；账号/角色/通关次数保留。 */
  resetRoundProgress(): ResetRoundProgressResult
  /** 破产后重新开始：余额恢复初始余额、累计输赢清零、作废未打完存档；局数/胡数/破产/通关保留。 */
  restartAfterBankruptcy(): LocalAuthResult
  /** 手动点「保存」：立刻把本机进度推到云端并返回结果（冲突时提示选择）。 */
  saveNow(): Promise<LocalSaveResult>
  /** 处理版本冲突：'local' = 用本机覆盖云端；'cloud' = 放弃本机改动载入云端。 */
  resolveConflict(choice: 'local' | 'cloud'): void
  /** 回前台 / 联网 / 定时调用：有改动先保存，没改动则从云端拉最新。 */
  sync(): Promise<void>
}

function resolveLocalStorage(): LocalStorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** 旧版纯本地账号的密码校验（SHA-256(salt:password)，无 SubtleCrypto 时退 FNV）；仅用于校验/迁移旧记录。 */
async function hashPassword(password: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${password}`)
  const subtle = globalThis.crypto?.subtle
  if (subtle) {
    try {
      const digest = await subtle.digest('SHA-256', data)
      return toHex(new Uint8Array(digest))
    } catch {
      // 非安全上下文等极端情况走下面的兜底
    }
  }
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (const byte of data) {
    h1 = Math.imul(h1 ^ byte, 0x01000193) >>> 0
    h2 = Math.imul(h2 + byte, 0x85ebca6b) >>> 0
  }
  return `fnv-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`
}

function normalizeUsername(raw: string): string {
  return typeof raw === 'string' ? raw.trim() : ''
}

function validateUsernameAndPassword(username: string, password: string): string | null {
  if (!USERNAME_PATTERN.test(username)) return '用户名需为 2–12 位中文、字母、数字或下划线'
  if (password.length < PASSWORD_MIN_LENGTH) return `密码至少 ${PASSWORD_MIN_LENGTH} 位`
  if (password.length > 32) return '密码最多 32 位'
  return null
}

function countOrZero(value: unknown): number {
  const numeric = Number(value)
  return Number.isFinite(numeric) ? Math.max(0, Math.floor(numeric)) : 0
}

function normalizeStats(stats: Partial<LocalAccountStats> | undefined, legacy = false): LocalAccountStats {
  const rounds = countOrZero(stats?.rounds)
  return {
    rounds,
    wins: Math.min(rounds, countOrZero(stats?.wins)),
    // 旧版按「分」累计，没法换算成元：局数/胡数保留，累计输赢清零重记。
    netScore: legacy ? 0 : (Number.isFinite(stats?.netScore) ? Math.round(stats!.netScore!) : 0),
    bankruptcies: legacy ? 0 : countOrZero(stats?.bankruptcies),
    clears: legacy ? 0 : countOrZero(stats?.clears),
  }
}

function normalizeStringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim())
    : []
}

/** 改名前的旧规则 id 别名：旧存档 / 旧客户端仍可能带 `lotus-legacy`，读入时统一归到 `jianan-legacy`。 */
const LEGACY_RULESET_ALIASES: Record<string, string> = { 'lotus-legacy': 'jianan-legacy' }

/** 只认 v2 存档（带底注、AI 名单、四家元余额）；旧版「东风场/半庄场」存档没有底注，直接作废。 */
function clampSignedMoney(value: unknown): number | null {
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  return Math.min(1e9, Math.max(-1e9, Math.round(number)))
}

function clampRounds(value: unknown): number | null {
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  return Math.min(1_000_000, Math.max(0, Math.floor(number)))
}

function normalizeEliminatedRivals(raw: unknown): SavedEliminatedRival[] {
  if (!Array.isArray(raw)) return []
  const list: SavedEliminatedRival[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const record = item as { name?: unknown; total?: unknown; balance?: unknown; banked?: unknown; rounds?: unknown }
    const name = canonicalCharacterName(typeof record.name === 'string' ? record.name : '')
    const value = Number(record.total)
    if (!name || !Number.isFinite(value)) continue
    if (list.some((entry) => entry.name === name)) continue
    const entry: SavedEliminatedRival = { name: name.slice(0, 24), total: clampSignedMoney(value) ?? 0 }
    const balance = clampSignedMoney(record.balance)
    const bankedRaw = clampSignedMoney(record.banked)
    // 新版留有 balance/banked 明细时以明细为准校正 total；旧记录没有明细，只保留 total。
    if (balance !== null && bankedRaw !== null) {
      const banked = Math.max(0, bankedRaw)
      entry.balance = balance
      entry.banked = banked
      entry.total = clampSignedMoney(balance + banked) ?? entry.total
    }
    const rounds = clampRounds(record.rounds)
    if (rounds !== null) entry.rounds = rounds
    list.push(entry)
    if (list.length >= 12) break
  }
  return list
}

function normalizeSavedMatch(saved: Partial<SavedLocalMatch> | null | undefined): SavedLocalMatch | null {
  if (!saved || typeof saved !== 'object') return null
  const rawRulesetId = typeof saved.rulesetId === 'string' ? saved.rulesetId : ''
  const rulesetId = LEGACY_RULESET_ALIASES[rawRulesetId] ?? rawRulesetId
  const round = Number(saved.round)
  const dealer = Number(saved.dealer)
  const honba = Number(saved.honba)
  const scores = Array.isArray(saved.scores) ? saved.scores.map((score) => (Number.isFinite(score) ? Math.round(Number(score)) : NaN)) : []
  const bankedRaw = Array.isArray(saved.banked) ? saved.banked : []
  const banked = [0, 1, 2, 3].map((index) => {
    const value = Number(bankedRaw[index])
    return Number.isFinite(value) ? Math.min(1e9, Math.max(0, Math.round(value))) : 0
  })
  const rivalNames = normalizeStringList(saved.rivalNames).map(canonicalCharacterName)
  const usedRivalNames = normalizeStringList(saved.usedRivalNames).map(canonicalCharacterName)
  const eliminated = normalizeEliminatedRivals(saved.eliminated)
  // 旧存档缺少出场局数：用已打到第几局（round - 1）近似估算，保证场均排名不除以 0、四家同分母。
  const rawRoundsPlayed = Array.isArray(saved.roundsPlayed) ? saved.roundsPlayed : null
  const fallbackRounds = Number.isFinite(round) ? Math.max(0, Math.floor(round) - 1) : 0
  const roundsPlayed = [0, 1, 2, 3].map((index) => {
    if (!rawRoundsPlayed) return fallbackRounds
    return clampRounds(rawRoundsPlayed[index]) ?? fallbackRounds
  })
  const handSeed = normalizeHandSeed(saved.handSeed)
  const handSnapshot = normalizeHandSnapshot(saved.handSnapshot)
  if (rulesetId !== 'jianan-legacy') return null
  if (!Number.isFinite(round) || round < 1 || !Number.isFinite(dealer) || !Number.isFinite(honba)) return null
  if (scores.length !== 4 || scores.some((score) => !Number.isFinite(score))) return null
  if (rivalNames.length !== 3) return null
  const rawRulesVersion = Number(saved.rulesVersion)
  const rulesVersion = Number.isFinite(rawRulesVersion) ? Math.max(0, Math.floor(rawRulesVersion)) : 0
  return {
    rulesetId,
    rulesVersion,
    // 全场固定 1 元场：旧存档里的底注字段统一归一为 1。
    baseAmount: DEFAULT_BASE_AMOUNT,
    round: Math.floor(round),
    dealer: ((Math.floor(dealer) % 4) + 4) % 4,
    honba: Math.max(0, Math.floor(honba)),
    scores,
    banked,
    roundsPlayed,
    rivalNames,
    usedRivalNames: [...new Set([...usedRivalNames, ...rivalNames])],
    eliminated,
    ...(handSeed ? { handSeed } : {}),
    ...(handSnapshot ? { handSnapshot } : {}),
    updatedAt: Number.isFinite(saved.updatedAt) ? Number(saved.updatedAt) : 0,
  }
}

/** 克隆存档（含中局盘面快照），避免本机档案 / 云端请求之间共享嵌套引用。 */
function cloneSavedMatch(saved: SavedLocalMatch): SavedLocalMatch {
  const { handSeed: rawSeed, handSnapshot: rawSnapshot, ...rest } = saved
  const handSeed = normalizeHandSeed(rawSeed)
  const handSnapshot = normalizeHandSnapshot(rawSnapshot)
  return {
    ...rest,
    scores: [...saved.scores],
    banked: [...saved.banked],
    roundsPlayed: Array.isArray(saved.roundsPlayed) ? [...saved.roundsPlayed] : [],
    rivalNames: [...saved.rivalNames],
    usedRivalNames: [...saved.usedRivalNames],
    eliminated: (saved.eliminated ?? []).map((item) => ({ ...item })),
    ...(handSeed ? { handSeed } : {}),
    ...(handSnapshot ? { handSnapshot } : {}),
  }
}

function cloneSnapshot(snapshot: SeasonFinalSnapshot): SeasonFinalSnapshot {
  return { ...snapshot, standings: snapshot.standings.map((row) => ({ ...row })) }
}

function cloneProgression(p: RegionProgression): RegionProgression {
  const regionFinals: Partial<Record<RegionId, SeasonFinalSnapshot>> = {}
  for (const [id, snapshot] of Object.entries(p.regionFinals ?? {})) {
    if (snapshot) regionFinals[id as RegionId] = cloneSnapshot(snapshot)
  }
  return {
    ...p,
    seeds: { ...p.seeds },
    rivalPool: [...p.rivalPool],
    unlockedRegions: [...p.unlockedRegions],
    championships: { ...p.championships },
    unlockedCharacters: [...p.unlockedCharacters],
    achievements: { ...p.achievements },
    lastSeason: p.lastSeason ? cloneSnapshot(p.lastSeason) : null,
    regionFinals,
  }
}

/** 把可推导的成就回填进进度（用于读档 / 老存档迁移）。 */
function backfillAchievements(progression: RegionProgression, stats: LocalAccountStats, now = Date.now()): RegionProgression {
  const ids = deriveAchievementIds(stats, progression).filter((id) => !progression.achievements[id])
  if (!ids.length) return progression
  const additions: Record<string, number> = {}
  for (const id of ids) additions[id] = now
  return { ...progression, achievements: mergeAchievementRecords(progression.achievements, additions) }
}

function normalizeProfileWithOptions(raw: Partial<LocalAccountProfile> | null | undefined, random: () => number = Math.random): LocalAccountProfile | null {
  if (!raw || typeof raw !== 'object') return null
  const username = typeof raw.username === 'string' ? raw.username.trim() : ''
  if (!USERNAME_PATTERN.test(username)) return null
  const stats = normalizeStats(raw.stats, false)
  const baseAmount = DEFAULT_BASE_AMOUNT
  const savedMatch = normalizeSavedMatch(raw.savedMatch)
  const characterId = characterById(raw.characterId) ? String(raw.characterId) : ''
  const progression = backfillAchievements(
    normalizeProgression(raw.progression, { characterId, clears: stats.clears, random }),
    stats,
  )
  const revNumber = Number(raw.rev)
  const resetEpochNumber = Number(raw.resetEpoch)
  return {
    username,
    characterId,
    balance: normalizeBalance(raw.balance),
    baseAmount,
    stats,
    savedMatch,
    progression,
    createdAt: Number.isFinite(raw.createdAt) ? Number(raw.createdAt) : Date.now(),
    lastLoginAt: Number.isFinite(raw.lastLoginAt) ? Number(raw.lastLoginAt) : Date.now(),
    ...(Number.isInteger(revNumber) && revNumber > 0 ? { rev: revNumber } : {}),
    ...(Number.isInteger(resetEpochNumber) && resetEpochNumber > 0 ? { resetEpoch: resetEpochNumber } : {}),
  }
}

/** 规范化一份云端档案（也用于读取本机缓存/旧账号）。 */
function normalizeProfile(raw: Partial<LocalAccountProfile> | null | undefined, random: () => number = Math.random): LocalAccountProfile | null {
  return normalizeProfileWithOptions(raw, random)
}

/** 规范旧版本地账号记录（v1 迁移：局数/胡数保留，累计输赢/破产/通关清零，存档作废，默认底注 1 元）。 */
function sanitizeStoredAccount(raw: unknown): StoredLocalAccount | null {
  if (!raw || typeof raw !== 'object') return null
  const candidate = raw as Partial<StoredLocalAccount>
  if (typeof candidate.username !== 'string' || typeof candidate.salt !== 'string' || typeof candidate.passwordHash !== 'string') return null
  if (!USERNAME_PATTERN.test(candidate.username)) return null
  const isCurrentVersion = candidate.version === STORE_VERSION
  const stats = normalizeStats(candidate.stats, !isCurrentVersion)
  const baseAmount = DEFAULT_BASE_AMOUNT
  const savedMatch = isCurrentVersion ? normalizeSavedMatch(candidate.savedMatch) : null
  const characterId = characterById(candidate.characterId) ? String(candidate.characterId) : ''
  const progression = isCurrentVersion
    ? backfillAchievements(normalizeProgression(candidate.progression, { characterId, clears: stats.clears }), stats)
    : normalizeProgression(null, { characterId, clears: stats.clears })
  return {
    version: STORE_VERSION,
    username: candidate.username,
    salt: candidate.salt,
    passwordHash: candidate.passwordHash,
    characterId,
    balance: isCurrentVersion ? normalizeBalance(candidate.balance) : startingBalance(),
    baseAmount,
    stats,
    savedMatch,
    progression,
    createdAt: Number.isFinite(candidate.createdAt) ? Number(candidate.createdAt) : Date.now(),
    lastLoginAt: Number.isFinite(candidate.lastLoginAt) ? Number(candidate.lastLoginAt) : Date.now(),
  }
}

function toProfile(account: StoredLocalAccount): LocalAccountProfile {
  return {
    username: account.username,
    characterId: account.characterId,
    balance: account.balance,
    baseAmount: account.baseAmount,
    stats: { ...account.stats },
    savedMatch: account.savedMatch ? cloneSavedMatch(account.savedMatch) : null,
    progression: cloneProgression(account.progression),
    createdAt: account.createdAt,
    lastLoginAt: account.lastLoginAt,
  }
}

function isRetryableCode(code: string | undefined): boolean {
  return code === 'network' || code === 'server' || code === 'bad_response'
}

function snapshotOf(profile: LocalAccountProfile): CloudSaveSnapshot {
  return {
    balance: profile.balance,
    characterId: profile.characterId,
    baseAmount: profile.baseAmount,
    stats: { ...profile.stats },
    savedMatch: profile.savedMatch ? cloneSavedMatch(profile.savedMatch) : null,
    progression: cloneProgression(profile.progression),
  }
}

export function createLocalAccountStore(
  storage: LocalStorageLike | null,
  options: LocalAccountStoreOptions = {},
): LocalAccountStore {
  const api = options.api ?? cloudAccountApi
  const autoRetry = options.autoRetry !== false
  const random = options.random ?? Math.random

  const profile = ref<LocalAccountProfile | null>(null)
  const token = ref<string | null>(null)
  const dirty = ref(false)
  const syncStatus = ref<CloudSyncStatus>('idle')
  const conflict = ref<CloudConflict | null>(null)
  const lastSavedAt = ref<number | null>(null)
  const lastError = ref('')
  const notice = ref('')
  const cloudSynced = ref(false)
  let baseRev = 0
  let changeSeq = 0
  let savingPromise: Promise<void> | null = null
  let migratePromise: Promise<void> | null = null
  let deferredPushTimer: ReturnType<typeof setTimeout> | null = null
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let legacyAccount: StoredLocalAccount | null = null

  // ── 本机存储读写 ──
  function readJson<T>(key: string): T | null {
    try {
      const raw = storage?.getItem(key)
      if (!raw) return null
      return JSON.parse(raw) as T
    } catch {
      return null
    }
  }

  function writeJson(key: string, value: unknown) {
    try {
      if (value === null || value === undefined) storage?.removeItem(key)
      else storage?.setItem(key, JSON.stringify(value))
    } catch {
      // 隐私模式 / 配额满：本次会话内仍可用，只是刷新后丢失缓存
    }
  }

  function removeKey(key: string) {
    try {
      storage?.removeItem(key)
    } catch {
      // 同上
    }
  }

  function persistState() {
    if (!token.value || !profile.value) {
      removeKey(STATE_KEY)
      removeKey(CACHE_KEY)
      return
    }
    const state: StoredCloudState = {
      username: profile.value.username,
      token: token.value,
      baseRev,
      dirty: dirty.value,
      profile: profile.value,
    }
    writeJson(STATE_KEY, state)
    writeJson(CACHE_KEY, profile.value)
  }

  function readLegacyAccounts(): Record<string, StoredLocalAccount> {
    const raw = readJson<Record<string, unknown>>(LEGACY_ACCOUNTS_KEY)
    if (!raw || typeof raw !== 'object') return {}
    const result: Record<string, StoredLocalAccount> = {}
    for (const value of Object.values(raw)) {
      const account = sanitizeStoredAccount(value)
      if (account) result[account.username] = account
    }
    return result
  }

  function readLegacySessionName(): string | null {
    try {
      const raw = storage?.getItem(LEGACY_SESSION_KEY)
      return raw && raw.trim() ? raw.trim() : null
    } catch {
      return null
    }
  }

  function readLegacyAccount(username: string): StoredLocalAccount | null {
    return readLegacyAccounts()[username] ?? null
  }

  function readLegacySessionAccount(): StoredLocalAccount | null {
    const username = readLegacySessionName()
    if (!username) return null
    return readLegacyAccount(username)
  }

  async function verifyLegacyPassword(account: StoredLocalAccount, password: string): Promise<boolean> {
    const expected = account.passwordHash.startsWith('fnv-')
      ? fnvHash(password, account.salt)
      : await hashPassword(password, account.salt)
    return expected === account.passwordHash
  }

  function fnvHash(password: string, salt: string): string {
    const data = new TextEncoder().encode(`${salt}:${password}`)
    let h1 = 0x811c9dc5
    let h2 = 0x9e3779b9
    for (const byte of data) {
      h1 = Math.imul(h1 ^ byte, 0x01000193) >>> 0
      h2 = Math.imul(h2 + byte, 0x85ebca6b) >>> 0
    }
    return `fnv-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`
  }

  function updateProfile(updater: (current: LocalAccountProfile) => LocalAccountProfile) {
    if (!profile.value) return
    profile.value = updater(profile.value)
  }

  function clearDeferredPush() {
    if (!deferredPushTimer) return
    clearTimeout(deferredPushTimer)
    deferredPushTimer = null
  }

  /** 本机档案有改动：标脏、持久化，并（非冲突状态下）自动推云端。 */
  function markDirty() {
    if (!profile.value) return
    changeSeq += 1
    dirty.value = true
    cloudSynced.value = false
    lastError.value = ''
    persistState()
    if (token.value && !conflict.value) {
      clearDeferredPush()
      void pushDraft()
    }
  }

  /** 高频对局快照：立即落本机缓存（刷新/关闭不丢），云端推送合并节流，避免每出一张牌都请求一次。 */
  function markDirtyDeferred() {
    if (!profile.value) return
    changeSeq += 1
    dirty.value = true
    cloudSynced.value = false
    lastError.value = ''
    persistState()
    if (!token.value || conflict.value || savingPromise || deferredPushTimer) return
    deferredPushTimer = setTimeout(() => {
      deferredPushTimer = null
      if (!token.value || conflict.value || !dirty.value) return
      void pushDraft()
    }, 1200)
  }

  // ── 同步状态 ──
  function scheduleRetry() {
    if (!autoRetry || retryTimer) return
    retryTimer = setTimeout(() => {
      retryTimer = null
      void sync()
    }, 5000)
  }

  function clearRetry() {
    if (retryTimer) {
      clearTimeout(retryTimer)
      retryTimer = null
    }
  }

  function expireSession() {
    token.value = null
    profile.value = null
    cloudSynced.value = false
    dirty.value = false
    conflict.value = null
    baseRev = 0
    removeKey(STATE_KEY)
    removeKey(CACHE_KEY)
    removeKey(SESSION_KEY)
    removeKey(PENDING_KEY)
    syncStatus.value = 'idle'
    notice.value = '登录状态已失效，请重新登录'
  }

  // ── 云端操作 ──
  function pushDraft(): Promise<void> {
    if (savingPromise) return savingPromise
    if (!token.value || !profile.value || !dirty.value || conflict.value) return Promise.resolve()
    savingPromise = (async () => {
      while (token.value && profile.value && dirty.value && !conflict.value) {
        const currentToken = token.value
        const seq = changeSeq
        const sending = snapshotOf(profile.value)
        syncStatus.value = 'syncing'
        lastError.value = ''
        let res: CloudAccountResult
        try {
          res = await api.save(currentToken, baseRev, sending)
        } catch {
          res = { ok: false, code: 'network', error: '连不上账号服务器，请检查网络后重试' }
        }
        if (token.value !== currentToken) return
        if (res.ok && res.profile) {
          const next = normalizeProfile(res.profile, random)
          if (!next) {
            syncStatus.value = 'error'
            lastError.value = '账号服务器返回异常，请稍后再试'
            return
          }
          baseRev = next.rev ?? baseRev + 1
          conflict.value = null
          if (changeSeq === seq) {
            // 保存期间本机没有新改动：以服务端规范后的档案为准
            profile.value = next
            dirty.value = false
            cloudSynced.value = true
            lastSavedAt.value = Date.now()
            syncStatus.value = 'idle'
            persistState()
            return
          }
          // 保存期间本机又有了新改动：保留本机更新的档案，继续下一轮保存
          persistState()
          continue
        }
        if (res.code === 'unauthorized') {
          expireSession()
          return
        }
        if (res.code === 'conflict') {
          const cloud = normalizeProfile(res.profile, random)
          if (cloud) {
            const cloudEpoch = Number.isInteger(cloud.resetEpoch) ? Number(cloud.resetEpoch) : 0
            const localEpoch = Number.isInteger(profile.value?.resetEpoch) ? Number(profile.value.resetEpoch) : 0
            if (cloudEpoch > localEpoch) {
              // 云端被整体重置过（运维重置账号 / 换新赛季清档）：本机这份重置前的旧草稿已作废，
              // 直接载入云端干净进度，不弹冲突框——否则玩家习惯性点「保留本机」会把重置覆盖回去。
              profile.value = cloud
              baseRev = cloud.rev ?? (Number(res.profile?.rev) || baseRev + 1)
              dirty.value = false
              conflict.value = null
              syncStatus.value = 'idle'
              lastError.value = ''
              lastSavedAt.value = Date.now()
              cloudSynced.value = true
              notice.value = '云端进度已重置为新赛季，本机旧进度已作废，已载入云端最新进度'
              persistState()
              return
            }
            cloudSynced.value = false
            conflict.value = { cloud, cloudRev: cloud.rev ?? (Number(res.profile?.rev) || baseRev + 1) }
            syncStatus.value = 'conflict'
            persistState()
            return
          }
          syncStatus.value = 'error'
          lastError.value = res.error ?? '云端版本冲突，请稍后再试'
          return
        }
        if (isRetryableCode(res.code) || res.code === 'rate_limited') {
          // 离线/限流：保留本机改动，5 秒后自动重试
          syncStatus.value = 'offline'
          lastError.value = res.error ?? '连不上账号服务器，请检查网络后重试'
          scheduleRetry()
          return
        }
        if (res.code === 'client_outdated') {
          // 服务端拒收旧协议保存：本机草稿保留，通知页面立刻切到新构建（版本检查/自动刷新）。
          syncStatus.value = 'error'
          lastError.value = res.error ?? '页面版本过旧，请刷新后再继续'
          if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
            window.dispatchEvent(new Event('cobfeel:client-outdated'))
          }
          return
        }
        // 其它业务拒绝（数据不合法 / 角色锁定等）：保留本机改动等玩家处理，不自动循环重试
        syncStatus.value = 'error'
        lastError.value = res.error ?? '保存失败，请稍后再试'
        return
      }
    })().finally(() => {
      savingPromise = null
      if (dirty.value && token.value && !conflict.value && syncStatus.value === 'idle') void pushDraft()
    })
    return savingPromise
  }

  async function pullProfile(): Promise<boolean> {
    const currentToken = token.value
    if (!currentToken) return false
    if (dirty.value || conflict.value) return false
    syncStatus.value = 'syncing'
    let res: CloudAccountResult
    try {
      res = await api.me(currentToken)
    } catch {
      res = { ok: false, code: 'network' }
    }
    if (token.value !== currentToken) return false
    if (res.ok && res.profile) {
      const next = normalizeProfile(res.profile, random)
      if (!next) {
        syncStatus.value = 'idle'
        return false
      }
      if (dirty.value) {
        // 拉取期间本机产生改动：不覆盖本机档案
        syncStatus.value = 'idle'
        return true
      }
      profile.value = next
      baseRev = next.rev ?? baseRev
      cloudSynced.value = true
      syncStatus.value = 'idle'
      persistState()
      return true
    }
    if (res.code === 'unauthorized') {
      expireSession()
      return false
    }
    if (isRetryableCode(res.code) || res.code === 'rate_limited') {
      syncStatus.value = 'offline'
      scheduleRetry()
      return false
    }
    syncStatus.value = 'idle'
    return false
  }

  async function bootCloud(): Promise<void> {
    if (!token.value) return
    if (dirty.value) {
      await pushDraft()
      return
    }
    await pullProfile()
  }

  async function migrateLegacy(): Promise<void> {
    const legacy = legacyAccount
    if (!legacy || token.value) return
    syncStatus.value = 'syncing'
    const res = await api.importAccount(legacy)
    if (legacyAccount !== legacy) return
    if (res.ok && res.token && res.profile) {
      const normalized = normalizeProfile(res.profile, random)
      if (normalized) {
        adoptSession(normalized.username, res.token, normalized)
        return
      }
    }
    if (res.code === 'exists' || res.code === 'invalid') {
      legacyAccount = null
      removeKey(LEGACY_SESSION_KEY)
      profile.value = null
      dirty.value = false
      conflict.value = null
      syncStatus.value = 'idle'
      notice.value = res.code === 'exists'
        ? `云端已有同名账号「${legacy.username}」，请用密码登录（或换个用户名重新注册）`
        : '本机旧账号数据无法迁移，请重新注册'
      return
    }
    // 网络问题：先保留旧本地会话继续玩，稍后自动重试迁移
    syncStatus.value = 'offline'
    scheduleRetry()
  }

  function runLegacyMigration(): Promise<void> {
    if (migratePromise) return migratePromise
    migratePromise = migrateLegacy().finally(() => { migratePromise = null })
    return migratePromise
  }

  function adoptSession(username: string, nextToken: string, nextProfile: LocalAccountProfile) {
    clearRetry()
    legacyAccount = null
    token.value = nextToken
    const normalized = normalizeProfile(nextProfile, random)
    profile.value = normalized
    baseRev = normalized?.rev ?? 0
    dirty.value = false
    conflict.value = null
    lastError.value = ''
    syncStatus.value = 'idle'
    cloudSynced.value = true
    notice.value = ''
    removeKey(LEGACY_SESSION_KEY)
    removeKey(SESSION_KEY)
    removeKey(PENDING_KEY)
    persistState()
    void username
  }

  // ── 启动：恢复本机会话/未保存草稿，再后台保存或拉取云端（或迁移旧本地账号）──
  const bootTasks: Array<() => Promise<void>> = []
  const storedState = readJson<Partial<StoredCloudState>>(STATE_KEY)
  if (storedState && typeof storedState.token === 'string' && storedState.token) {
    token.value = storedState.token
    const normalized = normalizeProfile(storedState.profile, random)
    if (normalized) profile.value = normalized
    baseRev = Number.isInteger(storedState.baseRev) ? Number(storedState.baseRev) : 0
    const legacyPending = readJson<unknown[]>(PENDING_KEY)
    dirty.value = Boolean(storedState.dirty) || (Array.isArray(legacyPending) && legacyPending.length > 0)
    removeKey(PENDING_KEY)
    bootTasks.push(bootCloud)
  } else {
    // 旧版（命令队列时代）本机缓存迁移：有未传队列则标脏，首次保存会走版本校验/冲突提示
    const oldSession = readJson<Partial<CloudSessionCache>>(SESSION_KEY)
    if (oldSession && typeof oldSession.token === 'string' && oldSession.token) {
      token.value = oldSession.token
      const cached = readJson<LocalAccountProfile>(CACHE_KEY)
      const normalized = cached && cached.username === oldSession.username ? normalizeProfile(cached, random) : null
      if (normalized) profile.value = normalized
      baseRev = 0
      const oldPending = readJson<unknown[]>(PENDING_KEY)
      dirty.value = Array.isArray(oldPending) && oldPending.length > 0
      removeKey(PENDING_KEY)
      removeKey(SESSION_KEY)
      bootTasks.push(bootCloud)
    } else {
      const legacy = readLegacySessionAccount()
      if (legacy) {
        legacyAccount = legacy
        profile.value = toProfile(legacy)
        bootTasks.push(() => runLegacyMigration())
      }
    }
  }
  const ready = Promise.resolve().then(async () => {
    for (const task of bootTasks) await task()
  }).catch(() => { /* 启动同步失败不阻塞本地使用，后续 sync 会重试 */ })

  // ── 对外的账号方法 ──
  async function register(rawUsername: string, password: string): Promise<LocalAuthResult> {
    const username = normalizeUsername(rawUsername)
    const invalid = validateUsernameAndPassword(username, password)
    if (invalid) return { ok: false, error: invalid }
    syncStatus.value = 'syncing'
    const res = await api.register(username, password)
    if (!res.ok || !res.token || !res.profile) {
      syncStatus.value = 'idle'
      return { ok: false, error: res.error ?? '注册失败，请再试一次' }
    }
    adoptSession(username, res.token, res.profile)
    return { ok: true }
  }

  async function login(rawUsername: string, password: string): Promise<LocalAuthResult> {
    const username = normalizeUsername(rawUsername)
    if (!username || !password) return { ok: false, error: '请输入用户名和密码' }
    syncStatus.value = 'syncing'
    const res = await api.login(username, password)
    if (res.ok && res.token && res.profile) {
      adoptSession(username, res.token, res.profile)
      return { ok: true }
    }
    if (res.code === 'no_account') {
      // 云端还没有这个账号：如果本机有旧版纯本地账号且密码对得上，就顺手把它迁移上云
      const legacy = readLegacyAccount(username)
      if (legacy && await verifyLegacyPassword(legacy, password)) {
        const imported = await api.importAccount(legacy)
        if (imported.ok && imported.token && imported.profile) {
          adoptSession(username, imported.token, imported.profile)
          return { ok: true }
        }
        if (imported.code === 'exists') {
          const retry = await api.login(username, password)
          if (retry.ok && retry.token && retry.profile) {
            adoptSession(username, retry.token, retry.profile)
            return { ok: true }
          }
          syncStatus.value = 'idle'
          return { ok: false, error: retry.error ?? '登录失败，请重试' }
        }
        syncStatus.value = 'idle'
        return { ok: false, error: imported.error ?? '登录失败，请重试' }
      }
      syncStatus.value = 'idle'
      return { ok: false, error: res.error ?? '没有这个账号，先注册一个吧' }
    }
    syncStatus.value = 'idle'
    return { ok: false, error: res.error ?? '登录失败，请重试' }
  }

  async function logout(): Promise<LocalAuthResult> {
    const currentToken = token.value
    const conflictBlocked = '云端进度已在其他设备更新，请先选择保留哪一份再退出登录'
    if (currentToken && profile.value) {
      if (conflict.value) return { ok: false, error: conflictBlocked }
      if (dirty.value) {
        // 离线 / 保存失败时不能清本机草稿：先尝试保存，成功才允许退出。
        const saved = await saveNow()
        if (!saved.ok) {
          if (saved.conflict) return { ok: false, error: conflictBlocked }
          // 保存期间会话被服务端判为失效：本机档案已经清空，按已退出处理。
          if (!token.value || !profile.value) return { ok: true }
          return { ok: false, error: `${saved.error ?? '保存失败'}；本机还有未保存的进度，已取消退出登录` }
        }
      }
    }
    if (currentToken) void api.logout(currentToken)
    clearRetry()
    token.value = null
    legacyAccount = null
    baseRev = 0
    dirty.value = false
    conflict.value = null
    lastSavedAt.value = null
    lastError.value = ''
    removeKey(STATE_KEY)
    removeKey(SESSION_KEY)
    removeKey(CACHE_KEY)
    removeKey(PENDING_KEY)
    removeKey(LEGACY_SESSION_KEY)
    profile.value = null
    cloudSynced.value = false
    syncStatus.value = 'idle'
    notice.value = ''
    return { ok: true }
  }

  function setCharacter(characterId: string): LocalAuthResult {
    if (!characterById(characterId)) return { ok: false, error: '没有这个角色' }
    const currentProfile = profile.value
    if (!currentProfile) return { ok: false, error: '请先登录' }
    if (!currentProfile.progression.unlockedCharacters.includes(characterId)) {
      return { ok: false, error: '这个角色还没解锁：先在赛区里击败它，或用多余的钱解锁图鉴' }
    }
    // 开局后有未打完的存档：不能中途换角色，直到本赛季结束（晋级/留级/降级/破产重开）后才解锁。
    // 破产但总资产够重新入场时仍算对局进行中（待选择是否续玩本赛季），同样不能换角色。
    const changing = Boolean(currentProfile.characterId) && currentProfile.characterId !== characterId
    const pendingReentry = currentProfile.savedMatch
      ? quoteHumanReentry(currentProfile.balance, currentProfile.savedMatch.banked?.[0] ?? 0, startingBalance()).canReenter
      : false
    if (changing && currentProfile.savedMatch && (!isBroke(currentProfile.balance) || pendingReentry)) {
      return { ok: false, error: '对局进行中，赛季结束后才能更换角色' }
    }
    updateProfile((current) => ({
      ...current,
      characterId,
      progression: syncPoolWithCharacter(current.progression, characterId, random),
    }))
    markDirty()
    return { ok: true }
  }

  function collectNewAchievements(progression: RegionProgression, stats: LocalAccountStats, extraIds: readonly string[] = []): { progression: RegionProgression; newAchievements: string[] } {
    const candidates = [...deriveAchievementIds(stats, progression), ...extraIds]
    const additions: Record<string, number> = {}
    const newAchievements: string[] = []
    const now = Date.now()
    for (const id of candidates) {
      if (!achievementById(id) || progression.achievements[id] || id in additions) continue
      additions[id] = now
      newAchievements.push(id)
    }
    if (!newAchievements.length) return { progression, newAchievements }
    return {
      progression: { ...progression, achievements: mergeAchievementRecords(progression.achievements, additions) },
      newAchievements,
    }
  }

  function applyRoundOutcome(outcome: LocalRoundOutcome): RoundOutcomeEffects {
    const currentProfile = profile.value
    if (!currentProfile) return { unlocked: [], newAchievements: [] }
    const { result } = outcome
    const delta = result.scoreChanges?.find((change) => change.playerIndex === 0)?.delta ?? 0
    const humanWon = !result.draw && result.winnerIndex === 0
    const clears = Math.max(0, Math.floor(Number(outcome.clears) || 0))
    const balance = Number.isFinite(outcome.balance) ? Math.round(outcome.balance) : currentProfile.balance
    const humanDelta = Math.round(Number.isFinite(delta) ? delta : 0)
    const nextStats: LocalAccountStats = {
      rounds: currentProfile.stats.rounds + 1,
      wins: currentProfile.stats.wins + (humanWon ? 1 : 0),
      netScore: clears > 0 ? 0 : currentProfile.stats.netScore + humanDelta,
      bankruptcies: currentProfile.stats.bankruptcies + (outcome.bankrupt ? 1 : 0),
      clears: currentProfile.stats.clears + clears,
    }
    const unlockedResult = unlockCharacters(currentProfile.progression, outcome.defeatedRivalNames ?? [])
    const withAchievements = collectNewAchievements(
      unlockedResult.progression,
      nextStats,
      deriveRoundAchievementIds(result),
    )
    updateProfile((current) => ({
      ...current,
      balance,
      stats: nextStats,
      progression: withAchievements.progression,
    }))
    markDirty()
    return { unlocked: unlockedResult.unlocked, newAchievements: withAchievements.newAchievements }
  }

  function finishRegionSeason(input: {
    standings: Array<StandingLike & Partial<Omit<SeasonFinalInputStanding, 'name' | 'rank'>>>
    eliminated?: readonly SeasonFinalInputEliminated[]
    humanRank: number
  }): SeasonFinishResult {
    const currentProfile = profile.value
    if (!currentProfile) return { ok: false, error: '请先登录' }
    const humanRank = Math.floor(Number(input.humanRank))
    if (!Number.isFinite(humanRank) || humanRank < 1 || humanRank > 4) return { ok: false, error: '决赛名次不合法' }
    const season = finishSeason({
      progression: currentProfile.progression,
      humanCharacterId: currentProfile.characterId,
      standings: input.standings,
      humanRank,
      random,
    })
    const lastSeason = buildSeasonFinalSnapshot({
      progression: currentProfile.progression,
      outcome: {
        fromRegion: season.fromRegion,
        region: season.region,
        transition: season.transition,
        champion: season.champion,
        rank: season.rank,
      },
      standings: input.standings,
      eliminated: input.eliminated ?? [],
    })
    const unlockedResult = unlockCharacters(season.progression, season.defeatedNames)
    const withAchievements = collectNewAchievements(unlockedResult.progression, currentProfile.stats)
    // 本季结余（余额 + 存入超出起始资金 1000 元的部分）不再清零，转入角色解锁金专用于图鉴解锁。
    const carried = carryToUnlockFunds(
      withAchievements.progression,
      currentProfile.balance,
      currentProfile.savedMatch?.banked?.[0] ?? 0,
    )
    // 每赛区只保留最近一次完赛的最终排名：重复赛程结算时覆盖该赛区旧记录。
    const regionFinals = { ...(carried.progression.regionFinals ?? {}), [lastSeason.region]: lastSeason }
    const progression = { ...carried.progression, lastSeason, regionFinals }
    const nextClears = currentProfile.stats.clears + (season.champion ? 1 : 0)
    // 新赛季重新出发：按起始资金（1000 元）发放、清空本轮存档（结余已转角色解锁金；角色解锁/图鉴/成就与上季最终排名保留）
    updateProfile((current) => ({
      ...current,
      balance: startingBalance(),
      savedMatch: null,
      stats: { ...current.stats, clears: nextClears, netScore: 0 },
      progression,
    }))
    markDirty()
    return {
      ok: true,
      outcome: { ...season, progression },
      unlocked: unlockedResult.unlocked,
      newAchievements: withAchievements.newAchievements,
      lastSeason,
      regionFinals,
      carriedToUnlockFunds: carried.carried,
      unlockFunds: carried.unlockFunds,
    }
  }

  function handleBankruptcy(): BankruptcyResult {
    const currentProfile = profile.value
    if (!currentProfile) return { ok: false, error: '请先登录' }
    const result = resolveRelegation({
      progression: currentProfile.progression,
      humanCharacterId: currentProfile.characterId,
      random,
    })
    const withAchievements = collectNewAchievements(result.progression, currentProfile.stats)
    // 破产/降级结算同样先把本季结余（余额 + 存入超出起始资金的部分）转入角色解锁金，再按起始资金重发。
    const carried = carryToUnlockFunds(
      withAchievements.progression,
      currentProfile.balance,
      currentProfile.savedMatch?.banked?.[0] ?? 0,
    )
    updateProfile((current) => ({
      ...current,
      balance: startingBalance(),
      savedMatch: null,
      stats: { ...current.stats, netScore: 0 },
      progression: carried.progression,
    }))
    markDirty()
    return {
      ok: true,
      region: result.region,
      demoted: result.demoted,
      notice: result.notice,
      newAchievements: withAchievements.newAchievements,
      carriedToUnlockFunds: carried.carried,
      unlockFunds: carried.unlockFunds,
    }
  }

  function reenterAfterBankruptcy(): ReenterAfterBankruptcyResult {
    const current = profile.value
    if (!current) return { ok: false, error: '请先登录' }
    if (!isBroke(current.balance)) return { ok: false, error: '余额还够，不用重新入场' }
    const saved = current.savedMatch
    if (!saved) return { ok: false, error: '没有待重新入场的对局' }
    const cap = startingBalance()
    const outcome = resolveHumanReentry({
      humanBalance: current.balance,
      humanBanked: saved.banked?.[0] ?? 0,
      seats: [1, 2, 3].map((index) => ({
        name: saved.rivalNames[index - 1] ?? '',
        balance: Math.round(Number(saved.scores[index]) || 0),
        banked: Math.max(0, Math.round(Number(saved.banked?.[index]) || 0)),
        rounds: Math.max(0, Math.floor(Number(saved.roundsPlayed?.[index]) || 0)),
      })),
      aiBalance: cap,
    })
    if (!outcome.reentered) {
      return { ok: false, error: `总资产不足 ${cap} 元，无法重新入场` }
    }
    const seats = outcome.seats.map((seat) => ({
      name: seat.name,
      balance: Math.round(Number(seat.balance) || 0),
      banked: Math.max(0, Math.round(Number(seat.banked) || 0)),
      rounds: Math.max(0, Math.floor(Number(seat.rounds) || 0)),
    }))
    updateProfile((latest) => ({
      ...latest,
      balance: outcome.humanBalance,
      savedMatch: latest.savedMatch
        ? {
          ...latest.savedMatch,
          scores: [outcome.humanBalance, ...seats.map((seat) => seat.balance)],
          banked: [outcome.humanBanked, ...seats.map((seat) => seat.banked)],
          updatedAt: Date.now(),
        }
        : null,
    }))
    markDirty()
    return {
      ok: true,
      total: outcome.total,
      balance: outcome.humanBalance,
      banked: outcome.humanBanked,
      seats,
    }
  }

  function switchRegion(region: RegionId): StoreSwitchRegionResult {
    const currentProfile = profile.value
    if (!currentProfile) return { ok: false, error: '请先登录' }
    if (isBroke(currentProfile.balance)) {
      return { ok: false, error: '余额不足 1 元：先点「重新开始」结算破产，再切换赛区' }
    }
    const result = switchProgressionRegion({
      progression: currentProfile.progression,
      humanCharacterId: currentProfile.characterId,
      region,
      random,
    })
    if (!result.ok || !result.progression) return { ok: false, error: result.error }
    const withAchievements = collectNewAchievements(result.progression, currentProfile.stats)
    const carried = carryToUnlockFunds(
      withAchievements.progression,
      currentProfile.balance,
      currentProfile.savedMatch?.banked?.[0] ?? 0,
    )
    updateProfile((current) => ({
      ...current,
      balance: startingBalance(),
      savedMatch: null,
      stats: { ...current.stats, netScore: 0 },
      progression: carried.progression,
    }))
    markDirty()
    return {
      ok: true,
      region,
      notice: result.notice,
      newAchievements: withAchievements.newAchievements,
      carriedToUnlockFunds: carried.carried,
      unlockFunds: carried.unlockFunds,
    }
  }

  function buyCharacter(characterId: string): StoreBuyCharacterResult {
    const currentProfile = profile.value
    if (!currentProfile) return { ok: false, error: '请先登录' }
    // 只花角色解锁金，不触碰当前赛季的余额 / 存入与存档。
    const result = buyCharacterWithUnlockFunds({
      progression: currentProfile.progression,
      characterId,
    })
    if (!result.ok || !result.progression) return result
    const unlockedCharacter = characterById(characterId)
    const withAchievements = collectNewAchievements(result.progression, currentProfile.stats)
    const progression = withAchievements.progression
    updateProfile((current) => ({
      ...current,
      progression,
    }))
    markDirty()
    return { ...result, progression, unlocked: unlockedCharacter, newAchievements: withAchievements.newAchievements }
  }

  function setLeaderboardOptOut(optOut: boolean): LocalAuthResult {
    if (!profile.value) return { ok: false, error: '请先登录' }
    updateProfile((current) => ({
      ...current,
      progression: { ...current.progression, leaderboardOptOut: optOut === true },
    }))
    markDirty()
    return { ok: true }
  }

  function saveMatchProgress(snapshot: Omit<SavedLocalMatch, 'updatedAt'>, options: { deferPush?: boolean } = {}) {
    const currentProfile = profile.value
    if (!currentProfile) return
    const rawBanked = Array.isArray(snapshot.banked) ? snapshot.banked : []
    const banked = [0, 1, 2, 3].map((index) => {
      const value = Number(rawBanked[index])
      return Number.isFinite(value) ? Math.min(1e9, Math.max(0, Math.round(value))) : 0
    })
    const rawRoundsPlayed = Array.isArray(snapshot.roundsPlayed) ? snapshot.roundsPlayed : null
    const fallbackRounds = Math.max(0, Math.floor(Number(snapshot.round) || 1) - 1)
    const roundsPlayed = [0, 1, 2, 3].map((index) => {
      if (!rawRoundsPlayed) return fallbackRounds
      return clampRounds(rawRoundsPlayed[index]) ?? fallbackRounds
    })
    const eliminated = normalizeEliminatedRivals(snapshot.eliminated)
    const { handSeed: rawHandSeed, handSnapshot: rawHandSnapshot, ...rest } = snapshot
    const handSeed = normalizeHandSeed(rawHandSeed)
    const handSnapshot = normalizeHandSnapshot(rawHandSnapshot)
    const saved: SavedLocalMatch = {
      ...rest,
      rulesVersion: TABLE_RULES_VERSION,
      baseAmount: DEFAULT_BASE_AMOUNT,
      scores: snapshot.scores.map((score) => Math.round(Number(score) || 0)),
      banked,
      roundsPlayed,
      rivalNames: snapshot.rivalNames.slice(0, 3).map((name) => String(name)),
      usedRivalNames: [...new Set(snapshot.usedRivalNames.map((name) => String(name)))],
      eliminated,
      ...(handSeed ? { handSeed } : {}),
      ...(handSnapshot ? { handSnapshot } : {}),
      updatedAt: Date.now(),
    }
    updateProfile((current) => ({ ...current, savedMatch: saved }))
    if (options.deferPush) markDirtyDeferred()
    else markDirty()
  }

  function clearSavedMatch() {
    if (!profile.value?.savedMatch) return
    updateProfile((current) => ({ ...current, savedMatch: null }))
    markDirty()
  }

  function resetRoundProgress(): ResetRoundProgressResult {
    const currentProfile = profile.value
    if (!currentProfile) return { ok: false, error: '请先登录' }
    // 重置本轮同样把本季结余转进角色解锁金，避免超出起始资金的部分白白清零。
    const carried = carryToUnlockFunds(
      currentProfile.progression,
      currentProfile.balance,
      currentProfile.savedMatch?.banked?.[0] ?? 0,
    )
    updateProfile((current) => ({
      ...current,
      balance: startingBalance(),
      savedMatch: null,
      stats: { ...current.stats, netScore: 0 },
      progression: carried.progression,
    }))
    markDirty()
    return { ok: true, carriedToUnlockFunds: carried.carried, unlockFunds: carried.unlockFunds }
  }

  function restartAfterBankruptcy(): LocalAuthResult {
    const currentProfile = profile.value
    if (!currentProfile) return { ok: false, error: '请先登录' }
    if (!isBroke(currentProfile.balance)) return { ok: false, error: '余额还够，不用重新开始' }
    // 恢复到起始资金（1000 元，与对手同额）。
    updateProfile((current) => ({
      ...current,
      balance: startingBalance(),
      stats: { ...current.stats, netScore: 0 },
      // 破产不清空本轮闯关进度与战绩：savedMatch 里的对手名单/余额/战绩/已击败名单保留，
      // 对手余额已在破产结算时按起始资金截断；玩家带本轮起始资金继续打同一轮（下一局开局会覆盖成新的对局快照）。
    }))
    markDirty()
    return { ok: true }
  }

  async function saveNow(): Promise<LocalSaveResult> {
    if (!token.value || !profile.value) return { ok: false, error: '请先登录' }
    if (conflict.value) return { ok: false, conflict: true, error: '云端进度已在其他设备更新，请先选择保留哪一份' }
    if (!dirty.value) {
      // 没有本机改动：顺便向云端确认一次，顺便拿到别的设备刚存的进度
      await pullProfile()
      if (dirty.value) await pushDraft()
    } else {
      await pushDraft()
    }
    if (conflict.value) return { ok: false, conflict: true, error: '云端进度已在其他设备更新，请先选择保留哪一份' }
    // 拉取/保存期间会话失效会清空 token/profile：不能当成保存成功。
    if (!token.value || !profile.value) return { ok: false, error: notice.value || '登录状态已失效，请重新登录' }
    if (dirty.value) return { ok: false, error: lastError.value || '保存失败，请稍后再试' }
    // 没有本机改动但联网确认失败（离线/服务器异常）：同样不能报「已保存到云端」。
    if (syncStatus.value === 'offline' || syncStatus.value === 'error') {
      return { ok: false, error: lastError.value || '连不上账号服务器，请检查网络后重试' }
    }
    return { ok: true }
  }

  function resolveConflict(choice: 'local' | 'cloud') {
    const current = conflict.value
    if (!current) return
    if (choice === 'cloud') {
      const cloud = normalizeProfile(current.cloud, random)
      if (cloud) {
        profile.value = cloud
        baseRev = current.cloudRev
        dirty.value = false
        conflict.value = null
        syncStatus.value = 'idle'
        lastError.value = ''
        lastSavedAt.value = Date.now()
        cloudSynced.value = true
        notice.value = '已载入云端进度'
        persistState()
      }
      return
    }
    // 用本机覆盖云端：把基准版本推进到云端当前 rev，再推一次本机档案
    baseRev = current.cloudRev
    conflict.value = null
    syncStatus.value = 'idle'
    lastError.value = ''
    cloudSynced.value = false
    dirty.value = true
    changeSeq += 1
    persistState()
    void pushDraft()
  }

  async function sync(): Promise<void> {
    if (legacyAccount && !token.value) {
      await runLegacyMigration()
      return
    }
    if (!token.value) return
    if (conflict.value) return
    if (dirty.value) {
      await pushDraft()
      return
    }
    await pullProfile()
  }

  function consumeNotice(): string {
    const value = notice.value
    notice.value = ''
    return value
  }

  return {
    current: computed(() => profile.value),
    syncStatus: computed(() => syncStatus.value),
    dirty: computed(() => dirty.value),
    conflict: computed(() => conflict.value),
    lastSavedAt: computed(() => lastSavedAt.value),
    lastError: computed(() => lastError.value),
    pendingSyncCount: computed(() => (dirty.value ? 1 : 0)),
    notice: computed(() => notice.value),
    cloudSynced: computed(() => cloudSynced.value),
    ready,
    consumeNotice,
    register,
    login,
    logout,
    setCharacter,
    applyRoundOutcome,
    finishRegionSeason,
    handleBankruptcy,
    reenterAfterBankruptcy,
    buyCharacter,
    switchRegion,
    setLeaderboardOptOut,
    saveMatchProgress,
    clearSavedMatch,
    resetRoundProgress,
    restartAfterBankruptcy,
    saveNow,
    resolveConflict,
    sync,
  }
}

/** 应用内单例：默认读写 localStorage，接口走站点同源 /api/account。 */
export const localAccountStore = createLocalAccountStore(resolveLocalStorage())
