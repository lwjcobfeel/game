// 本赛季赛区排名：本家 + 对手池所有对手按「桌上余额 + 存入」总资产排序。
// - 在座对手：取存档里的余额与存入；
// - 被淘汰（被换下）的对手：定格在出局当局结算后的总资产（可为负，如 -60）；旧存档缺快照时标为未记录；
// - 未上场的对手：暂不参与名次，排在榜单末尾。
import { RIVAL_SEED_NAMES } from './localGameConfig'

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
  /** 已淘汰对手的定格总资产；balance/banked 为可核验明细（旧版记录没有） */
  eliminated?: readonly { name?: string; total?: number; balance?: number; banked?: number }[]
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

export function buildSeasonStandings(params: SeasonStandingInput): SeasonStandingRow[] {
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

  const active: Array<{ name: string; balance: number; banked: number; total: number; order: number }> = []
  const rivalNames = Array.isArray(params.rivalNames) ? params.rivalNames : []
  for (let index = 0; index < rivalNames.length && active.length < 3; index += 1) {
    const name = String(rivalNames[index] ?? '').trim()
    if (!name || !pool.includes(name) || active.some((item) => item.name === name)) continue
    const balance = toMoney(params.scores?.[index + 1])
    const banked = toMoney(params.banked?.[index + 1])
    active.push({ name, balance, banked, total: balance + banked, order: pool.indexOf(name) })
  }

  const defeated: Array<{
    name: string
    balance: number
    banked: number | null
    total: number | null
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
    defeated.push({ name, balance: 0, banked: null, total: null, legacyRecord: true, order: pool.indexOf(name) })
  }

  const humanBalance = toMoney(params.humanBalance)
  const humanBanked = toMoney(params.humanBanked)
  const entries: Array<{
    name: string
    state: Exclude<SeasonStandingState, 'waiting'>
    balance: number
    banked: number
    total: number | null
    legacyRecord: boolean
    order: number
  }> = [
    {
      name: humanName || '本家',
      state: 'human',
      balance: humanBalance,
      banked: humanBanked,
      total: humanBalance + humanBanked,
      legacyRecord: false,
      order: -1,
    },
    ...active.map((seat) => ({ ...seat, state: 'active' as const, legacyRecord: false })),
    ...defeated.map((seat) => ({ ...seat, state: 'defeated' as const })),
  ]

  const started = params.started !== false
  if (started) {
    entries.sort((a, b) => (
      (b.total ?? Number.NEGATIVE_INFINITY) - (a.total ?? Number.NEGATIVE_INFINITY)
      || Number(b.state === 'human') - Number(a.state === 'human')
      || a.order - b.order
    ))
  }

  const fielded = new Set(entries.filter((entry) => entry.state !== 'human').map((entry) => entry.name))
  const rows: SeasonStandingRow[] = entries.map((entry, index) => ({
    rank: started ? index + 1 : null,
    name: entry.name,
    state: entry.state,
    balance: entry.balance,
    banked: entry.banked,
    total: entry.total,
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
      inPromotionZone: false,
      legacyRecord: false,
    })
  }
  return rows
}
