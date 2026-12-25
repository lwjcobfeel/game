import { describe, expect, it } from 'vitest'
import { boJingBadgeFor, claimSourceHint, discardWinSourceTag } from './tableHudHints'

describe('boJingBadgeFor（推精博精倍数徽标）', () => {
  it('未博精时显示未博精，倍率为 1', () => {
    const badge = boJingBadgeFor({ discards: ['m1', 'm2', 'p5'] }, ['east', 'south'], 'jianan-legacy')
    expect(badge).toMatchObject({ mainCount: 0, viceCount: 0, multiplier: 1, active: false, label: '未博精' })
  })

  it('按牌河里留着的正/副精张数连乘（正精×4、副精×2）', () => {
    const badge = boJingBadgeFor({ discards: ['east', 'm1', 'south', 'east'] }, ['east', 'south'], 'jianan-legacy')
    expect(badge).toMatchObject({ mainCount: 2, viceCount: 1, multiplier: 32, active: true, label: '博精 ×32' })
    expect(badge?.detail).toContain('正精 2 张 ×4')
    expect(badge?.detail).toContain('副精 1 张 ×2')
  })

  it('只有副精时 ×2', () => {
    expect(boJingBadgeFor({ discards: ['south'] }, ['east', 'south'], 'jianan-legacy')).toMatchObject({ multiplier: 2, label: '博精 ×2' })
  })

  it('其它规则集或无精牌时不显示', () => {
    expect(boJingBadgeFor({ discards: ['east'] }, ['east', 'south'], 'unknown-ruleset')).toBeNull()
    expect(boJingBadgeFor({ discards: ['east'] }, [], 'jianan-legacy')).toBeNull()
    expect(boJingBadgeFor(null, ['east', 'south'], 'jianan-legacy')).toBeNull()
  })
})

describe('claimSourceHint（提示时标明哪家打出什么牌）', () => {
  const players = [{ name: '吉州薄酥' }, { name: '青原土鸡' }, { name: '吉水腐竹' }, { name: '永丰霉鱼' }]

  it('碰/吃/杠/抢杠提示返回座位称呼、玩家名与牌面', () => {
    expect(claimSourceHint({ type: 'claim', tile: 'm5', from: 3 }, players)).toEqual({
      from: 3, tile: 'm5', seatLabel: '上家', playerName: '永丰霉鱼',
    })
    expect(claimSourceHint({ type: 'rob', tile: 'p9', from: 2 }, players)?.seatLabel).toBe('对家')
    expect(claimSourceHint({ type: 'response', tile: 'red', from: 1 }, players)?.seatLabel).toBe('下家')
  })

  it('非响应类提示或无效来源不显示', () => {
    expect(claimSourceHint(null, players)).toBeNull()
    expect(claimSourceHint({ type: 'claim', tile: 'm5', from: 0 }, players)).toBeNull()
    expect(claimSourceHint({ type: 'claim', tile: 'm5' }, players)).toBeNull()
    expect(claimSourceHint({ type: 'turn', tile: 'm5', from: 2 }, players)).toBeNull()
  })
})

describe('discardWinSourceTag（点炮动画：哪家点的炮）', () => {
  const players = [{ name: '吉州薄酥' }, { name: '青原土鸡' }, { name: '吉水腐竹' }, { name: '永丰霉鱼' }]

  it('点炮胡返回点炮者座位、称呼、玩家名与炮牌', () => {
    expect(discardWinSourceTag({ type: 'discard-win', actorIndex: 1, sourceIndex: 3, tile: 'm5' }, players)).toEqual({
      from: 3, to: 1, tile: 'm5', label: '点炮', name: '永丰霉鱼', relation: '上家',
    })
    expect(discardWinSourceTag({ type: 'discard-win', actorIndex: 2, sourceIndex: 0, tile: 'red' }, players))
      .toMatchObject({ from: 0, label: '点炮', relation: '你', name: '' })
  })

  it('抢杠胡使用「被抢杠」文案，来源仍是出铳座位', () => {
    expect(discardWinSourceTag({ type: 'robbed-kong-win', actorIndex: 0, sourceIndex: 2, tile: 'p9' }, players))
      .toMatchObject({ from: 2, to: 0, label: '被抢杠', relation: '对家', name: '吉水腐竹' })
  })

  it('自摸、来源无效或与赢家同座不显示', () => {
    expect(discardWinSourceTag({ type: 'self-draw', actorIndex: 1, sourceIndex: null, tile: 'm5' }, players)).toBeNull()
    expect(discardWinSourceTag({ type: 'peng', actorIndex: 1, sourceIndex: 2, tile: 'm5' }, players)).toBeNull()
    expect(discardWinSourceTag({ type: 'discard-win', actorIndex: 1, sourceIndex: null, tile: 'm5' }, players)).toBeNull()
    expect(discardWinSourceTag({ type: 'discard-win', actorIndex: 1, sourceIndex: 1, tile: 'm5' }, players)).toBeNull()
    expect(discardWinSourceTag({ type: 'discard-win', actorIndex: 1, sourceIndex: 4, tile: 'm5' }, players)).toBeNull()
    expect(discardWinSourceTag(null, players)).toBeNull()
  })
})
