// 吉安麻将对局中途快照：记录每一手/每次出牌后的完整盘面与流程恢复点，
// 中途刷新/退出后可以从同一手牌继续（不能靠退出重开换牌、也不能靠退出无限坐庄）。
import type { GamePhase, LastDiscard } from '../../core/contracts/gamePort'
import type { GamePlayer, MatchType, Meld, TileType } from '../../core/contracts/types'
import { TILE_TYPES } from '../../core/rules/tiles'
import type { FollowDealerSnapshot } from '../../shared/runtime/followDealer'
import type { TurnOptions } from '../../shared/runtime/turnRunner'
import type { JiananGameState } from './jiananState'
import type { TuiJingPassState } from './tuijingRules'

export const HAND_SNAPSHOT_VERSION = 1

const TILE_SET = new Set<string>(TILE_TYPES)
const MAX_SNAPSHOT_TILES = 400

/** 一局发牌种子：同一副牌山 + 同一组骰点可重放出同一局（开局动画期间尚无中局快照时兜底）。 */
export interface SavedHandSeed {
  /** 洗好的 136 张环状牌墙（翻精前）。 */
  initialWall: TileType[]
  openingDice: [number, number]
  openingSecondDice: [number, number]
}

export interface JiananHandPlayerState {
  name: string
  avatar: string
  score: number
  seat: number
  hand: TileType[]
  discards: TileType[]
  melds: Meld[]
  redCount: number
  drawnTileIndex: number
  concealedTileCount?: number
}

export interface JiananHandEngineState {
  round: number
  dealer: number
  honba: number
  matchType: MatchType
  wall: TileType[]
  wallHeadDrawn: number
  currentPlayer: number
  players: JiananHandPlayerState[]
  phase: GamePhase
  lastDiscard: LastDiscard | null
  flipTile: TileType | null
  jokerTiles: TileType[]
  wildcardTiles: TileType[]
  wallBreakIndex: number
  flipStack: number | null
  flipSeat: number | null
  firstDice: [number, number] | null
  secondDice: [number, number] | null
  diceValues: number[]
  diceThrowerIndex: number
  roundFirstDiscard: boolean
  userDrewThisTurn: boolean
}

export type JiananResumePoint =
  | { kind: 'turn'; playerIndex: number; turnOptions: TurnOptions; kongDrawIndex: number }
  | { kind: 'claims'; from: number; tile: TileType }

export interface JiananHandSnapshot {
  version: typeof HAND_SNAPSHOT_VERSION
  state: JiananHandEngineState
  resume: JiananResumePoint
  passStates: TuiJingPassState[]
  passStateRound: number
  followDealer: FollowDealerSnapshot
}

function isTile(value: unknown): value is TileType {
  return typeof value === 'string' && TILE_SET.has(value)
}

function cloneMeld(meld: Meld): Meld {
  const copy: Meld = { type: meld.type, tile: meld.tile, tiles: [...meld.tiles] }
  if (typeof meld.from === 'number') copy.from = meld.from
  if (meld.added !== undefined) copy.added = meld.added
  if (meld.pending !== undefined) copy.pending = meld.pending
  if (meld.windKong !== undefined) copy.windKong = meld.windKong
  return copy
}

function clonePlayerState(player: GamePlayer): JiananHandPlayerState {
  const copy: JiananHandPlayerState = {
    name: player.name,
    avatar: player.avatar,
    score: player.score,
    seat: player.seat,
    hand: [...player.hand],
    discards: [...player.discards],
    melds: player.melds.map(cloneMeld),
    redCount: player.redCount,
    drawnTileIndex: player.drawnTileIndex,
  }
  if (typeof player.concealedTileCount === 'number') copy.concealedTileCount = player.concealedTileCount
  return copy
}

