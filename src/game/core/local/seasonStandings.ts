// 本赛季赛区排名：本家 + 对手池所有对手按「场均净收益」= (总资产 − 起始资金 1000) ÷ 出场局数 排序。
// - 在座对手：取存档里的余额、存入与当前出场局数；
// - 被淘汰（被换下）的对手：定格在出局当局结算后的总资产与出场局数（总资产可为负，如 -60）；旧存档缺快照时标为未记录；
// - 未上场的对手：暂不参与名次，排在榜单末尾。
// - 旧存档缺少出场局数时：在座/本家用 fallbackRounds（默认 1 局）兜底，避免除以 0；
//   已淘汰的旧记录当年没记局数就标为未记录（rounds = null，不算场均、排在有场均数据者之后），不能拿本家局数冒充。
import { RIVAL_SEED_NAMES } from './localGameConfig'
import { averageNetPerRound, normalizeRoundsPlayed, startingBalance } from './tableMoney'

export type SeasonStandingState = 'human' | 'active' | 'defeated' | 'waiting'

export interface SeasonStandingRow {
  /** 1 起的名次；未上场（或尚未开局）为 null */
  rank: number | null
  name: string
  state: SeasonStandingState
  /** 桌上余额（在座/本家不足 1 元按 0 计；已淘汰者为出局时结算余额，旧版记录可能为 0）；未上场为 null */
  balance: number | null
  /** 存入（元）；已淘汰者为出局时存入明细（旧版记录为 total）；未上场为 null */
  banked: number | null
  /** 总资产 = 桌上余额 + 存入；未上场为 null */
  total: number | null
  /** 本赛季出场局数（已淘汰者定格出局时局数；旧记录当年没记局数为 null，不算场均）；未上场为 null */
  rounds: number | null
  /** 净收益 = 总资产 − 起始资金（1000 元）；未上场或金额未记录为 null */
  net: number | null
  /** 场均净收益 = 净收益 ÷ 出场局数（0 局按 1 局算）；排名依据，未上场为 null */
  averageNet: number | null
  /** 是否处于前 2 名晋级 / 卫冕区 */
  inPromotionZone: boolean
  /** 已淘汰记录来自旧版（只有 total、没有 balance/banked 明细，可能被旧版截断过） */
  legacyRecord: boolean
}

export interface SeasonStandingInput {
  humanName: string
  humanBalance: number
  humanBanked?: number
  rivalPool?: readonly string[]
  rivalNames?: readonly string[]
  usedRivalNames?: readonly string[]
  /** 四家余额：[本家, AI1, AI2, AI3] */
  scores?: readonly number[]
  /** 四家存入：[本家, AI1, AI2, AI3] */
  banked?: readonly number[]
  /** 四家当前角色出场局数：[本家, AI1, AI2, AI3] */
  roundsPlayed?: readonly number[]
  /** 在座/本家缺少出场局数时的兜底估算，默认 1 局（不用于已淘汰记录） */
  fallbackRounds?: number
  /** 已淘汰对手的定格总资产；balance/banked/rounds 为可核验明细（旧版记录没有） */
  eliminated?: readonly { name?: string; total?: number; balance?: number; banked?: number; rounds?: number }[]
  /** 本赛季是否已开局（有存档）。未开局时只展示本家与未上场对手，不排名 */
  started?: boolean
}

function toMoney(value: unknown): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return 0
  return Math.min(1e9, Math.max(0, Math.round(number)))
}

/** 出局定格金额允许为负（结算后的真实余额 + 存入），不截断为 0。 */
function toSignedMoney(value: unknown): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return 0
  return Math.min(1e9, Math.max(-1e9, Math.round(number)))
}

/** 出场局数（在座/本家）：缺省 / 脏数据用 fallback 估算；显式 0 局保留 0（场均按 1 局算）。 */
function toRounds(value: unknown, fallback: number): number {
  if (value === null || value === undefined || value === '') return fallback
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return normalizeRoundsPlayed(number)
}

/** 已淘汰记录的出场局数：当年没记就返回 null（未记录），不估算、不借用本家局数。 */
function toEliminatedRounds(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  return normalizeRoundsPlayed(number)
}

