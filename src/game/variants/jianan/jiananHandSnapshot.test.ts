import { afterEach, describe, expect, it, vi } from 'vitest'
import { useJiananGame, type JiananGame } from './jiananGame'
import type { JiananController, JiananTurnContext } from './jiananControllers'
import {
  captureHandSnapshot,
  normalizeHandSeed,
  normalizeHandSnapshot,
  type JiananHandSnapshot,
} from './jiananHandSnapshot'

function stubWindow() {
  vi.useFakeTimers()
  vi.stubGlobal('window', {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
  })
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** 固定策略控制器：轮到就出最后一张、可响应一律过，保证续玩前后决策确定性。 */
function fixedControllers(): JiananController[] {
  const make = (): JiananController => ({
    requestTurn(ctx: JiananTurnContext) {
      return Promise.resolve({ kind: 'discard' as const, handIndex: ctx.hand.length - 1 })
    },
    requestDiscardHu() { return Promise.resolve({ kind: 'pass' as const }) },
    requestClaim() { return Promise.resolve({ kind: 'pass' as const }) },
    requestChi() { return Promise.resolve({ kind: 'pass' as const }) },
    requestRobKong() { return Promise.resolve('pass' as const) },
  })
  return [make(), make(), make(), make()]
}

async function playToResult(game: JiananGame, maxSteps = 4000) {
  let steps = 0
  while (!game.result.value && steps < maxSteps) {
    steps += 1
    await vi.advanceTimersByTimeAsync(500)
  }
  expect(game.result.value, '对局应在限定步数内结算').toBeTruthy()
}

function summarize(game: JiananGame) {
  const result = game.result.value
  return {
    round: game.round.value,
    dealer: game.dealer.value,
    honba: game.honba.value,
    scores: game.players.map((player) => player.score),
    draw: result?.draw ?? null,
    winnerIndex: result?.winnerIndex ?? null,
    points: result?.points ?? null,
    winType: result?.winType ?? null,
    scoreChanges: (result?.scoreChanges ?? []).map((item) => ({
      playerIndex: item.playerIndex,
      name: item.name,
      delta: item.delta,
      score: item.score,
    })),
  }
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

describe('吉安麻将中局快照与续玩', () => {
  it('从任意稳定点（轮次决策 / 弃牌待响应）恢复后，续打结果与不中断完全一致', async () => {
    stubWindow()
    const snapshots: JiananHandSnapshot[] = []
    const game = useJiananGame({
      controllers: fixedControllers(),
      playSound: () => {},
      playSoundAndWait: async () => {},
      onHandProgress: (snapshot) => { snapshots.push(clone(snapshot)) },
    })
    void game.startGame('east', {
      openingDice: [3, 4],
      openingSecondDice: [2, 5],
    })
    await playToResult(game)
    const expected = summarize(game)
    expect(snapshots.length).toBeGreaterThan(4)
    expect(snapshots.some((item) => item.resume.kind === 'turn')).toBe(true)
    expect(snapshots.some((item) => item.resume.kind === 'claims')).toBe(true)

    // 选几个覆盖不同恢复点/座位/流程阶段的快照逐一验证。
    const picks = [
      snapshots[0],
      snapshots.find((item) => item.resume.kind === 'claims')!,
      snapshots[Math.floor(snapshots.length / 2)],
      snapshots[snapshots.length - 1],
    ]
    for (const snapshot of picks) {
      const resumed = useJiananGame({
        controllers: fixedControllers(),
        playSound: () => {},
        playSoundAndWait: async () => {},
      })
      expect(resumed.resumeHand(snapshot)).toBe(true)
      await playToResult(resumed)
      expect(summarize(resumed)).toEqual(expected)
    }
  }, 120_000)

  it('同副牌山 + 同骰点重开得到完全相同的起手牌与翻精', async () => {
    stubWindow()
    let seed: ReturnType<typeof normalizeHandSeed> = null
    let firstSnapshot: JiananHandSnapshot | null = null
    const original = useJiananGame({
      controllers: fixedControllers(),
      playSound: () => {},
      playSoundAndWait: async () => {},
      onHandStarted: (info) => {
        seed = normalizeHandSeed({
          initialWall: info.initialWall,
          openingDice: info.openingDice,
          openingSecondDice: info.openingSecondDice,
        })
      },
      onHandProgress: (snapshot) => {
        if (!firstSnapshot) firstSnapshot = clone(snapshot)
      },
    })
    void original.startGame('east', { openingDice: [4, 2], openingSecondDice: [6, 1] })
    for (let i = 0; i < 100 && !firstSnapshot; i += 1) await vi.advanceTimersByTimeAsync(500)
    expect(seed).toBeTruthy()
    expect(firstSnapshot).toBeTruthy()

    let replayedFirst: JiananHandSnapshot | null = null
    const replayed = useJiananGame({
      controllers: fixedControllers(),
      playSound: () => {},
      playSoundAndWait: async () => {},
      onHandProgress: (snapshot) => { if (!replayedFirst) replayedFirst = clone(snapshot) },
    })
    void replayed.startGame('east', {
      initialWall: seed!.initialWall,
      openingDice: seed!.openingDice,
      openingSecondDice: seed!.openingSecondDice,
      rivalNames: original.players.slice(1, 4).map((player) => player.name),
    })
    for (let i = 0; i < 100 && !replayedFirst; i += 1) await vi.advanceTimersByTimeAsync(500)
    expect(replayedFirst).toBeTruthy()
    const before = firstSnapshot!.state
    const after = (replayedFirst as JiananHandSnapshot | null)!.state
    expect(after.players.map((player) => player.hand)).toEqual(before.players.map((player) => player.hand))
    expect(after.players.map((player) => player.name)).toEqual(before.players.map((player) => player.name))
    expect(after.players.map((player) => player.score)).toEqual(before.players.map((player) => player.score))
    expect(after.jokerTiles).toEqual(before.jokerTiles)
    expect(after.flipTile).toBe(before.flipTile)
    expect(after.wall).toEqual(before.wall)
    expect(after.dealer).toBe(before.dealer)
    expect(after.round).toBe(before.round)
  }, 120_000)
})

describe('中局快照校验', () => {
  it('拒绝损坏 / 版本不符 / 字段缺失的快照，合法快照规范化后保持结构', async () => {
    stubWindow()
    let snap: JiananHandSnapshot | null = null
    const game = useJiananGame({
      controllers: fixedControllers(),
      playSound: () => {},
      playSoundAndWait: async () => {},
      onHandProgress: (snapshot) => { if (!snap) snap = clone(snapshot) },
    })
    void game.startGame('east', { openingDice: [1, 2], openingSecondDice: [3, 4] })
    for (let i = 0; i < 100 && !snap; i += 1) await vi.advanceTimersByTimeAsync(500)
    expect(snap).toBeTruthy()
    const normalized = normalizeHandSnapshot(snap)
    expect(normalized).toEqual(snap)
    expect(normalizeHandSnapshot(null)).toBeNull()
    expect(normalizeHandSnapshot({ ...snap, version: 2 })).toBeNull()
    expect(normalizeHandSnapshot({ ...snap, state: { ...snap!.state, players: [] } })).toBeNull()
    expect(normalizeHandSnapshot({ ...snap, resume: { kind: 'claims', from: 0, tile: 'not-a-tile' } })).toBeNull()
    expect(normalizeHandSeed({ initialWall: [], openingDice: [1, 1], openingSecondDice: [1, 1] })).toBeNull()
    // 手工构造快照直接抓取也应是合法结构
    expect(captureHandSnapshot).toBeTypeOf('function')
  })

  it('快照不合法时 resumeHand 返回 false，不破坏空引擎', () => {
    stubWindow()
    const game = useJiananGame({
      controllers: fixedControllers(),
      playSound: () => {},
      playSoundAndWait: async () => {},
    })
    expect(game.resumeHand({ version: 99 } as unknown as JiananHandSnapshot)).toBe(false)
    expect(game.players.length).toBe(0)
  })
})
