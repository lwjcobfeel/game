// 单机金额模式：全场固定底注 1 元（1 底分 = 1 元），不再提供自定义底注或底注设置。
// 每局输赢换算成整数元且四家零和；本家余额/破产、AI 三家各自的余额与破产轮换；
// 有人下场时在场者余额向起始资金对齐（超出自动存入、不足用存入回补），
// 最后三位对手中有人被打光（无新对手可换）即进入终局，所有座位按「场均净收益 =（总资产 − 起始资金）÷ 出场局数」排名
// （被打光者也计入排名）：后来上场的高档位对手不会因为出场短、积蓄少而被早场对手靠工龄压住。
import { RIVAL_SEED_NAMES } from './localGameConfig'

/** 全场固定底注（元 / 底分）：1 元场。 */
export const DEFAULT_BASE_AMOUNT = 1
/** 起始资金（元）：本家与对手同额，每人上场带 1000 元。 */
export const STARTING_BALANCE = 1000
/** 胡牌封顶 = 底注 × 该系数（1 元底注 → 每个输家胡牌最多出 300 元）；只封每家胡牌应付，精分照常另算。 */
export const HU_WIN_CAP_MULTIPLIER = 300
/** 余额低于该值不能开下一局（视为破产）。 */
export const BROKE_THRESHOLD = 1
export const AI_SEAT_COUNT = 3

/** 每轮上场时带的钱（元）：固定 1 元场，本家与对手同额 1000 元。 */
export function startingBalance(): number {
  return STARTING_BALANCE
}

/** 单局胡牌封顶（元）：每个输家胡牌这一项最多出 300 元（1 元底注），只封胡牌，精分与杠分不受影响。 */
export function winCapAmount(): number {
  return HU_WIN_CAP_MULTIPLIER
}

/** 出场局数规整：非负整数（上限 100 万局），缺省 / 脏数据按 0 计。 */
export function normalizeRoundsPlayed(value: unknown): number {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return 0
  return Math.min(1_000_000, Math.max(0, Math.floor(numeric)))
}

/**
 * 场均净收益 = 净收益 ÷ 出场局数（0 局按 1 局算，避免除以 0）。
 * 总资产 = 起始资金 + 净收益；直接比总资产会让早早上场的对手仅凭出场久、积蓄多就压住
 * 后来上场的高效对手，所以排名统一用按出场局数摊薄后的场均净收益。
 */