function cloneTurnOptions(options: TurnOptions): TurnOptions {
  const copy: TurnOptions = {}
  if (options.skipDraw) copy.skipDraw = true
  if (options.fromTail) copy.fromTail = true
  if (options.afterClaim) copy.afterClaim = options.afterClaim
  if (options.preDrawn) copy.preDrawn = true
  return copy
}

/** 从实时引擎状态抓取一份可 JSON 保存的快照（纯数据，不带 Vue 代理）。 */
export function captureHandSnapshot(
  state: JiananGameState,
  resume: JiananResumePoint,
  extra: {
    passStates: TuiJingPassState[]
    passStateRound: number
    followDealer: FollowDealerSnapshot
  },
): JiananHandSnapshot {
  const savedResume: JiananResumePoint = resume.kind === 'turn'
    ? {
      kind: 'turn',
      playerIndex: resume.playerIndex,
      turnOptions: cloneTurnOptions(resume.turnOptions),
      kongDrawIndex: resume.kongDrawIndex,
    }
    : { kind: 'claims', from: resume.from, tile: resume.tile }
  const lastDiscard = state.lastDiscard.value
  return {
    version: HAND_SNAPSHOT_VERSION,
    state: {
      round: state.round.value,
      dealer: state.dealer.value,
      honba: state.honba.value,
      matchType: state.matchType.value,
      wall: [...state.wall.value],
      wallHeadDrawn: state.wallHeadDrawn.value,
      currentPlayer: state.currentPlayer.value,
      players: state.players.map(clonePlayerState),
      phase: state.phase.value,
      lastDiscard: lastDiscard ? { ...lastDiscard } : null,
      flipTile: state.flipTile.value,
      jokerTiles: [...state.jokerTiles.value],
      wildcardTiles: [...state.wildcardTiles.value],
      wallBreakIndex: state.wallBreakIndex.value,
      flipStack: state.flipStack.value,
      flipSeat: state.flipSeat.value,
      firstDice: state.firstDice.value ? [...state.firstDice.value] as [number, number] : null,
      secondDice: state.secondDice.value ? [...state.secondDice.value] as [number, number] : null,
      diceValues: [...state.diceValues.value],
      diceThrowerIndex: state.diceThrowerIndex.value,
      roundFirstDiscard: state.roundFirstDiscard.value,
      userDrewThisTurn: state.userDrewThisTurn.value,
    },
    resume: savedResume,
    passStates: [0, 1, 2, 3].map((seat) => {
      const item = extra.passStates[seat]
      return { pengLocked: Boolean(item?.pengLocked), huFloor: typeof item?.huFloor === 'number' ? item.huFloor : null }
    }),
    passStateRound: extra.passStateRound,
    followDealer: {
      started: Boolean(extra.followDealer.started),
      active: Boolean(extra.followDealer.active),
      tile: extra.followDealer.tile ?? null,
      followed: [...extra.followDealer.followed],
    },
  }
}

