import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { ActionPrompt } from '../../core/contracts/gamePort'
import type { TileType } from '../../core/contracts/types'
import { JiananAiController, JiananHumanController } from './jiananControllers'
import { JIANAN_RULESET } from './jiananRules'

function createHumanController() {
  const actionPrompt = ref<ActionPrompt | null>(null)
  const canHu = ref(false)
  const controller = new JiananHumanController({
    isTurn: ref(false),
    canHu,
    canKong: ref<TileType[]>([]),
    actionPrompt,
    selectedIndex: ref(-1),
    drawnThisTurn: ref(false),
    turnSeconds: ref(0),
    activateTurn: vi.fn(),
    activateHu: vi.fn(),
    activateClaim: vi.fn(),
    activateChi: vi.fn(),
    activateRobKong: vi.fn(),
    deactivate: vi.fn(),
  })
  return { controller, actionPrompt, canHu }
}

describe('吉安麻将组合响应', () => {
  it('同一张弃牌可胡、碰、杠、吃时一次暴露全部选项', async () => {
    const { controller, actionPrompt } = createHumanController()
    const chiOptions = [
      { kind: 'sequence' as const, tiles: ['m3', 'm4', 'm5'] as TileType[] },
      { kind: 'sequence' as const, tiles: ['m4', 'm5', 'm6'] as TileType[] },
    ]
    const response = controller.requestDiscardHu({
      hand: [], exposedMelds: 0, tile: 'm5', from: 3, dihu: false, jokers: [],
      canPeng: true, canGang: true, chiOptions,
    })

    expect(actionPrompt.value).toEqual({
      type: 'response', tile: 'm5', from: 3,
      canHu: true, canPeng: true, canGang: true, chiOptions,
    })
    controller.resolveHu({ kind: 'chi', meld: chiOptions[1] })
    await expect(response).resolves.toEqual({ kind: 'chi', meld: chiOptions[1] })
  })

  it('带精自摸因封顶放行：ctx.jokerSelfDrawCap 为真时显示可胡，否则不显示', async () => {
    // 七星十三烂（4 番）用副精 m3 当万能牌补（带精非德国）。
    const hand: TileType[] = [
      'east', 'south', 'west', 'north', 'red', 'green', 'white',
      'm1', 'm3', 'm7', 'p2', 'p5', 'p8', 's1',
    ]
    const baseCtx = {
      hand, melds: [], exposedMelds: 0, kongBloom: false, skipDraw: false, isDealer: false,
      jokers: ['m2', 'm3'] as TileType[], jokerSubstitutes: [] as TileType[],
      selfDiscards: ['m2', 'm2', 'm3'] as TileType[], ruleset: JIANAN_RULESET,
    }
    const allowed = createHumanController()
    const allowedTurn = allowed.controller.requestTurn({ ...baseCtx, jokerSelfDrawCap: true })
    expect(allowed.canHu.value).toBe(true)
    allowed.controller.resolveWin()
    await expect(allowedTurn).resolves.toEqual({ kind: 'win' })

    const rejected = createHumanController()
    const rejectedTurn = rejected.controller.requestTurn({ ...baseCtx })
    expect(rejected.canHu.value).toBe(false)
    rejected.controller.resolveDiscard(0)
    await expect(rejectedTurn).resolves.toEqual({ kind: 'discard', handIndex: 0 })
  })
})

describe('AI 控制器胡牌资格兜底（不依赖回合层）', () => {
  const createAi = () => new JiananAiController({ turn: 0, afterKong: 0, claim: 0 }, (fn) => fn())
  const jokers: TileType[] = ['white', 'red']
  // 三组面子 + m7m8m9 + 单骑 east；无精手牌，胡 east 为平胡 1 番。
  const readyHand: TileType[] = [
    'm1', 'm2', 'm3', 'p1', 'p2', 'p3', 's1', 's2', 's3', 'm7', 'm8', 'm9', 'east',
  ]
  const baseHu = {
    hand: readyHand,
    exposedMelds: 0,
    tile: 'east' as TileType,
    from: 1,
    dihu: false,
    jokers,
    jokerSubstitutes: [] as TileType[],
    canPeng: false,
    canGang: false,
    chiOptions: [],
    ruleset: JIANAN_RULESET,
  }

  it('点炮胡：没有博精必须过，有博精且手牌与副露无精才胡', async () => {
    const ai = createAi()
    await expect(ai.requestDiscardHu({ ...baseHu, selfDiscards: [] })).resolves.toEqual({ kind: 'pass' })
    await expect(ai.requestDiscardHu({ ...baseHu, selfDiscards: ['m9'] })).resolves.toEqual({ kind: 'pass' })
    await expect(ai.requestDiscardHu({ ...baseHu, selfDiscards: ['white'] })).resolves.toEqual({ kind: 'win' })
    // 手牌里还留着精（即使牌形能用精当万能牌凑成胡）→ 只能自摸，不能点炮
    const handWithJoker: TileType[] = [
      'm1', 'm2', 'm3', 'p1', 'p2', 'p3', 's1', 's2', 's3', 'east', 'east', 'm7', 'white',
    ]
    await expect(ai.requestDiscardHu({
      ...baseHu, hand: handWithJoker, tile: 'm8', selfDiscards: ['red'],
    })).resolves.toEqual({ kind: 'pass' })
    // 副露里有精（精被碰/杠出去）同样不能点炮
    const handAfterMeld: TileType[] = [
      'p1', 'p2', 'p3', 's1', 's2', 's3', 'm7', 'm8', 'm9', 'east',
    ]
    await expect(ai.requestDiscardHu({
      ...baseHu,
      hand: handAfterMeld,
      exposedMelds: 1,
      melds: [{ type: 'peng', tile: 'white', from: 0, tiles: ['white', 'white', 'white'] }],
      selfDiscards: ['red'],
    })).resolves.toEqual({ kind: 'pass' })
    // 副露全是普通刻子、手里无精、已博精 → 合法
    await expect(ai.requestDiscardHu({
      ...baseHu,
      hand: handAfterMeld,
      exposedMelds: 1,
      melds: [{ type: 'peng', tile: 'north', from: 0, tiles: ['north', 'north', 'north'] }],
      selfDiscards: ['red'],
    })).resolves.toEqual({ kind: 'win' })
  })

  it('抢杠胡：没有博精必须过，有博精且无精才抢杠', async () => {
    const ai = createAi()
    // 两面听 m1/m4，抢杠 m4 成胡
    const hand: TileType[] = [
      'p1', 'p2', 'p3', 's1', 's2', 's3', 'm6', 'm7', 'm8', 'm2', 'm3', 'east', 'east',
    ]
    const baseRob = {
      hand, exposedMelds: 0, tile: 'm4' as TileType, from: 2, jokers,
      jokerSubstitutes: [] as TileType[], ruleset: JIANAN_RULESET,
    }
    await expect(ai.requestRobKong({ ...baseRob, selfDiscards: [] })).resolves.toBe('pass')
    await expect(ai.requestRobKong({ ...baseRob, selfDiscards: ['white'] })).resolves.toBe('win')
    // 手里有精（即使能胡）不能抢杠
    const handWithJoker: TileType[] = [
      'p1', 'p2', 'p3', 's1', 's2', 's3', 'm2', 'm3', 'm6', 'm7', 'east', 'east', 'white',
    ]
    await expect(ai.requestRobKong({
      ...baseRob, hand: handWithJoker, selfDiscards: ['red'],
    })).resolves.toBe('pass')
  })
})
