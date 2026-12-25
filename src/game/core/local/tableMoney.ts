// 单机金额模式：全场固定底注 1 元（1 底分 = 1 元），不再提供自定义底注或底注设置。
// 每局输赢换算成整数元且四家零和；本家余额/破产、AI 三家各自的余额与破产轮换；
// 有人下场时在场者余额向起始资金对齐（超出自动存入、不足用存入回补），
// 最后三位对手中有人被打光（无新对手可换）即进入终局，所有座位按「桌上余额 + 存入」总资产决出冠军（被打光者也计入排名）。
import { RIVAL_SEED_NAMES } from './localGameConfig'

/** 全场固定底注（元 / 底分）：1 元场。 */
export const DEFAULT_BASE_AMOUNT = 1
/** 起始资金（元）：本家与对手同额，每人上场带 1500 元。 */
export const STARTING_BALANCE = 1500
/** 胡牌封顶 = 底注 × 该系数（1 元底注 → 每个输家胡牌最多出 300 元）；只封每家胡牌应付，精分照常另算。 */
export const HU_WIN_CAP_MULTIPLIER = 300
/** 余额低于该值不能开下一局（视为破产）。 */
export const BROKE_THRESHOLD = 1
export const AI_SEAT_COUNT = 3

/** 每轮上场时带的钱（元）：固定 1 元场，本家与对手同额 1500 元。 */
export function startingBalance(): number {
  return STARTING_BALANCE
}

/** 单局胡牌封顶（元）：每个输家胡牌这一项最多出 300 元（1 元底注），只封胡牌，精分与杠分不受影响。 */
export function winCapAmount(): number {
  return HU_WIN_CAP_MULTIPLIER
}

/** 余额少于 1 元（含 0 与负数）即破产，不能开下一局。 */
export function isBroke(balance: number): boolean {
  return !Number.isFinite(balance) || balance < BROKE_THRESHOLD
}

export function normalizeBalance(value: unknown): number {
  const numeric = Number(value)
  return Number.isFinite(numeric) ? Math.round(numeric) : startingBalance()
}

/** 四舍五入到整数元（负数按绝对值四舍五入，如 -2.5 → -3）。 */
export function roundToYuan(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.sign(value) * Math.round(Math.abs(value) + 1e-9)
}

/**
 * 把一笔记账的原始分变动换算成整数元：分数 × 底注 ÷ 每底分对应分数，四舍五入到元。
 * 采用最大余数法保证四家合计仍为 0（或等于原始合计四舍五入后的值），不会凭空多钱少钱。
 * pointsPerUnit：推精「1 个底分」对应 100 原始分。
 */
export function convertDeltasToYuan(
  rawDeltas: readonly number[],
  baseAmount: number,
  pointsPerUnit: number,
): number[] {
  if (!rawDeltas.length) return []
  const unit = baseAmount / (Number.isFinite(pointsPerUnit) && pointsPerUnit > 0 ? pointsPerUnit : 1)
  const exact = rawDeltas.map((delta) => (Number.isFinite(delta) ? delta : 0) * unit)
  const target = roundToYuan(exact.reduce((sum, value) => sum + value, 0))
  const floors = exact.map((value) => Math.floor(value + 1e-9))
  const fractions = exact.map((value, index) => value - floors[index])
  const result = [...floors]
  let deficit = target - floors.reduce((sum, value) => sum + value, 0)
  const order = exact.map((_, index) => index).sort((a, b) => (
    fractions[b] - fractions[a]
    || exact[b] - exact[a]
    || a - b
  ))
  if (deficit > 0) {
    // 余数最大的几家各进 1
    for (let step = 0; step < order.length && deficit > 0; step += 1) {
      result[order[step]] += 1
      deficit -= 1
    }
  } else if (deficit < 0) {
    // 反向：余数最小的几家各退 1
    for (let step = order.length - 1; step >= 0 && deficit < 0; step -= 1) {
      result[order[step]] -= 1
      deficit += 1
    }
  }
  return result
}

/**
 * 有人下场时的余额截断（存入入账）：余额超过上限的部分只留上限，超出部分自动存入。
 * 上限即本轮起始资金（与新人带进场的钱一致），避免在场玩家滚雪球压制新上场的对手。
 */
export function bankExcessBalance(balance: unknown, cap: unknown): { balance: number; banked: number } {
  const value = Number(balance)
  const rounded = Math.round(Number.isFinite(value) ? value : 0)
  const limitRaw = Number(cap)
  const limit = Math.max(0, Math.round(Number.isFinite(limitRaw) ? limitRaw : startingBalance()))
  if (rounded <= limit) return { balance: rounded, banked: 0 }
  return { balance: limit, banked: rounded - limit }
}

