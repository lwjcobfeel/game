import { describe, expect, it } from 'vitest'
import type { PlayStyleTuning } from '../../shared/ai/playStyle'
import { AI_ARCHETYPE_LABELS, archetypeFromStyle, archetypeIntentBias } from './aiArchetype'

const BASE: PlayStyleTuning = { floatScale: 1, dangerScale: 1, efficiencyScale: 1, valueScale: 1, claimBias: 0 }

describe('角色行为原型', () => {
  it('中性牌风归为均衡型，不额外偏移意图', () => {
    expect(archetypeFromStyle(null)).toBe('balanced')
    expect(archetypeFromStyle(BASE)).toBe('balanced')
    expect(archetypeIntentBias('balanced')).toEqual({ speed: 0, value: 0, defense: 0, openness: 0, patience: 0 })
  })

  it('不同牌风极值能区分出快攻/做牌/防守/副露/博精原型', () => {
    expect(archetypeFromStyle({ ...BASE, efficiencyScale: 1.4 })).toBe('speed')
    expect(archetypeFromStyle({ ...BASE, valueScale: 1.4, efficiencyScale: 0.9 })).toBe('builder')
    expect(archetypeFromStyle({ ...BASE, dangerScale: 1.4, claimBias: 8 })).toBe('defender')
    expect(archetypeFromStyle({ ...BASE, claimBias: -16, dangerScale: 0.9 })).toBe('caller')
    expect(archetypeFromStyle({ ...BASE, floatScale: 1.4 })).toBe('gambler')
  })

  it('原型中文标签齐全，意图偏移方向符合直觉', () => {
    for (const label of Object.values(AI_ARCHETYPE_LABELS)) expect(label.length).toBeGreaterThan(0)
    expect(archetypeIntentBias('speed').speed).toBeGreaterThan(0)
    expect(archetypeIntentBias('builder').value).toBeGreaterThan(0)
    expect(archetypeIntentBias('defender').defense).toBeGreaterThan(0)
    expect(archetypeIntentBias('caller').openness).toBeGreaterThan(0)
    expect(archetypeIntentBias('gambler').value).toBeGreaterThan(0)
  })
})
