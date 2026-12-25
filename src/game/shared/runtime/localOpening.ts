import type { RefLike, DealAnimation, OpeningStage } from '../../core/contracts/gamePort'
import type { GamePlayer, TileType } from '../../core/contracts/types'
import { sortTiles } from '../../core/rules/tiles'
import { PLAYER_SEED, pickRivalSeedNames } from '../../core/local/localGameConfig'
import { characterAvatarByName, characterByName } from '../../core/local/tableCharacters'

interface OpeningState {
  players: GamePlayer[]
  dealer: RefLike<number>
  openingStage: RefLike<OpeningStage | null>
  dealAnimation: RefLike<DealAnimation>
}

/** 座位种子（座位 1-3，下标 0..2）：昵称/头像可由调用方指定 */
export interface PlayerSeed {
  name: string
  avatar: string
  score?: number
}

export function resetLocalPlayers(
  state: Pick<OpeningState, 'players'>,
  defaultScore?: number,
  aiSeeds?: Array<PlayerSeed>,
  humanSeed?: PlayerSeed,
  rivalNamesOverride?: readonly string[],
) {
  const previousScores = state.players.map((player) => player.score)
  // 每场开局（牌桌还是空的）随机抽 3 个电脑牌友名；同一场的下一手沿用上一手抽到的名字
  // （分数是一路累计下来的，名字不能打一手中途换人）。指定座位仍由 aiSeeds 覆盖。
  // 本家账号选了自己的角色后，电脑不再抽到同一个角色名（否则一桌两个同名）。
  const humanName = humanSeed?.name ?? PLAYER_SEED[0].name
  // 对手可以是任意赛区的已定义角色（各赛区对手池不同）；只排除不存在或与本家同名的名字。
  const isRivalName = (name: unknown): name is string => typeof name === 'string' && name !== humanName && Boolean(characterByName(name))
  const previousRivals = state.players.length === 4
    ? state.players.slice(1, 4).map((player) => player.name)
    : []
  const carriedOver = previousRivals.length === 3 && previousRivals.every(isRivalName)
  const explicitRivals = rivalNamesOverride?.length === 3
    && rivalNamesOverride.every(isRivalName)
    && new Set(rivalNamesOverride).size === 3
    ? [...rivalNamesOverride]
    : null
  const fallbackNames = pickRivalSeedNames(3, Math.random, [humanName])
  const rivalNames = explicitRivals ?? (carriedOver ? previousRivals : fallbackNames)
  state.players.splice(0, state.players.length, ...PLAYER_SEED.map((player, index) => {
    const aiSeed = index > 0 ? aiSeeds?.[index - 1] : humanSeed
    const explicitName = index > 0 && explicitRivals ? rivalNames[index - 1] : undefined
    const playerName = explicitName ?? aiSeed?.name ?? (index > 0 ? rivalNames[index - 1] ?? player.name : player.name)
    return {
      ...player,
      name: playerName,
      // 头像跟角色名走（每个吉安特产/角色一张专属头像）；指定种子自带头像时优先用它。
      avatar: aiSeed?.avatar || characterAvatarByName(playerName) || player.avatar,
      score: aiSeed?.score ?? previousScores[index] ?? defaultScore ?? player.score,
      seat: index,
      hand: [],
      discards: [],
      melds: [],
      redCount: 0,
      drawnTileIndex: -1,
    }
  }))
}

export interface InitialDealOptions<S extends OpeningState> {
  state: S
  takeTile(fromTail?: boolean): TileType | null
  wait(delay: number): Promise<void>
  playSound(name: string, volume?: number): unknown
  sortHand?: (hand: TileType[]) => TileType[]
  isCancelled?(): boolean
}

export async function dealInitialHands<S extends OpeningState>(options: InitialDealOptions<S>) {
  const { state } = options
  state.openingStage.value = 'deal'
  const seatOrder = state.players.map(
    (_, offset) => (state.dealer.value + offset) % state.players.length,
  )

  const receiveDealtTile = (playerIndex: number, tile: TileType | null) => {
    if (tile) state.players[playerIndex].hand.push(tile)
  }

  const dealBatch = async (playerIndex: number, count: number) => {
    if (count === 4) options.playSound('deal.mp3', 0.72)
    for (let index = 0; index < count; index += 1) {
      receiveDealtTile(playerIndex, options.takeTile(false))
    }
    state.dealAnimation.value = {
      playerIndex,
      count,
      serial: state.dealAnimation.value.serial + 1,
    }
    await options.wait(count === 4 ? 260 : 150)
  }

  for (let batch = 0; batch < 3; batch += 1) {
    for (const playerIndex of seatOrder) {
      await dealBatch(playerIndex, 4)
      if (options.isCancelled?.()) return false
    }
  }

  const jumpTiles = Array.from({ length: 5 }, () => options.takeTile(false))
  const jumpOrder = [state.dealer.value, seatOrder[1], seatOrder[2], seatOrder[3], state.dealer.value]
  jumpOrder.forEach((playerIndex, index) => receiveDealtTile(playerIndex, jumpTiles[index]))
  state.dealAnimation.value = {
    playerIndex: state.dealer.value,
    count: 2,
    serial: state.dealAnimation.value.serial + 1,
  }
  await options.wait(260)
  for (const playerIndex of [seatOrder[1], seatOrder[2], seatOrder[3]]) {
    state.dealAnimation.value = {
      playerIndex,
      count: 1,
      serial: state.dealAnimation.value.serial + 1,
    }
    await options.wait(150)
  }
  if (options.isCancelled?.()) return false

  const sortHand = options.sortHand ?? sortTiles
  state.players.forEach((player) => { player.hand = sortHand(player.hand) })
  return true
}