/**
 * 换人时的桌上余额与存入对齐（单座位总资产不变）：
 * - 高于上限：超出部分自动存入，桌上保留上限；
 * - 低于上限且有存入：从存入回补差额（补到上限为止；存入不够则补多少算多少）；
 * - 没有存入：保持原余额不变（残血不补）。
 */
export function alignTableBalance(balanceRaw: unknown, bankedRaw: unknown, capRaw: unknown): { balance: number; banked: number } {
  const balanceValue = Number(balanceRaw)
  let balance = Math.round(Number.isFinite(balanceValue) ? balanceValue : 0)
  const bankedValue = Number(bankedRaw)
  let banked = Math.round(Number.isFinite(bankedValue) ? Math.max(0, bankedValue) : 0)
  const capValue = Number(capRaw)
  const cap = Math.max(0, Math.round(Number.isFinite(capValue) ? capValue : startingBalance()))
  if (balance > cap) {
    banked += balance - cap
    balance = cap
  } else if (balance < cap && banked > 0) {
    const topUp = Math.min(cap - balance, banked)
    balance += topUp
    banked -= topUp
  }
  return { balance, banked }
}

export interface AiSeatWallet {
  name: string
  balance: number
  /** 累计存入：每次有人下场时，余额超过起始资金的超出部分（默认 0）。 */
  banked?: number
}

/** 被打破产换下的对手：记录出局当局结算后的「余额（可为负）+ 存入」总资产，供赛区排名展示。 */
export interface EliminatedRival {
  name: string
  /** 出局当局结算后的总资产 = balance + banked（可为负，如 -60） */
  total: number
  /** 出局当局结算后的桌上余额（可为负）；旧版记录可能没有 */
  balance?: number
  /** 出局时的存入（≥0）；与 balance 一起构成可核验的明细 */
  banked?: number
}

/** 终局排名项：总资产 = 桌上余额 + 存入（被打光者保留结算后的负余额，仍按总资产排名）。 */
export interface MoneyStanding {
  name: string
  isHuman: boolean
  balance: number
  banked: number
  total: number
  rank: number
}

export interface AiBankruptcyOutcome {
  /** 结算后的三家 AI（换人 / 截断余额后） */
  seats: AiSeatWallet[]
  /** 结算后的本家余额（换人截断后） */
  humanBalance: number
  /** 结算后的本家存入（换人截断后） */
  humanBanked: number
  /** 本轮循环里已经上过场的 AI 名字（含当前在座的） */
  usedRivalNames: string[]
  /** 是否有 AI 被换下（触发在场余额截断存入） */
  replaced: boolean
  /** 已没有新对手可换：进入终局，所有座位按总资产决出冠军 */
  endgame: boolean
  /** 终局排名（含本家与三位对手，含被打光者，首位为冠军）；未进终局时为空 */
  standings: MoneyStanding[]
  /** 本局被换下的对手及其定格总资产（按换下顺序）；未换人时为空 */
  eliminated: EliminatedRival[]
  /** 终局冠军是否本家 */
  humanChampion: boolean
  /** 本家终局夺冠时的通关次数（未夺冠为 0） */
  clears: number
  /** 终局后新一轮的三位对手名单（未进终局时为空） */
  nextCycleRivals: string[]
}

function isValidRivalName(name: unknown, humanName: string, rivalPool: readonly string[] = RIVAL_SEED_NAMES): name is string {
  return typeof name === 'string'
    && name !== humanName
    && rivalPool.includes(name)
}

function normalizeWallet(seat: AiSeatWallet): { name: string; balance: number; banked: number } {
  const balance = Number(seat.balance)
  const banked = Number(seat.banked)
  return {
    name: seat.name,
    balance: Math.round(Number.isFinite(balance) ? balance : 0),
    banked: Number.isFinite(banked) ? Math.max(0, Math.round(banked)) : 0,
  }
}

/**
 * 一局结算后处理 AI 破产与终局：
 * - 余额 <1 元的对手换一位没上过场的新对手（带起始资金 aiBalance 元）顶上；
 *   只要有人下场换人，在场所有人（含本家）余额向 aiBalance 对齐：超出部分自动存入，低于部分先用自己的存入回补（补到上限，存入不足补多少算多少）。
 * - 候选池里凑不出新对手（最后三位对手中有人被打光）：进入终局，所有座位按「结算后余额 + 存入」总资产排名（被打光者余额可为负，仍按真实金额参与排名），
 *   最高者为本家与对手之间的冠军（同额时本家优先）；本家夺冠才 +1 通关。
 * - 终局后无论是否夺冠，新一轮都从最温和的三位对手开始。
 */
