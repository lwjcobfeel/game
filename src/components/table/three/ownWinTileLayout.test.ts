import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { ownWinTileWorldPosition, OWN_WIN_TILE_PLANE_Y, seatWinTileLayout } from './ownWinTileLayout'
import { DEFAULT_TABLE_SCENE_PROFILE } from './sceneRenderProfile'
import { TABLE_TILE_LENGTH } from '../../../game/core/presentation/tableLiftSlots'
import { concealedSideX, TABLE_LAYOUT } from '../../../game/core/presentation/tableLayout'
import { WIN_DISPLAY_LAYOUTS } from '../../../game/core/presentation/winEffect'
import type { Meld } from '../../../game/core/contracts/types'

function cameraFor(width: number, height: number) {
  const camera = new THREE.PerspectiveCamera(DEFAULT_TABLE_SCENE_PROFILE.camera.fov, width / height, .1, 60)
  camera.position.set(0, DEFAULT_TABLE_SCENE_PROFILE.camera.positionY, DEFAULT_TABLE_SCENE_PROFILE.camera.positionZ)
  camera.lookAt(0, 0, DEFAULT_TABLE_SCENE_PROFILE.camera.lookAtZ)
  camera.updateProjectionMatrix()
  return camera
}

function pixelOf(camera: THREE.Camera, x: number, y: number, z: number, width: number, height: number) {
  const p = new THREE.Vector3(x, y, z).project(camera)
  return { x: (p.x + 1) / 2 * width, y: (1 - p.y) / 2 * height }
}

describe('本家胡牌张落点（手牌一排正上方居中）', () => {
  const canvas = { width: 1400, height: 900 }
  const rack = { left: 340, right: 1040, top: 790 }

  it('水平居中于手牌一排，底边悬在手牌上沿上方 10px', () => {
    const camera = cameraFor(canvas.width, canvas.height)
    const world = ownWinTileWorldPosition(camera, rack, canvas)
    expect(world).not.toBeNull()
    expect(world!.y).toBeCloseTo(OWN_WIN_TILE_PLANE_Y, 6)

    const centerPx = pixelOf(camera, world!.x, world!.y, world!.z, canvas.width, canvas.height)
    const topPx = pixelOf(camera, world!.x, world!.y, world!.z - TABLE_TILE_LENGTH, canvas.width, canvas.height)
    const halfHeight = Math.abs(centerPx.y - topPx.y) / 2
    expect(centerPx.x).toBeCloseTo((rack.left + rack.right) / 2, 3)
    // 牌底边 = 牌心下方半个牌高，应贴着手牌上沿留 10px 间距。
    expect(Math.abs(centerPx.y + halfHeight - (rack.top - 10))).toBeLessThan(2)
  })

  it('落点在近侧牌墙之外，不会压在牌山上', () => {
    const camera = cameraFor(canvas.width, canvas.height)
    const world = ownWinTileWorldPosition(camera, rack, canvas)!
    expect(world.z - TABLE_TILE_LENGTH / 2).toBeGreaterThan(5.17 + TABLE_TILE_LENGTH / 2)
  })

  it('手牌带副露左移时跟着手牌中心走', () => {
    const camera = cameraFor(canvas.width, canvas.height)
    const centered = ownWinTileWorldPosition(camera, rack, canvas)!
    const shifted = ownWinTileWorldPosition(camera, { ...rack, left: 180, right: 720 }, canvas)!
    expect(shifted.x).toBeLessThan(centered.x - .5)
    const shiftedCenterPx = pixelOf(camera, shifted.x, shifted.y, shifted.z, canvas.width, canvas.height)
    expect(shiftedCenterPx.x).toBeCloseTo((180 + 720) / 2, 3)
  })

  it('手牌区缺失时返回 null，调用方回退静态胡牌位', () => {
    const camera = cameraFor(canvas.width, canvas.height)
    expect(ownWinTileWorldPosition(camera, { left: 0, right: 0, top: 790 }, canvas)).toBeNull()
  })
})

describe('其余三家胡牌张落点（各自摊开手牌正上方居中）', () => {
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
