import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { winTileLayoutFor, OWN_WIN_TILE_PLANE_Y } from './ownWinTileLayout'
import { DEFAULT_TABLE_SCENE_PROFILE } from './sceneRenderProfile'
import { TABLE_TILE_LENGTH } from '../../../game/core/presentation/tableLiftSlots'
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

describe('胡牌张落点（四家统一放近侧 17 墩牌墙正上方居中）', () => {
  // 展示层会给布局 z 统一叠加牌层偏移（MahjongTable3D 的 TILE_LAYER_Z）。
  const TILE_LAYER_Z = -1

  it('本家与其他三家 AI 胡牌都落在同一位置，牌面均朝本家', () => {
    const own = winTileLayoutFor(0)
    expect(own.x).toBeCloseTo(0, 6)
    expect(own.y).toBeCloseTo(OWN_WIN_TILE_PLANE_Y, 6)
    expect(own.rotation).toBe(0)
    for (const seat of [1, 2, 3]) {
      expect(winTileLayoutFor(seat)).toEqual(own)
    }
  })

  it('落在近侧牌墙靠桌心一侧上方，不与牌墙重叠', () => {
    const layout = winTileLayoutFor(2)
    const worldZ = layout.z + TILE_LAYER_Z
    const wallFront = wallStackSlot(0).z - TABLE_TILE_LENGTH / 2
    const tileNearEdge = worldZ + TABLE_TILE_LENGTH / 2
    expect(tileNearEdge).toBeLessThan(wallFront)
    expect(wallFront - tileNearEdge).toBeGreaterThan(.3)
  })

  it('1920×934 视口下投影在近侧牌墙上方空带中央（截图红框位置）', () => {
    const width = 1920
    const height = 934
    const layout = winTileLayoutFor(1)
    const camera = cameraFor(width, height)
    const center = pixelOf(camera, layout.x, layout.y, layout.z + TILE_LAYER_Z, width, height)
    expect(center.x).toBeCloseTo(width / 2, 0)
    expect(center.y).toBeGreaterThan(580)
    expect(center.y).toBeLessThan(655)
  })
})