export function averageNetPerRound(net: number, rounds: number): number {
  const divisor = Math.max(1, normalizeRoundsPlayed(rounds))
  const safeNet = Number.isFinite(net) ? net : 0
  return safeNet / divisor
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

export interface HumanReentryQuote {
  /** 总资产 = 结算后余额 + 存入（负余额照扣，可为负）≥ 起始资金才可重新入场。 */
  canReenter: boolean
  /** 结算后的总资产（元，可为负） */
  total: number
  /** 重新入场后的桌上余额（可入场时为起始资金，否则为结算后余额） */
  balance: number
  /** 重新入场后的剩余存入（可入场时为总资产 − 起始资金，否则为原存入） */
  banked: number
}

function normalizeReentryCap(capRaw: unknown): number {
  const numeric = Number(capRaw)
  if (!Number.isFinite(numeric)) return startingBalance()
  return Math.max(0, Math.round(numeric))
}

function normalizeReentryBalance(value: unknown): number {
  const numeric = Number(value)
  return Number.isFinite(numeric) ? Math.round(numeric) : 0
}

function normalizeReentryBanked(value: unknown): number {
  const numeric = Number(value)
  return Number.isFinite(numeric) ? Math.max(0, Math.round(numeric)) : 0
}

/**
 * 本家破产后重新入场的报价（总资产口径）：
 * - 总资产 = 结算后余额（负余额照扣）+ 存入；总资产 ≥ 起始资金才可重新入场；
 * - 入场后：桌上余额 = 起始资金，剩余存入 = 总资产 − 起始资金。
 * 这样入场前后总资产不变（只是把存入转回本金），四家零和与场均净收益口径都不受影响。
 */
export function quoteHumanReentry(
  balanceRaw: unknown,
  bankedRaw: unknown,
  capRaw: unknown = startingBalance(),
): HumanReentryQuote {
  const cap = normalizeReentryCap(capRaw)
  const balance = normalizeReentryBalance(balanceRaw)
  const banked = normalizeReentryBanked(bankedRaw)
  const total = balance + banked
  if (total < cap) return { canReenter: false, total, balance, banked }
  return { canReenter: true, total, balance: cap, banked: total - cap }
}

export interface HumanReentryOutcome {
  /** 是否成功重新入场（总资产不足起始资金时为 false，本家与三家原样返回） */
  reentered: boolean
  /** 结算后的总资产（元，可为负） */
  total: number
  humanBalance: number
  humanBanked: number
  /** 全桌按换人规则对齐后的三家对手（余额超上限自动存入、不足用各自存入回补） */
  seats: AiSeatWallet[]
}

/**
 * 本家破产后花起始资金重新入场：
 * - 门槛：总资产（存入 + 结算后余额，负余额照扣）≥ 起始资金；入场后余额 = 起始资金，剩余存入 = 总资产 − 起始资金；
 * - 同时全桌按换人规则对齐三家对手：余额超上限自动存入、低于上限先用各自存入回补（无存入的残血不补），
 *   总资产均不变，不凭空多钱。
 */
export function resolveHumanReentry(params: {
  humanBalance: unknown
  humanBanked?: unknown
  seats?: readonly AiSeatWallet[]
  /** 起始资金 / 上限（元）；默认 1000 元。 */
  aiBalance?: unknown
}): HumanReentryOutcome {
  const cap = normalizeReentryCap(params.aiBalance)
  const quote = quoteHumanReentry(params.humanBalance, params.humanBanked, cap)
  const seats = (params.seats ?? []).map(normalizeWallet)
  if (!quote.canReenter) {
    return {
      reentered: false,
      total: quote.total,
      humanBalance: quote.balance,
      humanBanked: quote.banked,
      seats: seats.map((seat) => ({
        name: seat.name,
        balance: seat.balance,
        banked: seat.banked,
        rounds: seat.rounds,
      })),
    }
  }
  const alignedSeats: AiSeatWallet[] = seats.map((seat) => {
    const aligned = alignTableBalance(seat.balance, seat.banked, cap)
    return { name: seat.name, balance: aligned.balance, banked: aligned.banked, rounds: seat.rounds }
  })
  return {
    reentered: true,
    total: quote.total,
    humanBalance: quote.balance,
    humanBanked: quote.banked,
    seats: alignedSeats,
  }
}

export interface AiSeatWallet {
  name: string
  balance: number
  /** 累计存入：每次有人下场时，余额超过起始资金的超出部分（默认 0）。 */
  banked?: number
  /** 当前这位对手本赛季的出场局数（已打完的局数；换人后新对手从 0 起算）。 */
  rounds?: number
}

/** 被打破产换下的对手：记录出局当局结算后的「余额（可为负）+ 存入」总资产与出场局数，供赛区排名计算场均净收益。 */
export interface EliminatedRival {
  name: string
  /** 出局当局结算后的总资产 = balance + banked（可为负，如 -60） */
  total: number
  /** 出局当局结算后的桌上余额（可为负）；旧版记录可能没有 */
  balance?: number
  /** 出局时的存入（≥0）；与 balance 一起构成可核验的明细 */
  banked?: number
  /** 出局时本赛季的出场局数；旧版记录可能没有 */
  rounds?: number
}

/** 终局排名项：先算 净收益 = 总资产 − 起始资金、场均净收益 = 净收益 ÷ 出场局数（被打光者保留负余额，仍计入排名）。 */
export interface MoneyStanding {
  name: string
  isHuman: boolean
  balance: number
  banked: number
  total: number
  /** 本赛季出场局数（0 局按 1 局参与场均计算） */
  rounds: number
  /** 净收益 = 总资产 − 起始资金（cap） */
  net: number
  /** 场均净收益（排名依据） */
  averageNet: number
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
  /** 已没有新对手可换：进入终局，所有座位按场均净收益决出冠军 */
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

function normalizeWallet(seat: AiSeatWallet): { name: string; balance: number; banked: number; rounds: number } {
  const balance = Number(seat.balance)
  const banked = Number(seat.banked)
  return {
    name: seat.name,
    balance: Math.round(Number.isFinite(balance) ? balance : 0),
    banked: Number.isFinite(banked) ? Math.max(0, Math.round(banked)) : 0,
    rounds: normalizeRoundsPlayed(seat.rounds),
  }
}

/**
 * 一局结算后处理 AI 破产与终局：
 * - 余额 <1 元的对手换一位没上过场的新对手（带起始资金 aiBalance 元、出场局数归零）顶上；
 *   只要有人下场换人，在场所有人（含本家）余额向 aiBalance 对齐：超出部分自动存入，低于部分先用自己的存入回补（补到上限，存入不足补多少算多少）。
 * - 候选池里凑不出新对手（最后三位对手中有人被打光）：进入终局，所有座位按「场均净收益 =（余额 + 存入 − 起始资金）÷ 出场局数」排名
 *   （被打光者余额可为负，仍按真实金额与出场局数参与排名；同场均净收益时本家优先，其次总资产高者），最高者为本家与对手之间的冠军；本家夺冠才 +1 通关。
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
  /** 本家本赛季出场局数；默认 0（按 1 局参与场均计算）。 */
  humanRounds?: number
  threshold?: number
  /** 上场 / 截断上限 / 起始资金（元）；默认 1000 元。 */
  aiBalance?: number
  /** 本赛季对手池（按出场顺序）；缺省即吉安 12 位。 */
  rivalPool?: readonly string[]
  /**
   * 有人换下时是否把本家也按换人规则对齐（默认 true）。
   * 本家刚被打光、等待玩家选择是否重新入场时传 false：不让换人对齐把本家提前自动补回起始资金。
   */
  alignHuman?: boolean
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
  const humanRounds = normalizeRoundsPlayed(params.humanRounds)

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
      // 按出局当局结算后的真实余额记账（负数保留，如 -60），并同时留下 balance/banked/rounds 明细，
      // 避免旧口径把负数截成 0 后又无法核验；新上场的对手出场局数从 0 重新开始。
      const banked = Math.max(0, seat.banked)
      eliminated.push({ name: seat.name, total: seat.balance + banked, balance: seat.balance, banked, rounds: seat.rounds })
      seat.name = candidate
      seat.balance = cap
      seat.banked = 0
      seat.rounds = 0
      used.add(candidate)
      replaced = true
    } else {
      // 没有新对手可换：最后三位对手中有人被打光，进入终局（按场均净收益排冠军）。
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
    // 仍凭「结算后余额 + 存入」与出场局数列入最终排名（即使最后一轮被淘汰也按真实场均净收益排位）。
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
        rounds: humanRounds,
        order: 0,
      },
      ...seats.map((seat, index) => ({
        name: seat.name,
        isHuman: false,
        balance: seat.balance,
        banked: seat.banked,
        rounds: seat.rounds,
        order: index + 1,
      })),
    ].map((entry) => {
      const total = entry.balance + entry.banked
      const net = total - cap
      return { ...entry, total, net, averageNet: averageNetPerRound(net, entry.rounds) }
    })
    // 排名依据：场均净收益（净收益 ÷ 出场局数，0 局按 1 局算）；同场均时本家优先，其次总资产高者。
    entries.sort((a, b) => {
      const aDiv = Math.max(1, a.rounds)
      const bDiv = Math.max(1, b.rounds)
      const averageDiff = b.net * aDiv - a.net * bDiv
      if (averageDiff !== 0) return averageDiff
      return Number(b.isHuman) - Number(a.isHuman) || b.total - a.total || a.order - b.order
    })
    const standings: MoneyStanding[] = entries.map((entry, index) => ({
      name: entry.name,
      isHuman: entry.isHuman,
      balance: entry.balance,
      banked: entry.banked,
      total: entry.total,
      rounds: entry.rounds,
      net: entry.net,
      averageNet: entry.averageNet,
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
    if (params.alignHuman !== false) {
      const alignedHuman = alignTableBalance(humanBalance, humanBanked, cap)
      humanBalance = alignedHuman.balance
      humanBanked = alignedHuman.banked
    }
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
 * 最后 3 人（本家 + 2 位对手）进入终局按场均净收益决冠军，所以剩余还需淘汰的对手数 = 总数 - 2 - 已击败。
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
