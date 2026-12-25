import type { TileType } from '../../../game/core/contracts/types'

/**
 * 牌面角标类型：
 * - joker：精（通用）
 * - jokerMain / jokerVice：推精玩法下，正精 / 副精（jokerTiles[0] / jokerTiles[1]）
 * - wildcard：替（可代本局精牌的实体牌）
 * - laizi：癞（广麻白板癞子）
 */
export type TileMarker = 'joker' | 'jokerMain' | 'jokerVice' | 'wildcard' | 'laizi' | false

/**
 * Resolve the displayed marker for a face-up tile.
 * 按白板身份区分标记：
 * - 白板翻精（jokerTiles 与 wildcardTiles 都含白板）：白板本身是精 → 'joker'（精）
 * - 吉安麻将替身（仅 wildcardTiles 含白板）：可代本局精牌 → 'wildcard'（替）
 * - 吉安麻将白板癞子（仅 jokerTiles 含白板）：万能牌 → 'laizi'（癞）
 *
 * distinguishJokerRank（吉安推精）：精牌角标按 jokerTiles 顺序区分正/副——
 * jokerTiles[0] → 'jokerMain'（正），jokerTiles[1] → 'jokerVice'（副），其余仍为 'joker'。
 */
export function tileMarkerFor(
  tile: TileType,
  jokerTiles: readonly TileType[] = [],
  wildcardTiles: readonly TileType[] = [],
  distinguishJokerRank = false,
): TileMarker {
  if (distinguishJokerRank) {
    const jokerIndex = jokerTiles.indexOf(tile)
    if (jokerIndex === 0) return 'jokerMain'
    if (jokerIndex === 1) return 'jokerVice'
    if (jokerIndex > 1) return 'joker'
  }
  if (tile === 'white') {
    // 白板翻精时白板同时在精集合与替身集合：按「精」标记（可替代任意牌），
    // 而非替身（此前 wildcard 判定优先，白板翻精被误标为「替」）。
    if (jokerTiles.includes(tile) && wildcardTiles.includes(tile)) return 'joker'
    if (jokerTiles.includes(tile)) return 'laizi'
    if (wildcardTiles.includes(tile)) return 'wildcard'
    return false
  }
  if (jokerTiles.includes(tile)) return 'joker'
  if (wildcardTiles.includes(tile)) return 'wildcard'
  return false
}
