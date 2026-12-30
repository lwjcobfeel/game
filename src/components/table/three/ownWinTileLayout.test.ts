import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { ownWinTileLayout, seatWinTileLayout, OWN_WIN_TILE_PLANE_Y } from './ownWinTileLayout'
import { DEFAULT_TABLE_SCENE_PROFILE } from './sceneRenderProfile'
import { TABLE_TILE_LENGTH } from '../../../game/core/presentation/tableLiftSlots'
import { TABLE_LAYOUT } from '../../../game/core/presentation/tableLayout'
import { WIN_DISPLAY_LAYOUTS } from '../../../game/core/presentation/winEffect'
import { wallStackSlot } from '../../../game/core/rules/wallLayout'

function cameraFor(width: number, height: number) {
  const camera = new THREE.PerspectiveCamera(DEFAULT_TABLE_SCENE_PROFILE.camera.fov, width / height, .1, 60)
  camera.position.set(0, DEFAULT_TABLE_SCENE_PROFILE.camera.positionY, DEFAULT_TABLE_SCENE_PROFILE.camera.positionZ)
  camera.lookAt(0, 0, DEFAULT_TABLE_SCENE_PROFILE.camera.lookAtZ)
  camera.updateMatrixWorld()
  camera.updateProjectionMatrix()
  return camera
}

function pixelOf(camera: THREE.Camera, x: number, y: number, z: number, width: number, height: number) {
  const p = new THREE.Vector3(x, y, z).project(camera)
  return { x: (p.x + 1) / 2 * width, y: (1 - p.y) / 2 * height }
}

describe('本家胡牌张落点（近侧 17 墩牌墙正上方居中）', () => {
  // 展示层会给布局 z 统一叠加牌层偏移（MahjongTable3D 的 TILE_LAYER_Z）。
  const TILE_LAYER_Z = -1

  it('落在近侧牌墙靠桌心一侧上方，不与牌墙重叠', () => {
    const layout = ownWinTileLayout()
    expect(layout.x).toBeCloseTo(0, 6)
    expect(layout.y).toBeCloseTo(OWN_WIN_TILE_PLANE_Y, 6)
    expect(layout.rotation).toBe(0)
    const worldZ = layout.z + TILE_LAYER_Z
    const wallFront = wallStackSlot(0).z - TABLE_TILE_LENGTH / 2
    const tileNearEdge = worldZ + TABLE_TILE_LENGTH / 2
    expect(tileNearEdge).toBeLessThan(wallFront)
    expect(wallFront - tileNearEdge).toBeGreaterThan(.3)
  })

  it('1920×934 视口下投影在近侧牌墙上方空带中央（截图红框位置）', () => {
    const width = 1920
    const height = 934
    const layout = ownWinTileLayout()
    const camera = cameraFor(width, height)
    const center = pixelOf(camera, layout.x, layout.y, layout.z + TILE_LAYER_Z, width, height)
    expect(center.x).toBeCloseTo(width / 2, 0)
    expect(center.y).toBeGreaterThan(580)
    expect(center.y).toBeLessThan(655)
  })
})

