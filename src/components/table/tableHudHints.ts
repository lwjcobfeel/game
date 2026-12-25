import type { GamePlayer, TableActionEvent, TileType } from '../../game/core/contracts/types'
import { computeBoJing } from '../../game/variants/jianan/jiananRules'

export interface BoJingBadge {
  mainCount: number
  viceCount: number
  multiplier: number
  /** 本局已经博精（牌河里留着打出的正/副精）。 */
  active: boolean
  label: string
  detail: string
}

/**
 * 推精（jianan-legacy）座位徽标：按牌河里的正/副精张数算博精倍数（正精×4、副精×2，连乘）。
 * 其它规则集返回 null（不显示）。被吃碰杠拿走的精不在 discards 里，与结算口径一致。
 */
export function boJingBadgeFor(
  player: Pick<GamePlayer, 'discards'> | null | undefined,
  jokers: readonly TileType[] | null | undefined,
  rulesetId: string | undefined,
): BoJingBadge | null {
  if (rulesetId !== 'jianan-legacy' || !player || !jokers?.length) return null
  const result = computeBoJing(player.discards ?? [], jokers)
  const active = result.mainCount + result.viceCount > 0
  return {
    ...result,
    active,
    label: active ? `博精 ×${result.multiplier}` : '未博精',
    detail: active
      ? `正精 ${result.mainCount} 张 ×4、副精 ${result.viceCount} 张 ×2 → 共 ×${result.multiplier}`
      : '本局还没打出精牌；博精后胡牌按正精×4、副精×2 连乘（只加胡分，有精当万能牌仍不能胡）',
  }
}

/** 座位相对本家的称呼（1=下家（右）、2=对家（上）、3=上家（左））。 */
export const SEAT_RELATION_LABELS = ['本家', '下家', '对家', '上家'] as const

export interface ClaimSourceHint {
  from: number
  tile: TileType
  /** 上家 / 对家 / 下家 */
  seatLabel: string
  playerName: string
}

/** 需要响应别家出牌的提示类型：吃碰杠胡（claim）、响应（response）、抢杠（rob）、吃（chi）。 */
const CLAIM_PROMPT_TYPES = new Set(['claim', 'response', 'rob', 'chi'])

/**
 * 碰/吃/杠/胡提示时，告诉玩家「哪家打出了什么牌」，避免在牌河里找。
 * from 为相对本家的座位索引（0=本家，提示场景下不会是本家）；无效时返回 null。
 */
export function claimSourceHint(
  prompt: { type: string; tile?: TileType | null; from?: number | null } | null | undefined,
  players: readonly Pick<GamePlayer, 'name'>[] | null | undefined,
): ClaimSourceHint | null {
  if (!prompt || !CLAIM_PROMPT_TYPES.has(prompt.type)) return null
  const from = prompt.from
  if (!Number.isInteger(from) || from === null || from === undefined || from <= 0 || from >= SEAT_RELATION_LABELS.length) return null
  if (!prompt.tile) return null
  return {
    from,
    tile: prompt.tile,
    seatLabel: SEAT_RELATION_LABELS[from],
    playerName: players?.[from]?.name ?? '',
  }
}

export interface DiscardWinSourceTag {
  /** 点炮者座位（相对本家索引，0=本家）。 */
  from: number
  /** 胡牌者座位。 */
  to: number
  tile: TileType
  /** 点炮 / 被抢杠 */
  label: string
  name: string
  /** 本家 / 下家 / 对家 / 上家；本家点炮时说「你」。 */
  relation: string
}

/**
 * 点炮胡（含抢杠胡）时指出「哪家点的炮」：来源座位必须有效且不是赢家自己。
 * 自摸/流局/来源无效或与赢家同座时返回 null（不显示点炮动画）。
 */
export function discardWinSourceTag(
  event: Pick<TableActionEvent, 'type' | 'actorIndex' | 'sourceIndex' | 'tile'> | null | undefined,
  players: readonly { name?: string }[] | null | undefined,
): DiscardWinSourceTag | null {
  if (!event) return null
  if (event.type !== 'discard-win' && event.type !== 'robbed-kong-win') return null
  const from = event.sourceIndex
  if (from === null || from === undefined || !Number.isInteger(from) || from < 0 || from >= SEAT_RELATION_LABELS.length) return null
  if (!Number.isInteger(event.actorIndex) || from === event.actorIndex) return null
  return {
    from,
    to: event.actorIndex,
    tile: event.tile,
    label: event.type === 'robbed-kong-win' ? '被抢杠' : '点炮',
    // 本家自己点炮不必重复显示角色名，直接「你 点炮」。
    name: from === 0 ? '' : (players?.[from]?.name ?? ''),
    relation: from === 0 ? '你' : SEAT_RELATION_LABELS[from],
  }
}
