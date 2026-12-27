import * as THREE from 'three'
import { meldDisplayTiles, meldSourceTileIndex } from '../../../game/core/rules/rules'
import { concealedMeldClear, concealedSideX, TABLE_LAYOUT } from '../../../game/core/presentation/tableLayout'
import { TABLE_TILE_LENGTH } from '../../../game/core/presentation/tableLiftSlots'
import type { Meld } from '../../../game/core/contracts/types'

/** 胡牌张在桌面平面上的高度（与 seatTableLayout(...).win.y 一致）。 */
export const OWN_WIN_TILE_PLANE_Y = .31
/** 牌平放时沿屏幕纵向（桌面 z）的投影长度：牌体长边 .94。 */
const WIN_TILE_DEPTH = TABLE_TILE_LENGTH
/** 胡牌张底边与手牌上沿保留的像素间隙。 */
const RACK_GAP_PX = 10
/** 其余三家：胡牌张与摊开手牌一排之间保留的桌面间隙。 */
const SEAT_RACK_GAP = .1

export interface WinTileLayout {
  x: number
  y: number
  z: number
  rotation: number
}

export interface RackPixelBounds {
  left: number
  right: number
  top: number
}

export interface CanvasPixelSize {
  width: number
  height: number
}

/**
 * 本家胡牌张的落点：手牌一排正上方居中（屏幕位置换算回桌面平面 y=OWN_WIN_TILE_PLANE_Y）。
 * 返回世界坐标；手牌区缺失或相机不可用时返回 null（调用方回退到静态胡牌位）。
 */
export function ownWinTileWorldPosition(
  camera: THREE.PerspectiveCamera,
  rack: RackPixelBounds,
  canvas: CanvasPixelSize,
): { x: number; y: number; z: number } | null {
  if (!(rack.right > rack.left) || !(canvas.width > 0) || !(canvas.height > 0)) return null
  camera.updateMatrixWorld()
  const raycaster = new THREE.Raycaster()
  const onPlane = (px: number, py: number) => {
    const ndc = new THREE.Vector2((px / canvas.width) * 2 - 1, 1 - (py / canvas.height) * 2)
    raycaster.setFromCamera(ndc, camera)
    const direction = raycaster.ray.direction
    if (Math.abs(direction.y) < 1e-6) return null
    const t = (OWN_WIN_TILE_PLANE_Y - raycaster.ray.origin.y) / direction.y
    if (!(t > 0)) return null
    return raycaster.ray.origin.clone().addScaledVector(direction, t)
  }
  const toPixel = (point: THREE.Vector3) => {
    const projected = point.clone().project(camera)
    return {
      x: (projected.x + 1) / 2 * canvas.width,
      y: (1 - projected.y) / 2 * canvas.height,
    }
  }
  const centerX = (rack.left + rack.right) / 2
  // 先把「手牌上沿 - 间隙」当作牌底边，量出牌在屏幕上的纵向投影高度，再把牌心摆到其正上方。
  const bottomEdge = onPlane(centerX, rack.top - RACK_GAP_PX)
  if (!bottomEdge) return null
  const topEdge = bottomEdge.clone()
  topEdge.z -= WIN_TILE_DEPTH
  const heightPx = Math.abs(toPixel(bottomEdge).y - toPixel(topEdge).y)
  if (!(heightPx > 0)) return null
  const hit = onPlane(centerX, rack.top - RACK_GAP_PX - heightPx / 2)
  if (!hit) return null
  return { x: hit.x, y: OWN_WIN_TILE_PLANE_Y, z: hit.z }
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
 * 其余三家（下家/对家/上家）摊开手牌一排正上方居中的胡牌张落点。
 * 手牌每张中心位于 [rowStart, rowStart + (total-1)*pitch]：
 * - 无副露让位时以 0 对称居中；
 * - 副露逼近而让位时按 concealedMeldClear 的起点排布，中心跟着实际的牌排走。
 * 胡牌张落在手牌排正对牌列中心的位置：左右两家放朝桌心一侧；对家手牌内侧紧贴远侧牌墙，
 * 放内侧会被两层牌墙挡住，因此放外侧（屏幕上方，仍是「手牌上方居中」）。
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