export function resolveAiBankruptcies(params: {
  seats: readonly AiSeatWallet[]
  usedRivalNames: readonly string[]
  humanName: string
  /** 本家本局结算后的余额（元）；不传按起始资金算，仅用于截断与终局排名。 */
  humanBalance?: number
  /** 本家累计存入（元）；默认 0。 */
  humanBanked?: number
  threshold?: number
  /** 上场 / 截断上限 / 起始资金（元）；默认 1500 元。 */
  aiBalance?: number
  /** 本赛季对手池（按出场顺序）；缺省即吉安 12 位。 */
  rivalPool?: readonly string[]
}): AiBankruptcyOutcome {
  const rivalPool = params.rivalPool ?? RIVAL_SEED_NAMES
  const threshold = params.threshold ?? BROKE_THRESHOLD
  const cap = Number.isFinite(params.aiBalance) ? Math.round(Number(params.aiBalance)) : startingBalance()
  const humanName = params.humanName
  const seats = params.seats.map(normalizeWallet)
  const used = new Set(params.usedRivalNames.filter((name) => isValidRivalName(name, humanName, rivalPool)))
  seats.forEach((seat) => { if (isValidRivalName(seat.name, humanName, rivalPool)) used.add(seat.name) })
  const humanBalanceRaw = Number(params.humanBalance)
  let humanBalance = Number.isFinite(humanBalanceRaw) ? Math.round(humanBalanceRaw) : cap
  const humanBankedRaw = Number(params.humanBanked)
  let humanBanked = Number.isFinite(humanBankedRaw) ? Math.max(0, Math.round(humanBankedRaw)) : 0

  let replaced = false
  let endgame = false
  const eliminated: EliminatedRival[] = []
  for (const seat of seats) {
    if (!(seat.balance < threshold)) continue
    const seatedNames = new Set(seats.map((item) => item.name))
    const candidate = rivalPool.find((name) => (
      name !== humanName && !used.has(name) && !seatedNames.has(name)
    ))
    if (candidate) {
      // 按出局当局结算后的真实余额记账（负数保留，如 -60），并同时留下 balance/banked 明细，
      // 避免旧口径把负数截成 0 后又无法核验。
      const banked = Math.max(0, seat.banked)
      eliminated.push({ name: seat.name, total: seat.balance + banked, balance: seat.balance, banked })
      seat.name = candidate
      seat.balance = cap
      seat.banked = 0
      used.add(candidate)
      replaced = true
    } else {
      // 没有新对手可换：最后三位对手中有人被打光，进入终局（存活者按总资产决冠军）。
      endgame = true
    }
  }

  if (endgame) {
    const humanAlive = humanBalance >= threshold
    const trim = (balance: number, banked: number) => {
      const result = bankExcessBalance(balance, cap)
      return { balance: result.balance, banked: banked + result.banked }
    }
    if (humanAlive) {
      const trimmed = trim(humanBalance, humanBanked)
      humanBalance = trimmed.balance
      humanBanked = trimmed.banked
    }
    // 存活者先把超过上限的部分截断存入；被打光的座位保留结算后的负余额，
    // 仍凭「结算后余额 + 存入」列入最终排名（即使最后一轮被淘汰也按真实总额排位）。
    seats.forEach((seat) => {
      if (seat.balance < threshold) return
      const trimmed = trim(seat.balance, seat.banked)
      seat.balance = trimmed.balance
      seat.banked = trimmed.banked
    })
    const entries = [
      {
        name: humanName,
        isHuman: true,
        balance: humanBalance,
        banked: humanBanked,
        order: 0,
      },
      ...seats.map((seat, index) => ({
        name: seat.name,
        isHuman: false,
        balance: seat.balance,
        banked: seat.banked,
        order: index + 1,
      })),
    ].map((entry) => ({ ...entry, total: entry.balance + entry.banked }))
    entries.sort((a, b) => (
      b.total - a.total
      || Number(b.isHuman) - Number(a.isHuman)
      || a.order - b.order
    ))
    const standings: MoneyStanding[] = entries.map((entry, index) => ({
      name: entry.name,
      isHuman: entry.isHuman,
      balance: entry.balance,
      banked: entry.banked,
      total: entry.total,
      rank: index + 1,
    }))
    const humanChampion = standings[0]?.isHuman === true
    return {
      seats,
      humanBalance,
      humanBanked,
      usedRivalNames: [...used],
      replaced,
      endgame: true,
      standings,
      eliminated,
      humanChampion,
      clears: humanChampion ? 1 : 0,
      nextCycleRivals: normalizeRivalRoster(undefined, [], humanName, rivalPool).rivalNames,
    }
  }

  if (replaced) {
    // 有人下场换人：在场所有人（含本家）余额向起始资金对齐——超出部分自动存入，低于部分用各自存入回补。
    const alignedHuman = alignTableBalance(humanBalance, humanBanked, cap)
    humanBalance = alignedHuman.balance
    humanBanked = alignedHuman.banked
    seats.forEach((seat) => {
      const aligned = alignTableBalance(seat.balance, seat.banked, cap)
      seat.balance = aligned.balance
      seat.banked = aligned.banked
    })
  }

  return {
    seats,
    humanBalance,
    humanBanked,
    usedRivalNames: [...used],
    replaced,
    endgame: false,
    standings: [],
    eliminated,
    humanChampion: false,
    clears: 0,
    nextCycleRivals: [],
  }
}

