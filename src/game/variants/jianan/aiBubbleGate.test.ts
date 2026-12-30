import { describe, expect, it } from 'vitest'
import type { TileType } from '../../core/contracts/types'
import type { AiThought } from './aiThought'
import {
  admitAiBubble,
  createAiBubbleGateState,
  KEY_BUBBLE_MIN_QUIET,
  resetAiBubbleGateState,
} from './aiBubbleGate'
import { JIANAN_RULESET } from './jiananRules'
import { JiananAiController, type JiananTurnContext } from './jiananControllers'

function thought(overrides: Partial<AiThought> = {}): AiThought {
  return {
    text: '说一句',
    tone: 'calm',
    delayMs: 0,
    difficulty: 0.5,
    plan: null,
    action: 'discard',
    ...overrides,
  }
}

/** 走完 n 次「没台词」的本席决策，累计冷却。 */
function quiet(state: ReturnType<typeof createAiBubbleGateState>, n: number) {
  for (let i = 0; i < n; i += 1) admitAiBubble(null, 'key', state)
}

describe('key 模式气泡闸门', () => {
  it('听牌 / 忍一手每局各只说一次；胡 / 杠 / 碰照常出声', () => {
    const state = createAiBubbleGateState()
    expect(admitAiBubble(thought({ event: 'ready', text: '听牌了' }), 'key', state)).toBe(true)
    expect(admitAiBubble(thought({ event: 'ready', text: '听牌了' }), 'key', state)).toBe(false)
    expect(admitAiBubble(thought({ event: 'guard', action: 'discard' }), 'key', state)).toBe(true)
    expect(admitAiBubble(thought({ event: 'guard', action: 'discard' }), 'key', state)).toBe(false)

    expect(admitAiBubble(thought({ event: 'win', action: 'win' }), 'key', state)).toBe(true)
    expect(admitAiBubble(thought({ event: 'win', action: 'win' }), 'key', state)).toBe(true)
    expect(admitAiBubble(thought({ event: 'gang', action: 'gang' }), 'key', state)).toBe(true)
    expect(admitAiBubble(thought({ event: 'peng', action: 'peng' }), 'key', state)).toBe(true)
  })

  it('换路线 / 危险张 / 威胁每局各一次，且两条之间至少隔 KEY_BUBBLE_MIN_QUIET 次本席决策', () => {
    const state = createAiBubbleGateState()
    // 刚开局就出现路线候选：冷却不够，不开口，但也不消耗本局的一次机会
    expect(admitAiBubble(thought({ event: 'route' }), 'key', state)).toBe(false)
    quiet(state, KEY_BUBBLE_MIN_QUIET - 2)
    expect(admitAiBubble(thought({ event: 'route' }), 'key', state)).toBe(true)
    // 紧接着换危险张候选：还在冷却，不开口
    expect(admitAiBubble(thought({ event: 'danger' }), 'key', state)).toBe(false)
    quiet(state, KEY_BUBBLE_MIN_QUIET - 2)
    expect(admitAiBubble(thought({ event: 'danger' }), 'key', state)).toBe(true)
    // 同一局再说路线 / 危险张 → 即使冷却已过也拒绝
    quiet(state, KEY_BUBBLE_MIN_QUIET)
    expect(admitAiBubble(thought({ event: 'route' }), 'key', state)).toBe(false)
    quiet(state, KEY_BUBBLE_MIN_QUIET)
    expect(admitAiBubble(thought({ event: 'danger' }), 'key', state)).toBe(false)
    // 威胁同理只提醒一次
    expect(admitAiBubble(thought({ event: 'threat' }), 'key', state)).toBe(true)
    quiet(state, KEY_BUBBLE_MIN_QUIET)
    expect(admitAiBubble(thought({ event: 'threat' }), 'key', state)).toBe(false)
  })

  it('吃 / 普通碎碎念 / 做大牌在 key 模式不出声；full 放行、off 全静音', () => {
    const state = createAiBubbleGateState()
    expect(admitAiBubble(thought({ event: 'chi', action: 'chi' }), 'key', state)).toBe(false)
    expect(admitAiBubble(thought({ event: 'ordinary' }), 'key', state)).toBe(false)
    expect(admitAiBubble(thought({ event: 'big' }), 'key', state)).toBe(false)
    expect(admitAiBubble(thought({ event: 'ordinary' }), 'full', state)).toBe(true)
    expect(admitAiBubble(thought({ event: 'ordinary' }), 'off', state)).toBe(false)
    // 空台词不显示
    expect(admitAiBubble(thought({ text: '' }), 'full', state)).toBe(false)
  })

  it('换手牌重置后，下一局听牌/路线重新可以说', () => {
    const state = createAiBubbleGateState()
    expect(admitAiBubble(thought({ event: 'ready' }), 'key', state)).toBe(true)
    expect(admitAiBubble(thought({ event: 'ready' }), 'key', state)).toBe(false)
    resetAiBubbleGateState(state)
    expect(admitAiBubble(thought({ event: 'ready' }), 'key', state)).toBe(true)
  })
})

describe('控制器接入 key 节流', () => {
  const TENPAI_HAND: TileType[] = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9', 'p1', 'p2', 'p3', 'p5', 'east']

  function tenpaiCtx(roundId: number): JiananTurnContext {
    return {
      hand: [...TENPAI_HAND],
      melds: [],
      exposedMelds: 0,
      kongBloom: false,
      skipDraw: false,
      isDealer: false,
      jokers: [],
      jokerSubstitutes: [],
      visibleTiles: [...TENPAI_HAND, 'p5'],
      publicTiles: [...TENPAI_HAND],
      wallCount: 20,
      opponents: [],
      selfDiscards: [],
      roundId,
      ruleset: JIANAN_RULESET,
    }
  }

  it('连续多回合听牌只冒一次「听牌」；换手牌后才允许再冒', async () => {
    const published: AiThought[] = []
    const controller = new JiananAiController(
      { turn: 0, afterKong: 0, claim: 0 },
      (fn) => fn(),
      () => null,
      () => null,
      (item) => published.push(item),
      () => ({ strategyV2: true, strategy: { bubbleMode: 'key', exploration: 0, archetype: false } }),
    )
    await controller.requestTurn(tenpaiCtx(1))
    await controller.requestTurn(tenpaiCtx(1))
    await controller.requestTurn(tenpaiCtx(1))
    expect(published.filter((item) => item.text.includes('听牌')).length).toBe(1)

    // 换一手新牌（roundId 变化）后，听牌提醒重新有效
    await controller.requestTurn(tenpaiCtx(2))
    expect(published.filter((item) => item.text.includes('听牌')).length).toBe(2)
  })
})
