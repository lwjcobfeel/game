import { DEFAULT_CHARACTER, RIVAL_CHARACTER_NAMES, characterAvatarByName } from './tableCharacters'

/** 本家（玩家自己）的固定昵称（未登录/未选角色时的兜底；账号选的 13 个角色见 tableCharacters）。 */
export const HUMAN_SEED_NAME = DEFAULT_CHARACTER.name

/** 三家电脑牌友的候选昵称池（吉安各地特产）：每场开局随机抽 3 个、互不重复。 */
export const RIVAL_SEED_NAMES: readonly string[] = RIVAL_CHARACTER_NAMES

/**
 * 从候选池随机抽 count 个不重复的牌友名（部分 Fisher–Yates；random 可注入便于测试）。
 * exclude：本家已经占用的角色名，电脑不再重复抽到。
 */
export function pickRivalSeedNames(count = 3, random: () => number = Math.random, exclude: readonly string[] = []): string[] {
  const pool: string[] = RIVAL_SEED_NAMES.filter((name) => !exclude.includes(name))
  const total = Math.min(Math.max(0, count), pool.length)
  for (let i = 0; i < total; i += 1) {
    const j = i + Math.floor(random() * (pool.length - i))
    const picked = pool[j]
    pool[j] = pool[i]
    pool[i] = picked
  }
  return pool.slice(0, total)
}

// 座位底版：头像按角色名取（每个吉安特产/角色有专属头像）；三家电脑的默认名只是占位，
// 真正开局时由 resetLocalPlayers 随机抽，头像跟着抽到的名字走。
export const PLAYER_SEED = [
  { name: HUMAN_SEED_NAME, avatar: DEFAULT_CHARACTER.avatar, score: 1000 },
  { name: RIVAL_SEED_NAMES[0], avatar: characterAvatarByName(RIVAL_SEED_NAMES[0]) ?? DEFAULT_CHARACTER.avatar, score: 1000 },
  { name: RIVAL_SEED_NAMES[1], avatar: characterAvatarByName(RIVAL_SEED_NAMES[1]) ?? DEFAULT_CHARACTER.avatar, score: 1000 },
  { name: RIVAL_SEED_NAMES[2], avatar: characterAvatarByName(RIVAL_SEED_NAMES[2]) ?? DEFAULT_CHARACTER.avatar, score: 1000 },
]

export const MATCH_HANDS = { east: 4, hanchan: 8 } as const
export const MATCH_NAMES = { east: '东风场', hanchan: '半庄场' } as const

// 视觉节奏延迟（非 AI 思考，用于动作动画展示与牌桌节奏）。
export const PACE_MS = {
  afterDraw: 450,
  afterDiscardToNextTurn: 450,
  afterClaimGang: 550,
  afterClaimPeng: 650,
  afterKongSettle: 600,
  beforeRobKong: 650,
  betweenRobKongs: 450,
  skipDrawPengDelay: 350,
  redKongDraw: 600,
} as const
