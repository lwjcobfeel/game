import { describe, expect, it } from 'vitest'
import type { TileType } from '../../core/contracts/types'
import { opponentThreat, type OpponentView } from './aiRead'
import {
  opponentMemoryDanger,
  opponentMemoryLiveDiscount,
  updateOpponentMemory,
  type OpponentMemoryState,
} from './aiHandSession'
import { evaluateHandRoutes } from './aiRoutePlan'

function memoryWith(options: { focusSuit?: 'm' | 'p' | 's' | null; conf?: number; boJing?: number; threat?: number } = {}): OpponentMemoryState {
  const note = {
    discardsSeen: 6,
    meldsSeen: 2,
    threat: options.threat ?? 0.5,
    tenpaiTell: 0.3,
    focusSuit: options.focusSuit ?? null,
    focusConfidence: options.conf ?? 0,
    boJing: options.boJing ?? 1,
  }
  return { seats: [note, { ...note, focusSuit: null, focusConfidence: 0, boJing: 1, threat: 0.1 }, { ...note, focusSuit: null, focusConfidence: 0, boJing: 1, threat: 0.1 }] }
}

const FLUSH_HAND: TileType[] = [
  'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9', 'm9', 'm2', 'p1', 's1', 'east',
]

describe('对手记忆用于攻防判断', () => {
  it('对手明确做某门花色时，打那门花色更危险；对手已博精时整体更危险', () => {
    const memory = memoryWith({ focusSuit: 'm', conf: 0.8 })
    expect(opponentMemoryDanger('m5', memory)).toBeGreaterThan(opponentMemoryDanger('p5', memory))
    expect(opponentMemoryDanger('p5', memory)).toBeGreaterThan(0)
    // 精牌不当作普通牌评估
    expect(opponentMemoryDanger('m5', memory, ['m5'])).toBe(0)
    // 记忆权重 0 时不生效（可用于对照/关闭）
    expect(opponentMemoryDanger('m5', memory, [], 0)).toBe(0)

    const quiet = memoryWith({ focusSuit: null, conf: 0, boJing: 1, threat: 0 })
    const rich = memoryWith({ focusSuit: null, conf: 0, boJing: 16, threat: 0 })
    expect(opponentMemoryDanger('p5', rich)).toBeGreaterThan(opponentMemoryDanger('p5', quiet))
  })

  it('对手囤着某门花色时，听那门花色的活张价值被折扣', () => {
    const memory = memoryWith({ focusSuit: 'm', conf: 0.8 })
    expect(opponentMemoryLiveDiscount(['m3', 'm6'], memory)).toBeGreaterThan(0)
    expect(opponentMemoryLiveDiscount(['p3', 'p6'], memory)).toBe(0)
    expect(opponentMemoryLiveDiscount(['m3', 'p6'], memory)).toBeGreaterThan(0)
    expect(opponentMemoryLiveDiscount(['m3', 'p6'], memory, [], 0)).toBe(0)
  })

  it('对手也在做同一门花色时，染手路线评分下调；对手博精时防守路线更值钱', () => {
    const base = {
      hand: FLUSH_HAND,
      exposedMelds: 0,
      jokers: [] as TileType[],
      ready: false,
      shanten: 2,
      wallCount: 60,
      threat: 0.1,
      style: null,
      useArchetype: false,
    }
    const plain = evaluateHandRoutes(base)
    const contested = evaluateHandRoutes({ ...base, memory: memoryWith({ focusSuit: 'm', conf: 0.9, threat: 0.1 }) })
    expect(contested.scores.flush).toBeLessThan(plain.scores.flush)

    const defendBase = { ...base, shanten: 3, wallCount: 40, threat: 0.45 }
    const noEnemyBojing = evaluateHandRoutes({ ...defendBase, memory: memoryWith({ focusSuit: null, boJing: 1, threat: 0 }) })
    const enemyBojing = evaluateHandRoutes({ ...defendBase, memory: memoryWith({ focusSuit: null, boJing: 16, threat: 0 }) })
    expect(enemyBojing.scores.defend).toBeGreaterThan(noEnemyBojing.scores.defend)
  })

  it('memoryWeight=0 时对手记忆不跨回合保留，行为等同只看当前快照', () => {
    const firstOpponents: OpponentView[] = [
      { discards: ['m1', 'm2', 'm3', 's1', 's2', 's3'], melds: [] },
      { discards: [], melds: [] },
      { discards: [], melds: [] },
    ]
    const secondOpponents: OpponentView[] = [
      { discards: ['m1', 'm2', 'm3', 's1', 's2', 's3', 'p1', 'p2', 'p3', 'm4'], melds: [] },
      { discards: ['east', 'south', 'west'], melds: [] },
      { discards: [], melds: [] },
    ]
    const first = updateOpponentMemory(null, firstOpponents, [], 40)
    expect(first.state.seats[0].focusConfidence).toBeGreaterThan(0.3)
    const forgotten = updateOpponentMemory(first.state, secondOpponents, [], 32, 0)
    const fresh = updateOpponentMemory(null, secondOpponents, [], 32, 0)
    expect(forgotten.state).toEqual(fresh.state)
    const expectedWorst = Math.max(
      ...fresh.state.seats.map((note) => Math.min(1, note.threat + note.tenpaiTell)),
    )
    expect(forgotten.threat).toBeCloseTo(expectedWorst, 5)
    // 记忆权重 0 时威胁不应超过本回合快照的对手威胁
    expect(forgotten.state.seats[0].threat).toBeCloseTo(opponentThreat(secondOpponents[0], 32), 5)
  })
})
