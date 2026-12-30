import { TABLE_TILE_LENGTH } from '../../../game/core/presentation/tableLiftSlots'
import { wallStackSlot } from '../../../game/core/rules/wallLayout'

/** 胡牌张在桌面平面上的高度（与 seatTableLayout(...).win.y 一致）。 */
export const OWN_WIN_TILE_PLANE_Y = .31
/**
 * 胡牌张与自家这侧 17 墩牌墙（靠桌心一侧前缘）之间保留的桌面间隙（世界单位）。
 * 每家胡牌张都落在「自己这侧 17 墩牌墙的正上方居中」：沿牌墙长边取中、靠桌心一侧
 * 让出一张牌长 + 该间隙，处于牌河与牌墙之间的空带；四家同一口径，只按座位旋转。
 * 固定桌面位：不跟随摊开手牌的排布/副露让位漂移，也不跟底部 2D 手牌架的高度浮动。
 */
const WIN_TILE_WALL_GAP = .63
/** 展示层叠加的牌层 z 偏移（与 MahjongTable3D 的 TILE_LAYER_Z 一致）。 */
const TILE_LAYER_Z = -1
const STACKS_PER_SIDE = 17
/**
 * 四家这侧牌墙在牌墙环上的起始墩号（wallStackSlot 的墩序）：
 * 本家 0 = 近侧（0..16）、下家 1 = 右墙（51..67）、对家 2 = 远侧（34..50）、上家 3 = 左墙（17..33）。
 */
const WALL_SIDE_START = [0, 51, 34, 17] as const
/** 牌面朝向：与各家的静态胡牌位/摊开手牌一致，牌面朝该家本人。 */
const SEAT_WIN_ROTATION = [0, Math.PI / 2, Math.PI, -Math.PI / 2] as const

export interface WinTileLayout {
  x: number
  y: number
  z: number
  rotation: number
}

/** 牌桌中心（牌墙环环心）：由左右两侧墩位反推，与 wallStackSlot 同源。 */
function tableCenter() {
  const left = wallStackSlot(WALL_SIDE_START[3])
  const right = wallStackSlot(WALL_SIDE_START[1])
  const leftEnd = wallStackSlot(WALL_SIDE_START[3] + STACKS_PER_SIDE - 1)
  return { x: (left.x + right.x) / 2, z: (left.z + leftEnd.z) / 2 }
}

/**
 * 某一家胡牌张落点：自家这侧 17 墩牌墙正上方居中（靠桌心一侧、牌面朝该家）。
 * 本家 = 近侧牌墙；下家 = 右墙；对家 = 远墙；上家 = 左墙。
 * 返回牌层坐标（z 未叠加 TILE_LAYER_Z，由 winEffectPresenter 统一叠加）。
 */
export function seatWinTileLayout(seat: number): WinTileLayout | null {
  if (!Number.isInteger(seat) || seat < 0 || seat >= WALL_SIDE_START.length) return null
  const start = WALL_SIDE_START[seat]
  const first = wallStackSlot(start)
  const last = wallStackSlot(start + STACKS_PER_SIDE - 1)
  const wallX = (first.x + last.x) / 2
  const wallZ = (first.z + last.z) / 2
  const center = tableCenter()
  const dirX = center.x - wallX
  const dirZ = center.z - wallZ
  const length = Math.hypot(dirX, dirZ) || 1
  const inward = TABLE_TILE_LENGTH + WIN_TILE_WALL_GAP
  return {
    x: wallX + dirX / length * inward,
    y: OWN_WIN_TILE_PLANE_Y,
    z: wallZ + dirZ / length * inward - TILE_LAYER_Z,
    rotation: SEAT_WIN_ROTATION[seat],
  }
}

/** 本家胡牌张：近侧 17 墩牌墙正上方居中（与其余三家同一口径）。 */
export function ownWinTileLayout(): WinTileLayout {
  return seatWinTileLayout(0) as WinTileLayout
}
