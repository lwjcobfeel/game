import type { TileType } from '../../core/contracts/types'
import { TILE_TYPES } from '../../core/rules/tiles'
import { matchingCount, naturalWaitingTiles } from './jiananRules'

export type ProjectedKongKind = 'discard-gang' | 'concealed-kong'

export interface KongProjectionInput {
  kind: ProjectedKongKind
  hand: TileType[]
  exposedMelds: number
  jokers: TileType[]
  tile?: TileType
  visibleTiles?: TileType[]
}

export interface KongProjection {
  legal: boolean
  postKongHand: TileType[]
  waits: TileType[]
  drawableTiles: TileType[]
  guaranteedKongBloom: boolean
}

function removeCopies(hand: TileType[], tile: TileType, amount: number): TileType[] | null {
  const result = [...hand]
  for (let index = 0; index < amount; index += 1) {
    const at = result.indexOf(tile)
    if (at < 0) return null
    result.splice(at, 1)
  }
  return result
}

function postKongHand(input: KongProjectionInput): TileType[] | null {
  if (input.kind === 'discard-gang') {
    return input.tile ? removeCopies(input.hand, input.tile, 3) : null
  }
  if (input.kind === 'concealed-kong') {
    return input.tile ? removeCopies(input.hand, input.tile, 4) : null
  }
  return null
}

export function projectKongBloom(input: KongProjectionInput): KongProjection {
  const postHand = postKongHand(input)
  if (!postHand) return { legal: false, postKongHand: [], waits: [], drawableTiles: [], guaranteedKongBloom: false }
  // 精当万能牌用不能胡（只有封顶放行例外，不在这里预测）；杠后听口按精的牌面自然算。
  const waits = naturalWaitingTiles(postHand, input.exposedMelds + 1, input.jokers, [])
  const visible = input.visibleTiles ?? []
  const drawableTiles = TILE_TYPES.filter((tile) => 4 - matchingCount(visible, tile) > 0)
  const waitSet = new Set(waits)
  return {
    legal: true,
    postKongHand: postHand,
    waits,
    drawableTiles,
    guaranteedKongBloom: drawableTiles.length > 0 && drawableTiles.every((tile) => waitSet.has(tile)),
  }
}

/** 当前摸牌态是否存在一个合法弃牌可进入听牌（精按自然牌面算，可弃精）。 */
export function hasReadyDiscard(hand: TileType[], exposedMelds: number, jokers: TileType[]): boolean {
  return hand.some((_, index) => {
    const after = hand.filter((_, candidateIndex) => candidateIndex !== index)
    return naturalWaitingTiles(after, exposedMelds, jokers, []).length > 0
  })
}
