import { TABLE_TILE_LENGTH } from '../../../game/core/presentation/tableLiftSlots'
import { wallStackSlot } from '../../../game/core/rules/wallLayout'

/** 胡牌张在桌面平面上的高度（与 seatTableLayout(...).win.y 一致）。 */
export const OWN_WIN_TILE_PLANE_Y = .31
/**
 * 胡牌张与近侧 17 墩牌墙前缘之间保留的桌面间隙（世界单位）。
 * 胡牌张统一落在近侧牌墙（牌墙环南侧，z 最大的一条）正上方居中，牌面朝本家，
 * 处于牌河与牌墙之间的空带；不再跟随底部 2D 手牌架的高度浮动
 * （矮窗口下手牌架会上移压住牌墙），也不再按各自手牌排分散到三家面前。
 */
const WIN_TILE_WALL_GAP = .63
/** 展示层叠加的牌层 z 偏移（与 MahjongTable3D 的 TILE_LAYER_Z 一致）。 */
const TILE_LAYER_Z = -1

export interface WinTileLayout {
  x: number
  y: number
  z: number
  rotation: number
}

/**
 * 胡牌张落点：近侧 17 墩牌墙正上方居中（屏幕下方红框位置），牌面朝本家。
 * 无论哪一家胡牌（0 本家、1-3 其他三家 AI），胡牌张都放在这里，方便本家看清和牌。
 * 返回牌层坐标（z 未叠加 TILE_LAYER_Z，由 winEffectPresenter 统一叠加）。
 */
export function winTileLayoutFor(_winnerIndex: number): WinTileLayout {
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