/** 把快照盘面写回引擎状态（瞬态提示/结算/操作提示重置，由后续恢复点重新触发）。 */
export function applyHandSnapshot(state: JiananGameState, snapshot: JiananHandSnapshot) {
  const saved = snapshot.state
  state.result.value = null
  state.winEffect.value = null
  state.winPresentation.value = null
  state.revealHands.value = false
  state.winningPlayerIndex.value = -1
  state.actionPrompt.value = null
  state.pendingKong.value = null
  state.selectedIndex.value = -1
  state.matchFinished.value = false
  state.announcement.value = null
  state.tableActionEvent.value = null
  state.scoreFlowEvent.value = null
  state.lastDiscardSound.value = null
  state.dealAnimation.value = { playerIndex: -1, count: 0, serial: 0 }
  state.openingStage.value = null

  state.round.value = saved.round
  state.dealer.value = saved.dealer
  state.honba.value = saved.honba
  state.matchType.value = saved.matchType
  state.phase.value = saved.phase
  state.wall.value = [...saved.wall]
  state.wallHeadDrawn.value = saved.wallHeadDrawn
  state.currentPlayer.value = saved.currentPlayer
  state.lastDiscard.value = saved.lastDiscard ? { ...saved.lastDiscard } : null
  state.flipTile.value = saved.flipTile
  state.jokerTiles.value = [...saved.jokerTiles]
  state.wildcardTiles.value = [...saved.wildcardTiles]
  state.wallBreakIndex.value = saved.wallBreakIndex
  state.flipStack.value = saved.flipStack
  state.flipSeat.value = saved.flipSeat
  state.firstDice.value = saved.firstDice ? [...saved.firstDice] as [number, number] : null
  state.secondDice.value = saved.secondDice ? [...saved.secondDice] as [number, number] : null
  state.diceValues.value = [...saved.diceValues]
  state.diceThrowerIndex.value = saved.diceThrowerIndex
  state.roundFirstDiscard.value = saved.roundFirstDiscard
  state.userDrewThisTurn.value = saved.userDrewThisTurn
  state.players.splice(0, state.players.length, ...saved.players.map((player) => ({ ...player, hand: [...player.hand], discards: [...player.discards], melds: player.melds.map(cloneMeld) })))
}

function normalizeDice(raw: unknown): [number, number] | null {
  if (!Array.isArray(raw) || raw.length !== 2) return null
  const a = Number(raw[0])
  const b = Number(raw[1])
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || a > 6 || b < 1 || b > 6) return null
  return [a, b]
}

function normalizeTileList(raw: unknown, maxLength = MAX_SNAPSHOT_TILES): TileType[] | null {
  if (!Array.isArray(raw) || raw.length > maxLength) return null
  if (!raw.every(isTile)) return null
  return [...raw]
}

export function normalizeHandSeed(raw: unknown): SavedHandSeed | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const source = raw as Record<string, unknown>
  const initialWall = normalizeTileList(source.initialWall, 136)
  if (!initialWall || initialWall.length !== 136) return null
  const openingDice = normalizeDice(source.openingDice)
  const openingSecondDice = normalizeDice(source.openingSecondDice)
  if (!openingDice || !openingSecondDice) return null
  return { initialWall, openingDice, openingSecondDice }
}

function normalizePlayerState(raw: unknown): JiananHandPlayerState | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const source = raw as Record<string, unknown>
  if (typeof source.name !== 'string' || typeof source.avatar !== 'string') return null
  const score = Number(source.score)
  const seat = Number(source.seat)
  const redCount = Number(source.redCount)
  const drawnTileIndex = Number(source.drawnTileIndex)
  if (!Number.isFinite(score) || !Number.isInteger(seat) || !Number.isFinite(redCount) || !Number.isInteger(drawnTileIndex)) return null
  const hand = normalizeTileList(source.hand, 100)
  const discards = normalizeTileList(source.discards, 200)
  if (!hand || !discards || !Array.isArray(source.melds)) return null
  const melds: Meld[] = []
  for (const item of source.melds) {
    if (!item || typeof item !== 'object') return null
    const meld = item as Record<string, unknown>
    if (typeof meld.type !== 'string' || !isTile(meld.tile)) return null
    const tiles = normalizeTileList(meld.tiles, 4)
    if (!tiles || !tiles.length) return null
    const copy: Meld = { type: meld.type as Meld['type'], tile: meld.tile, tiles }
    if (typeof meld.from === 'number') copy.from = meld.from
    if (typeof meld.added === 'boolean') copy.added = meld.added
    if (typeof meld.pending === 'boolean') copy.pending = meld.pending
    if (typeof meld.windKong === 'boolean') copy.windKong = meld.windKong
    melds.push(copy)
  }
  const player: JiananHandPlayerState = { name: source.name, avatar: source.avatar, score, seat, hand, discards, melds, redCount, drawnTileIndex }
  if (typeof source.concealedTileCount === 'number' && Number.isFinite(source.concealedTileCount)) {
    player.concealedTileCount = source.concealedTileCount
  }
  return player
}

