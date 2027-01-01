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

describe('杠后听口投影（精按自然牌面）', () => {
  it.each(['discard-gang', 'concealed-kong'] as const)('%s 移除正确牌组后不再把带精万能听口当成杠上开花', (kind) => {
    const result = projectKongBloom(projection(kind))
    expect(result.legal).toBe(true)
    expect(result.postKongHand).toEqual(POST_KONG_ALL_WAIT)
    // 红中三张可拆成三元顺（红中-发财-白板）听发财，或作刻子听白板成对；精 m3/m4 不再当万能牌。
    expect(result.waits).toEqual(['green', 'white'])
    expect(result.waits).not.toHaveLength(TILE_TYPES.length)
    expect(result.guaranteedKongBloom).toBe(false)
  })
})
