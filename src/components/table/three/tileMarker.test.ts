import { describe, expect, it } from 'vitest'
import type { TileType } from '../../../game/core/contracts/types'
import { tileMarkerFor } from './tileMarker'

describe('3D tile markers', () => {
  it('marks white as 精 when white itself is a joker (white flipped jing)', () => {
    // 白板翻精：白板同时在精集合（[白板, 红中]）与替身集合 → 标精（可替代任意牌）
    expect(tileMarkerFor('white', ['white', 'red'], ['white'])).toBe('joker')
  })

  it('marks white as 精 when the flipped tile is green (jing = [green, white])', () => {
    // 发财翻精：同序下一张是白板 → 白板也是精（可替代任意牌）
    expect(tileMarkerFor('white', ['green', 'white'], ['white'])).toBe('joker')
    expect(tileMarkerFor('green', ['green', 'white'], ['white'])).toBe('joker')
  })

  it('marks white as 替 when listed only as the legacy substitute tile', () => {
    // 翻到非白板（如 3 万）：白板只是替身，只能替代精牌面 → 标替
    expect(tileMarkerFor('white', [], ['white'])).toBe('wildcard')
    expect(tileMarkerFor('white', ['m3', 'm4'], ['white'])).toBe('wildcard')
  })

  it('marks white as 癞 when it is the guangma white-joker (joker only)', () => {
    expect(tileMarkerFor('white', ['white'], [])).toBe('laizi')
  })

  it('does not mark white when it is not a joker or substitute', () => {
    expect(tileMarkerFor('white', [], [])).toBe(false)
  })

  it('keeps configured precision tiles marked as 精', () => {
    expect(tileMarkerFor('m5', ['m5'], ['white'])).toBe('joker')
  })

  it('does not mark an ordinary tile', () => {
    expect(tileMarkerFor('m5', [], ['white'])).toBe(false)
  })

  it('marks 正精/副精 when joker rank distinction is enabled (吉安推精)', () => {
    const jokers: TileType[] = ['m2', 'm3']
    expect(tileMarkerFor('m2', jokers, [], true)).toBe('jokerMain')
    expect(tileMarkerFor('m3', jokers, [], true)).toBe('jokerVice')
    expect(tileMarkerFor('m5', jokers, [], true)).toBe(false)
    // 不开启时保持原有「精」标记
    expect(tileMarkerFor('m2', jokers, [], false)).toBe('joker')
    expect(tileMarkerFor('m3', jokers, [], false)).toBe('joker')
  })

  it('marks white as 副精 when white is the vice joker in 推精 (no white substitute)', () => {
    // 推精翻发财：正精=红中、副精=白板；推精没有白板替身（wildcardTiles=[]）
    expect(tileMarkerFor('white', ['red', 'white'], [], true)).toBe('jokerVice')
    expect(tileMarkerFor('red', ['red', 'white'], [], true)).toBe('jokerMain')
  })
})