/** 校验并规范化从存储/云端读回的盘面快照；任何不合法的数据返回 null（走旧逻辑兜底）。 */
export function normalizeHandSnapshot(raw: unknown): JiananHandSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const source = raw as Record<string, unknown>
  if (source.version !== HAND_SNAPSHOT_VERSION) return null
  const stateRaw = source.state
  if (!stateRaw || typeof stateRaw !== 'object' || Array.isArray(stateRaw)) return null
  const s = stateRaw as Record<string, unknown>
  const round = Number(s.round)
  const dealer = Number(s.dealer)
  const honba = Number(s.honba)
  const wallHeadDrawn = Number(s.wallHeadDrawn)
  const currentPlayer = Number(s.currentPlayer)
  const wallBreakIndex = Number(s.wallBreakIndex)
  const diceThrowerIndex = Number(s.diceThrowerIndex)
  if (!Number.isInteger(round) || round < 1 || !Number.isInteger(dealer) || dealer < 0 || dealer > 3) return null
  if (!Number.isInteger(honba) || honba < 0 || !Number.isInteger(wallHeadDrawn) || wallHeadDrawn < 0) return null
  if (!Number.isInteger(currentPlayer) || currentPlayer < -1 || currentPlayer > 3) return null
  if (!Number.isFinite(wallBreakIndex) || !Number.isInteger(diceThrowerIndex) || diceThrowerIndex < 0 || diceThrowerIndex > 3) return null
  if (typeof s.matchType !== 'string' || typeof s.phase !== 'string') return null
  if (typeof s.roundFirstDiscard !== 'boolean' || typeof s.userDrewThisTurn !== 'boolean') return null
  const wall = normalizeTileList(s.wall, 136)
  if (!wall) return null
  const jokerTiles = normalizeTileList(s.jokerTiles, 8)
  const wildcardTiles = normalizeTileList(s.wildcardTiles, 8)
  if (!jokerTiles || !wildcardTiles) return null
  if (!Array.isArray(s.diceValues) || s.diceValues.length !== 2) return null
  const diceNumbers = s.diceValues.map(Number)
  if (diceNumbers.some((value) => !Number.isInteger(value) || value < 1 || value > 6)) return null
  if (s.flipTile !== null && s.flipTile !== undefined && !isTile(s.flipTile)) return null
  if (s.flipStack !== null && s.flipStack !== undefined && !Number.isFinite(Number(s.flipStack))) return null
  if (s.flipSeat !== null && s.flipSeat !== undefined && !Number.isInteger(Number(s.flipSeat))) return null
  const firstDice = s.firstDice === null || s.firstDice === undefined ? null : normalizeDice(s.firstDice)
  const secondDice = s.secondDice === null || s.secondDice === undefined ? null : normalizeDice(s.secondDice)
  if (s.firstDice !== null && s.firstDice !== undefined && !firstDice) return null
  if (s.secondDice !== null && s.secondDice !== undefined && !secondDice) return null
  if (!Array.isArray(s.players) || s.players.length !== 4) return null
  const players: JiananHandPlayerState[] = []
  for (const item of s.players) {
    const player = normalizePlayerState(item)
    if (!player) return null
    players.push(player)
  }
  let lastDiscard: LastDiscard | null = null
  if (s.lastDiscard !== null && s.lastDiscard !== undefined) {
    if (typeof s.lastDiscard !== 'object' || Array.isArray(s.lastDiscard)) return null
    const rawDiscard = s.lastDiscard as Record<string, unknown>
    if (!isTile(rawDiscard.tile) || !Number.isInteger(Number(rawDiscard.from))) return null
    lastDiscard = { tile: rawDiscard.tile, from: Number(rawDiscard.from), id: Number(rawDiscard.id) || 0 }
  }
  const resumeRaw = source.resume
  if (!resumeRaw || typeof resumeRaw !== 'object' || Array.isArray(resumeRaw)) return null
  const r = resumeRaw as Record<string, unknown>
  let resume: JiananResumePoint
  if (r.kind === 'turn') {
    const playerIndex = Number(r.playerIndex)
    const kongDrawIndex = Number(r.kongDrawIndex)
    if (!Number.isInteger(playerIndex) || playerIndex < 0 || playerIndex > 3) return null
    if (!Number.isInteger(kongDrawIndex) || kongDrawIndex < -1 || kongDrawIndex > 3) return null
    const optionsRaw = r.turnOptions && typeof r.turnOptions === 'object' && !Array.isArray(r.turnOptions)
      ? r.turnOptions as Record<string, unknown>
      : {}
    const turnOptions: TurnOptions = {}
    if (optionsRaw.skipDraw === true) turnOptions.skipDraw = true
    if (optionsRaw.fromTail === true) turnOptions.fromTail = true
    if (optionsRaw.preDrawn === true) turnOptions.preDrawn = true
    if (optionsRaw.afterClaim === 'peng' || optionsRaw.afterClaim === 'chi') turnOptions.afterClaim = optionsRaw.afterClaim
    resume = { kind: 'turn', playerIndex, turnOptions, kongDrawIndex }
  } else if (r.kind === 'claims') {
    const from = Number(r.from)
    if (!Number.isInteger(from) || from < 0 || from > 3 || !isTile(r.tile)) return null
    if (!lastDiscard || lastDiscard.from !== from || lastDiscard.tile !== r.tile) return null
    resume = { kind: 'claims', from, tile: r.tile }
  } else {
    return null
  }
  const passStatesRaw = Array.isArray(source.passStates) ? source.passStates : []
  const passStates: TuiJingPassState[] = [0, 1, 2, 3].map((seat) => {
    const item = passStatesRaw[seat]
    if (!item || typeof item !== 'object') return { pengLocked: false, huFloor: null }
    const record = item as Record<string, unknown>
    const huFloor = record.huFloor === null || record.huFloor === undefined ? null : Number(record.huFloor)
    return {
      pengLocked: record.pengLocked === true,
      huFloor: huFloor !== null && Number.isFinite(huFloor) ? huFloor : null,
    }
  })
  const passStateRound = Number(source.passStateRound)
  const followRaw = source.followDealer
  if (!followRaw || typeof followRaw !== 'object' || Array.isArray(followRaw)) return null
  const f = followRaw as Record<string, unknown>
  const followed = Array.isArray(f.followed)
    ? f.followed.map(Number).filter((seat) => Number.isInteger(seat) && seat >= 0 && seat <= 3)
    : []
  const followDealer: FollowDealerSnapshot = {
    started: f.started === true,
    active: f.active === true,
    tile: isTile(f.tile) ? f.tile : null,
    followed,
  }
  return {
    version: HAND_SNAPSHOT_VERSION,
    state: {
      round,
      dealer,
      honba,
      matchType: s.matchType as MatchType,
      wall,
      wallHeadDrawn,
      currentPlayer,
      players,
      phase: s.phase as GamePhase,
      lastDiscard,
      flipTile: (s.flipTile as TileType | null | undefined) ?? null,
      jokerTiles,
      wildcardTiles,
      wallBreakIndex,
      flipStack: s.flipStack === null || s.flipStack === undefined ? null : Number(s.flipStack),
      flipSeat: s.flipSeat === null || s.flipSeat === undefined ? null : Number(s.flipSeat),
      firstDice,
      secondDice,
      diceValues: diceNumbers,
      diceThrowerIndex,
      roundFirstDiscard: s.roundFirstDiscard,
      userDrewThisTurn: s.userDrewThisTurn,
    },
    resume,
    passStates,
    passStateRound: Number.isInteger(passStateRound) && passStateRound >= 1 ? passStateRound : round,
    followDealer,
  }
}