describe('其余三家胡牌张落点（各自这侧 17 墩牌墙正上方居中）', () => {
  // 展示层会给布局 z 统一叠加牌层偏移（MahjongTable3D 的 TILE_LAYER_Z）。
  const TILE_LAYER_Z = -1
  const gap = .63
  // 各家这侧 17 墩牌墙的中心线（世界坐标，wallStackSlot 口径）
  const wallSideCenter = (seat: 0 | 1 | 2 | 3) => {
    const start = [0, 51, 34, 17][seat]
    const first = wallStackSlot(start)
    const last = wallStackSlot(start + 16)
    return { x: (first.x + last.x) / 2, z: (first.z + last.z) / 2 }
  }

  it('下家（右墙）：靠桌心一侧、沿墙长边居中，牌面朝下家', () => {
    const layout = seatWinTileLayout(1)!
    const wall = wallSideCenter(1)
    expect(layout.y).toBeCloseTo(OWN_WIN_TILE_PLANE_Y, 6)
    expect(layout.rotation).toBeCloseTo(Math.PI / 2, 6)
    // 沿墙方向（z）与右墙中心对齐
    expect(layout.z + TILE_LAYER_Z).toBeCloseTo(wall.z, 6)
    // 朝桌心让出一张牌长 + 间隙：牌靠墙一侧的边距牌墙内缘正好 gap
    const worldX = layout.x
    expect(worldX).toBeCloseTo(wall.x - TABLE_TILE_LENGTH - gap, 6)
    expect(wall.x - TABLE_TILE_LENGTH / 2 - (worldX + TABLE_TILE_LENGTH / 2)).toBeCloseTo(gap, 6)
  })

  it('对家（远墙）：靠桌心一侧、沿墙长边居中，牌面朝对家，且不压对家手牌', () => {
    const layout = seatWinTileLayout(2)!
    const wall = wallSideCenter(2)
    expect(layout.rotation).toBeCloseTo(Math.PI, 6)
    expect(layout.x).toBeCloseTo(wall.x, 6)
    expect(layout.z + TILE_LAYER_Z).toBeCloseTo(wall.z + TABLE_TILE_LENGTH + gap, 6)
    // 落在远墙与对家手牌（远侧后场）之间，不被牌墙/手牌遮挡
    expect(layout.z + TILE_LAYER_Z).toBeGreaterThan(TABLE_LAYOUT.oppositeHandZ)
  })

  it('上家（左墙）：靠桌心一侧、沿墙长边居中，牌面朝上家', () => {
    const layout = seatWinTileLayout(3)!
    const wall = wallSideCenter(3)
    expect(layout.rotation).toBeCloseTo(-Math.PI / 2, 6)
    expect(layout.z + TILE_LAYER_Z).toBeCloseTo(wall.z, 6)
    expect(layout.x).toBeCloseTo(wall.x + TABLE_TILE_LENGTH + gap, 6)
  })

  it('三家各在本家牌墙那一侧，不再统一落到本家近侧牌墙前', () => {
    const own = ownWinTileLayout()
    for (const seat of [1, 2, 3] as const) {
      const layout = seatWinTileLayout(seat)!
      expect(Math.hypot(layout.x - own.x, layout.z - own.z)).toBeGreaterThan(3)
    }
    expect(seatWinTileLayout(1)!.x).toBeGreaterThan(0)
    expect(seatWinTileLayout(3)!.x).toBeLessThan(0)
    expect(seatWinTileLayout(2)!.z + TILE_LAYER_Z).toBeLessThan(-6)
  })

  it('牌面朝向与各家用静态胡牌位一致', () => {
    for (const seat of [1, 2, 3] as const) {
      expect(seatWinTileLayout(seat)!.rotation).toBeCloseTo(WIN_DISPLAY_LAYOUTS[seat].rotation, 6)
    }
  })

  it('1920×934 视口下三家胡牌张都投影在自家牌墙靠桌心一侧的空带中央', () => {
    const width = 1920
    const height = 934
    const camera = cameraFor(width, height)
    const centerPixel = pixelOf(camera, 0, OWN_WIN_TILE_PLANE_Y, -1.65 + TILE_LAYER_Z, width, height)
    const right = seatWinTileLayout(1)!
    const rightPx = pixelOf(camera, right.x, right.y, right.z + TILE_LAYER_Z, width, height)
    const rightWallFront = pixelOf(camera, 6.82 - TABLE_TILE_LENGTH / 2, right.y, -1.65, width, height)
    expect(rightPx.x).toBeGreaterThan(centerPixel.x)
    expect(rightPx.x).toBeLessThan(rightWallFront.x)
    expect(rightPx.y).toBeCloseTo(rightWallFront.y, 0)
    const left = seatWinTileLayout(3)!
    const leftPx = pixelOf(camera, left.x, left.y, left.z + TILE_LAYER_Z, width, height)
    const leftWallFront = pixelOf(camera, -6.82 + TABLE_TILE_LENGTH / 2, left.y, -1.65, width, height)
    expect(leftPx.x).toBeLessThan(centerPixel.x)
    expect(leftPx.x).toBeGreaterThan(leftWallFront.x)
    expect(leftPx.y).toBeCloseTo(leftWallFront.y, 0)
    const top = seatWinTileLayout(2)!
    const topPx = pixelOf(camera, top.x, top.y, top.z + TILE_LAYER_Z, width, height)
    const topWallFront = pixelOf(camera, 0, top.y, -8.47 + TABLE_TILE_LENGTH / 2, width, height)
    expect(topPx.x).toBeCloseTo(width / 2, 0)
    expect(topPx.y).toBeGreaterThan(topWallFront.y)
    expect(topPx.y).toBeLessThan(centerPixel.y)
  })

  it('座次非法时返回 null（由调用方回退静态四角胡牌位）', () => {
    expect(seatWinTileLayout(-1)).toBeNull()
    expect(seatWinTileLayout(4)).toBeNull()
    expect(seatWinTileLayout(1.5)).toBeNull()
  })
})