export function buildSeasonStandings(params: SeasonStandingInput): SeasonStandingRow[] {
  const baseline = startingBalance()
  const fallbackRounds = Math.max(1, normalizeRoundsPlayed(params.fallbackRounds ?? 1))
  const humanName = typeof params.humanName === 'string' ? params.humanName.trim() : ''
  const rawPool = Array.isArray(params.rivalPool) && params.rivalPool.length
    ? params.rivalPool
    : RIVAL_SEED_NAMES
  const pool: string[] = []
  for (const raw of rawPool) {
    const name = String(raw ?? '').trim()
    if (!name || name === humanName || pool.includes(name)) continue
    pool.push(name)
  }

  const active: Array<{ name: string; balance: number; banked: number; total: number; rounds: number; order: number }> = []
  const rivalNames = Array.isArray(params.rivalNames) ? params.rivalNames : []
  for (let index = 0; index < rivalNames.length && active.length < 3; index += 1) {
    const name = String(rivalNames[index] ?? '').trim()
    if (!name || !pool.includes(name) || active.some((item) => item.name === name)) continue
    const balance = toMoney(params.scores?.[index + 1])
    const banked = toMoney(params.banked?.[index + 1])
    active.push({
      name,
      balance,
      banked,
      total: balance + banked,
      rounds: toRounds(params.roundsPlayed?.[index + 1], fallbackRounds),
      order: pool.indexOf(name),
    })
  }

  const defeated: Array<{
    name: string
    balance: number
    banked: number | null
    total: number | null
    rounds: number | null
    legacyRecord: boolean
    order: number
  }> = []
  const eliminated = Array.isArray(params.eliminated) ? params.eliminated : []
  for (const item of eliminated) {
    if (!item || typeof item !== 'object') continue
    const name = typeof item.name === 'string' ? item.name.trim() : ''
    if (!name || !pool.includes(name)) continue
    if (active.some((seat) => seat.name === name) || defeated.some((seat) => seat.name === name)) continue
    const hasTotal = item.total !== null && item.total !== undefined && Number.isFinite(Number(item.total))
    const hasDetail = item.balance !== null && item.balance !== undefined && Number.isFinite(Number(item.balance))
      && item.banked !== null && item.banked !== undefined && Number.isFinite(Number(item.banked))
    const detailBalance = hasDetail ? toSignedMoney(item.balance) : 0
    const detailBanked = hasDetail ? toMoney(item.banked) : 0
    const total = hasDetail
      ? toSignedMoney(detailBalance + detailBanked)
      : hasTotal ? toSignedMoney(item.total) : null
    defeated.push({
      name,
      balance: detailBalance,
      banked: hasDetail ? detailBanked : total,
      total,
      rounds: toEliminatedRounds(item.rounds),
      legacyRecord: !hasDetail,
      order: pool.indexOf(name),
    })
  }
  // 旧存档没有淘汰快照：已上场但不在座的对手仍列为已淘汰，但金额标为未记录（null），不误记为 0 元。
  const used = Array.isArray(params.usedRivalNames) ? params.usedRivalNames : []
  for (const raw of used) {
    const name = String(raw ?? '').trim()
    if (!name || !pool.includes(name)) continue
    if (active.some((seat) => seat.name === name) || defeated.some((seat) => seat.name === name)) continue
    defeated.push({
      name,
      balance: 0,
      banked: null,
      total: null,
      rounds: null,
      legacyRecord: true,
      order: pool.indexOf(name),
    })
  }

  const humanBalance = toMoney(params.humanBalance)
  const humanBanked = toMoney(params.humanBanked)
  type StandingEntry = {
    name: string
    state: Exclude<SeasonStandingState, 'waiting'>
    balance: number
    banked: number
    total: number | null
    rounds: number | null
    net: number | null
    averageNet: number | null
    legacyRecord: boolean
    order: number
  }
  const baseEntries: StandingEntry[] = [
    {
      name: humanName || '本家',
      state: 'human',
      balance: humanBalance,
      banked: humanBanked,
      total: humanBalance + humanBanked,
      rounds: toRounds(params.roundsPlayed?.[0], fallbackRounds),
      net: null,
      averageNet: null,
      legacyRecord: false,
      order: -1,
    },
    ...active.map((seat) => ({ ...seat, state: 'active' as const, net: null, averageNet: null, legacyRecord: false })),
    ...defeated.map((seat) => ({ ...seat, state: 'defeated' as const, net: null, averageNet: null })),
  ]
  const entries: StandingEntry[] = baseEntries.map((entry) => {
    const net = entry.total === null ? null : entry.total - baseline
    return {
      ...entry,
      net,
      // 出场局数未记录（旧淘汰记录）或出局金额未记录：不算场均，排在有效者之后。
      averageNet: net === null || entry.rounds === null ? null : averageNetPerRound(net, entry.rounds),
    }
  })

  const started = params.started !== false
  if (started) {
    entries.sort((a, b) => {
      if (a.averageNet === null || b.averageNet === null) {
        if (a.averageNet !== b.averageNet) return a.averageNet === null ? 1 : -1
      } else if (a.net !== null && b.net !== null) {
        const aDiv = Math.max(1, a.rounds)
        const bDiv = Math.max(1, b.rounds)
        const averageDiff = b.net * aDiv - a.net * bDiv
        if (averageDiff !== 0) return averageDiff
      }
      return Number(b.state === 'human') - Number(a.state === 'human')
        || (b.total ?? 0) - (a.total ?? 0)
        || a.order - b.order
    })
  }

  const fielded = new Set(entries.filter((entry) => entry.state !== 'human').map((entry) => entry.name))
  const rows: SeasonStandingRow[] = entries.map((entry, index) => ({
    rank: started ? index + 1 : null,
    name: entry.name,
    state: entry.state,
    balance: entry.balance,
    banked: entry.banked,
    total: entry.total,
    rounds: entry.rounds,
    net: entry.net,
    averageNet: entry.averageNet,
    inPromotionZone: started && index < 2,
    legacyRecord: entry.legacyRecord,
  }))
  for (const name of pool) {
    if (fielded.has(name)) continue
    rows.push({
      rank: null,
      name,
      state: 'waiting',
      balance: null,
      banked: null,
      total: null,
      rounds: null,
      net: null,
      averageNet: null,
      inPromotionZone: false,
      legacyRecord: false,
    })
  }
  return rows
}
