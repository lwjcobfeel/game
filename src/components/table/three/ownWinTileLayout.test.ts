import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { ownWinTileLayout, seatWinTileLayout, OWN_WIN_TILE_PLANE_Y } from './ownWinTileLayout'
import { DEFAULT_TABLE_SCENE_PROFILE } from './sceneRenderProfile'
import { TABLE_TILE_LENGTH } from '../../../game/core/presentation/tableLiftSlots'
import { concealedSideX, TABLE_LAYOUT } from '../../../game/core/presentation/tableLayout'
import { WIN_DISPLAY_LAYOUTS } from '../../../game/core/presentation/winEffect'
import { wallStackSlot } from '../../../game/core/rules/wallLayout'
import type { Meld } from '../../../game/core/contracts/types'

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

describe('其余三家胡牌张落点（放在各自摊开手牌前方居中，不再放到本家面前）', () => {
  const gap = .1
  const inward = TABLE_TILE_LENGTH + gap

  it('下家（右）：牌列中线上方、朝桌心一侧居中', () => {
    const layout = seatWinTileLayout(1, 13)!
    expect(layout.y).toBeCloseTo(OWN_WIN_TILE_PLANE_Y, 6)
    expect(layout.x).toBeCloseTo(concealedSideX(1) - inward, 6)
    expect(layout.z).toBeCloseTo(0, 6)
    expect(layout.rotation).toBeCloseTo(Math.PI / 2, 6)
    // 胡牌张靠手牌一侧的边，距手牌内侧边正好 gap
    expect(layout.x + TABLE_TILE_LENGTH / 2 + gap).toBeCloseTo(concealedSideX(1) - TABLE_TILE_LENGTH / 2, 6)
  })

  it('对家（上）：牌列中线上方居中、放在牌墙外侧避免被挡', () => {
    const layout = seatWinTileLayout(2, 13)!
    expect(layout.x).toBeCloseTo(0, 6)
    // 对家手牌内侧紧贴远侧牌墙，胡牌张改放外侧（屏幕上方）
    expect(layout.z).toBeCloseTo(TABLE_LAYOUT.oppositeHandZ - inward, 6)
    expect(layout.rotation).toBeCloseTo(Math.PI, 6)
    // 胡牌张靠手牌一侧的边，距手牌外侧边正好 gap
    expect(layout.z + TABLE_TILE_LENGTH / 2 + gap).toBeCloseTo(
      TABLE_LAYOUT.oppositeHandZ - TABLE_TILE_LENGTH / 2, 6)
  })

  it('上家（左）：牌列中线上方、朝桌心一侧居中', () => {
    const layout = seatWinTileLayout(3, 13)!
    expect(layout.x).toBeCloseTo(concealedSideX(3) + inward, 6)
    expect(layout.z).toBeCloseTo(0, 6)
    expect(layout.rotation).toBeCloseTo(-Math.PI / 2, 6)
  })

  it('三家胡牌张都远离本家近侧牌墙中心（不会落在本家面前）', () => {
    const own = ownWinTileLayout()
    for (const seat of [1, 2, 3] as const) {
      const layout = seatWinTileLayout(seat, 13)!
      expect(Math.hypot(layout.x - own.x, layout.z - own.z)).toBeGreaterThan(3)
    }
  })

  it('牌面朝向与各家用原静态胡牌位一致', () => {
    for (const seat of [1, 2, 3] as const) {
      expect(seatWinTileLayout(seat, 13)!.rotation).toBeCloseTo(WIN_DISPLAY_LAYOUTS[seat].rotation, 6)
    }
  })

  it('手牌张数减少时沿牌列仍居中；本家不由此函数处理', () => {
    expect(seatWinTileLayout(0, 13)).toBeNull()
    expect(seatWinTileLayout(1, 10)!.z).toBeCloseTo(0, 6)
    expect(seatWinTileLayout(1, 1)!.z).toBeCloseTo(0, 6)
  })

  it('副露逼近使手牌让位时，胡牌张跟着手牌实际中心平移', () => {
    const peng: Meld = { type: 'peng', tile: 'm1', tiles: ['m1', 'm1', 'm1'], from: 0 }
    const melds = [peng, peng, peng, peng]
    const centered = seatWinTileLayout(2, 13, [])!
    const shifted = seatWinTileLayout(2, 13, melds)!
    // 对家四组副露占满远端左侧，手牌整排向右让位，胡牌张中心随之右移
    expect(shifted.x).toBeGreaterThan(centered.x + 1)
    expect(shifted.z).toBeCloseTo(centered.z, 6)
    // 让位后的牌排起点 = 副露带末端 + handGap；胡牌张应居中于 [起点, 起点 + 12*pitch]
    const pitch = TABLE_LAYOUT.tilePitch
    const span = 12 * pitch
    const meldSpan = 4 * (2 * pitch + TABLE_LAYOUT.sourcePitch) + 3 * TABLE_LAYOUT.groupGap
    const rowStart = -10.37 + meldSpan + TABLE_LAYOUT.handGap
    expect(shifted.x).toBeCloseTo(rowStart + span / 2, 6)
  })
})