export interface RivalRoster {
  rivalNames: string[]
  usedRivalNames: string[]
}

export interface RivalProgress {
  /** 可上场对手总数（12 个吉安特产角色里去掉与「本家角色名」同名的那一个） */
  total: number
  /** 当前在座、还没下场的对手数（有存档时为 3；未开局为 0） */
  active: number
  /** 本轮已经上场过的对手数（含当前在座） */
  fielded: number
  /** 已经被打破产换下场的对手数 */
  defeated: number
  /** 还需淘汰多少位对手才会只剩最后 3 人（本家 + 2 位对手）进入终局 */
  remaining: number
}

/** 本家角色名对应的对手池大小：本家是特产角色时，AI 不会抽到同名角色，可上场对手少 1 个。 */
export function totalRivalPoolSize(humanName: string, rivalPool: readonly string[] = RIVAL_SEED_NAMES): number {
  return rivalPool.filter((name) => name !== humanName).length
}

/**
 * 闯关进度：本轮「已上场但已不在座」的 AI 就是被打破产换下场的对手。
 * 最后 3 人（本家 + 2 位对手）进入终局按总资产决冠军，所以剩余还需淘汰的对手数 = 总数 - 2 - 已击败。
 */
export function resolveRivalProgress(params: {
  humanName: string
  /** 当前在座的三家 AI 名（没有存档 / 未开局时为空） */
  rivalNames?: readonly unknown[]
  /** 本轮已上场过的 AI 名（含在座） */
  usedRivalNames?: readonly unknown[]
  /** 本赛季对手池（按出场顺序）；缺省即吉安 12 位 */
  rivalPool?: readonly string[]
}): RivalProgress {
  const rivalPool = params.rivalPool ?? RIVAL_SEED_NAMES
  const seats: string[] = []
  for (const name of params.rivalNames ?? []) {
    if (seats.length >= AI_SEAT_COUNT) break
    if (isValidRivalName(name, params.humanName, rivalPool) && !seats.includes(name)) seats.push(name)
  }
  const fielded = new Set<string>(seats)
  for (const name of params.usedRivalNames ?? []) {
    if (isValidRivalName(name, params.humanName, rivalPool)) fielded.add(name)
  }
  const total = totalRivalPoolSize(params.humanName, rivalPool)
  const fieldedCount = Math.min(total, fielded.size)
  const defeated = Math.min(total, Math.max(0, fieldedCount - seats.length))
  return {
    total,
    active: seats.length,
    fielded: fieldedCount,
    defeated,
    remaining: Math.max(0, total - 2 - defeated),
  }
}

/**
 * 规整续玩存档 / 开局的三家 AI 名单：必须 3 个互不重复、且不等于本家角色名的吉安特产名。
 * 缺的或冲突的（例如本家换了角色后跟旧 AI 同名）用还没上过场的候选名补上。
 */
export function normalizeRivalRoster(
  rivalNames: readonly unknown[] | undefined,
  usedRivalNames: readonly unknown[] | undefined,
  humanName: string,
  rivalPool: readonly string[] = RIVAL_SEED_NAMES,
): RivalRoster {
  const used = new Set<string>()
  for (const name of usedRivalNames ?? []) {
    if (isValidRivalName(name, humanName, rivalPool)) used.add(name)
  }
  const seats: string[] = []
  for (const name of rivalNames ?? []) {
    if (seats.length >= AI_SEAT_COUNT) break
    if (isValidRivalName(name, humanName, rivalPool) && !seats.includes(name)) seats.push(name)
  }
  for (const name of rivalPool) {
    if (seats.length >= AI_SEAT_COUNT) break
    if (isValidRivalName(name, humanName, rivalPool) && !seats.includes(name)) seats.push(name)
  }
  seats.forEach((name) => used.add(name))
  return { rivalNames: seats, usedRivalNames: [...used] }
}
