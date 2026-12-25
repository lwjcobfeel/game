import { describe, expect, it } from 'vitest'
import type { TileType } from '../../core/contracts/types'
import { TILE_TYPES } from '../../core/rules/tiles'
import { projectKongBloom, type KongProjectionInput } from './kongProjection'

const JOKERS: TileType[] = ['m3', 'm4']
const POST_KONG_ALL_WAIT: TileType[] = [
  'm1', 'm2', 'm3',
  'p1', 'p2', 'p3',
  'red', 'red', 'red',
  'white',
]

function projection(kind: KongProjectionInput['kind']): KongProjectionInput {
  if (kind === 'discard-gang') {
    const hand: TileType[] = [...POST_KONG_ALL_WAIT, 's9', 's9', 's9']
    return { kind, hand, exposedMelds: 0, jokers: JOKERS, tile: 's9', visibleTiles: [...hand, 's9'] }
  }
  const hand: TileType[] = [...POST_KONG_ALL_WAIT, 's9', 's9', 's9', 's9']
  return { kind, hand, exposedMelds: 0, jokers: JOKERS, tile: 's9', visibleTiles: hand }
}

describe('杠后全听投影', () => {
  it.each(['discard-gang', 'concealed-kong'] as const)('%s 移除正确牌组后为 34 种全听', (kind) => {
    const result = projectKongBloom(projection(kind))
    expect(result.legal).toBe(true)
    expect(result.postKongHand).toEqual(POST_KONG_ALL_WAIT)
    expect(result.waits).toHaveLength(TILE_TYPES.length)
    expect(result.guaranteedKongBloom).toBe(true)
  })
})
