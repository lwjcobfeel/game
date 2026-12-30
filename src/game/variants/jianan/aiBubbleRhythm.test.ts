import { describe, expect, it } from 'vitest'
import { composeThought, type ThoughtFacts } from './aiThought'

function facts(overrides: Partial<ThoughtFacts> = {}): ThoughtFacts {
  return {
    action: 'discard',
    plan: 'quick',
    ready: false,
    shanten: 2,
    waitKinds: 0,
    threat: 0,
    danger: 0,
    candidates: 5,
    topGap: 8,
    changedBy: null,
    wallCount: 50,
    baseDelay: 0,
    rand: () => 0,
    ...overrides,
  }
}

describe('气泡节奏（full / key / off）', () => {
  it('key 模式压掉普通碎碎念，但关键节点仍开口', () => {
    expect(composeThought(facts({ shanten: 3, bubbleMode: 'key' })).text).toBe('')
    expect(composeThought(facts({ shanten: 1, bubbleMode: 'key' })).text).toBe('')
    expect(composeThought(facts({ changedBy: 'mix', bubbleMode: 'key' })).text).toBe('')
    expect(composeThought(facts({ changedBy: 'mistake', bubbleMode: 'key' })).text).toBe('')
    // key 模式不把「做大牌」和吃当成需要单独冒泡的转折点
    expect(composeThought(facts({ changedBy: 'big', bubbleMode: 'key' })).text).toBe('')
    expect(composeThought(facts({ action: 'chi', bubbleMode: 'key' })).text).toBe('')
    expect(composeThought(facts({ action: 'peng', bubbleMode: 'key' })).text).toContain('碰')

    expect(composeThought(facts({ ready: true, shanten: 0, bubbleMode: 'key' })).text).toContain('听牌')
    expect(composeThought(facts({ danger: 8, bubbleMode: 'key' })).text).toContain('悬')
    expect(composeThought(facts({ changedBy: 'guard', plan: 'guard', threat: 0.8, bubbleMode: 'key' })).text).toContain('忍')
    expect(composeThought(facts({ threat: 0.7, bubbleMode: 'key' })).text).toContain('心眼')
    // 威胁不高时不再泛泛提醒
    expect(composeThought(facts({ threat: 0.5, bubbleMode: 'key' })).text).toBe('')
  })

  it('full 模式保持原有碎碎念；off 模式连胡牌也不出声', () => {
    expect(composeThought(facts({ shanten: 1, bubbleMode: 'full' })).text).toBeTruthy()
    expect(composeThought(facts({ shanten: 1 })).text).toBeTruthy()
    expect(composeThought(facts({ bubbleMode: 'off', ready: true, shanten: 0 })).text).toBe('')
    expect(composeThought({ ...facts({ bubbleMode: 'off', action: 'win' }), action: 'win' }).text).toBe('')
  })

  it('路线切换才说路线台词，并带上对应路线语义与语气', () => {
    const flush = composeThought(facts({ bubbleMode: 'key', route: 'flush', routeChanged: true }))
    expect(flush.text).toMatch(/一色/)
    expect(flush.tone).toBe('calm')
    const defend = composeThought(facts({ bubbleMode: 'key', route: 'defend', routeChanged: true }))
    expect(defend.text).toMatch(/防|收手|别点炮/)
    expect(defend.tone).toBe('alert')
    // 没换路线时不会凭空说换路线
    expect(composeThought(facts({ bubbleMode: 'key', route: 'flush', routeChanged: false })).text).toBe('')
  })
})
