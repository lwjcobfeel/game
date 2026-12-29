import { meldDisplayTiles, meldSourceTileIndex } from '../../../game/core/rules/rules'
import { concealedMeldClear, concealedSideX, TABLE_LAYOUT } from '../../../game/core/presentation/tableLayout'
import { TABLE_TILE_LENGTH } from '../../../game/core/presentation/tableLiftSlots'
import { wallStackSlot } from '../../../game/core/rules/wallLayout'
import type { Meld } from '../../../game/core/contracts/types'

/** 胡牌张在桌面平面上的高度（与 seatTableLayout(...).win.y 一致）。 */
export const OWN_WIN_TILE_PLANE_Y = .31
/**
 * 本家胡牌张与近侧 17 墩牌墙前缘之间保留的桌面间隙（世界单位）。
 * 本家胡牌张落在近侧牌墙（牌墙环南侧，z 最大的一条）正上方居中，牌面朝本家，
 * 处于牌河与牌墙之间的空带；不再跟随底部 2D 手牌架的高度浮动
 * （矮窗口下手牌架会上移压住牌墙）。
 */
const WIN_TILE_WALL_GAP = .63
/** 其余三家：胡牌张与摊开手牌一排之间保留的桌面间隙。 */
const SEAT_RACK_GAP = .1
/** 展示层叠加的牌层 z 偏移（与 MahjongTable3D 的 TILE_LAYER_Z 一致）。 */
const TILE_LAYER_Z = -1

export interface WinTileLayout {
  x: number
  y: number
  z: number
  rotation: number
}

/**
 * 本家胡牌张落点：近侧 17 墩牌墙正上方居中（截图红框位置），牌面朝本家。
 * 返回牌层坐标（z 未叠加 TILE_LAYER_Z，由 winEffectPresenter 统一叠加）。
 */
export function ownWinTileLayout(): WinTileLayout {
  // 近侧牌墙墩位中心 z（世界坐标），前缘再往牌桌中心让半张牌长。
  const nearWallZ = wallStackSlot(0).z
  const worldZ = nearWallZ - TABLE_TILE_LENGTH - WIN_TILE_WALL_GAP
  return {
    x: 0,
    y: OWN_WIN_TILE_PLANE_Y,
    z: worldZ - TILE_LAYER_Z,
    rotation: 0,
  }
}

/** 副露带沿各家的手牌轴占用的长度（与 tableTilePresenter 手牌排布一致）。 */
function exposedMeldSpan(seat: number, melds: readonly Meld[]) {
  return melds.reduce((span, meld, meldIndex) => {
    const laidTiles = meldDisplayTiles(meld)
    const sourceTileIndex = meldSourceTileIndex({ ...meld, tiles: laidTiles }, seat)
    const meldSpan = laidTiles.reduce(
      (width, _, tileIndex) => width + (tileIndex === sourceTileIndex ? TABLE_LAYOUT.sourcePitch : TABLE_LAYOUT.tilePitch),
      0,
    )
    return span + meldSpan + (meldIndex > 0 ? TABLE_LAYOUT.groupGap : 0)
  }, 0)
}

/**
 * 其余三家（下家/对家/上家）摊开手牌一排前方居中的胡牌张落点：
 * 谁胡牌就亮在谁的手牌前，不再统一放到本家近侧牌墙上方。
 * 手牌每张中心位于 [rowStart, rowStart + (total-1)*pitch]：
 * - 无副露让位时以 0 对称居中；
 * - 副露逼近而让位时按 concealedMeldClear 的起点排布，中心跟着实际的牌排走。
 * 胡牌张落在手牌排正对牌列中心的位置：左右两家放朝桌心一侧；对家手牌内侧紧贴远侧牌墙，
 * 放内侧会被两层牌墙挡住，因此放外侧（屏幕上方，仍是「手牌前方居中」）。
 * 朝向与该家摊开手牌一致。返回的是牌层坐标（z 未叠加 TILE_LAYER_Z，由 winEffectPresenter 统一叠加）。
 */
export function seatWinTileLayout(
  seat: number,
  total: number,
  melds: readonly Meld[] = [],
): WinTileLayout | null {
  if (seat !== 1 && seat !== 2 && seat !== 3) return null
  const count = Math.max(1, Math.min(Math.trunc(total) || 0, 14))
  const pitch = TABLE_LAYOUT.tilePitch
  const span = (count - 1) * pitch
  let rowStart = -span / 2
  if (melds.length) {
    const clear = concealedMeldClear(seat, exposedMeldSpan(seat, melds), count, pitch)
    if (clear != null) rowStart = clear
  }
  const rowCenter = rowStart + span / 2
  // 手牌与胡牌张各占半张牌长，再加间隙，即胡牌张中心离手牌中心沿法线方向的距离。
  const inwardOffset = TABLE_TILE_LENGTH + SEAT_RACK_GAP
  if (seat === 1) {
    return { x: concealedSideX(1) - inwardOffset, y: OWN_WIN_TILE_PLANE_Y, z: rowCenter, rotation: Math.PI / 2 }
  }
  if (seat === 2) {
    return { x: rowCenter, y: OWN_WIN_TILE_PLANE_Y, z: TABLE_LAYOUT.oppositeHandZ - inwardOffset, rotation: Math.PI }
  }
  return { x: concealedSideX(3) + inwardOffset, y: OWN_WIN_TILE_PLANE_Y, z: rowCenter, rotation: -Math.PI / 2 }
}
