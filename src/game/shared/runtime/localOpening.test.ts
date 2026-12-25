import { describe, expect, it } from 'vitest'
import type { GamePlayer } from '../../core/contracts/types'
import { HUMAN_SEED_NAME, RIVAL_SEED_NAMES, pickRivalSeedNames } from '../../core/local/localGameConfig'
import { characterByName } from '../../core/local/tableCharacters'
import { resetLocalPlayers } from './localOpening'

describe('resetLocalPlayers', () => {
  it('copies names and avatars from seat seeds and leaves empty seats to defaults', () => {
    const state = { players: [] as GamePlayer[] }
    resetLocalPlayers(state, undefined, [
      { name: '大肥鱼（稳健）', avatar: '/deepseek.png' },
      undefined,
      { name: '普通资料', avatar: '/normal.png' },
    ])

    expect(state.players[1]).toMatchObject({ name: '大肥鱼（稳健）', avatar: '/deepseek.png' })
    expect(state.players[2].name).not.toBe('大肥鱼（稳健）')
    expect(state.players[3]).toMatchObject({ name: '普通资料', avatar: '/normal.png' })
  })

  it('applies the selected human seed and fills the other seats from the local rival pool', () => {
    const state = { players: [] as GamePlayer[] }
    resetLocalPlayers(
      state,
      undefined,
      [{ name: '千问', avatar: '/qwen.png' }],
      { name: '本家', avatar: '/gemini.png' },
    )

    expect(state.players[0]).toMatchObject({ name: '本家', avatar: '/gemini.png' })
    expect(state.players[1]).toMatchObject({ name: '千问', avatar: '/qwen.png' })
    expect(state.players[2].name).not.toBe('本家')
    expect(state.players[3].name).not.toBe('本家')
  })

  it('keeps the human seat as 吉州薄酥 and draws three distinct rivals from the local food pool on a fresh table', () => {
    const state = { players: [] as GamePlayer[] }
    resetLocalPlayers(state)

    expect(state.players[0].name).toBe(HUMAN_SEED_NAME)
    expect(HUMAN_SEED_NAME).toBe('吉州薄酥')
    const rivals = state.players.slice(1).map((player) => player.name)
    expect(rivals).toHaveLength(3)
    expect(new Set(rivals).size).toBe(3)
    for (const name of rivals) expect(RIVAL_SEED_NAMES as readonly string[]).toContain(name)
    // 每个座位的头像跟着角色名走（吉州薄酥 + 抽到的三个吉安特产各用自己的专属头像）
    for (const player of state.players) {
      expect(player.avatar).toContain(`avatars/${characterByName(player.name)?.id}.webp`)
    }
  })

  it('carries the drawn rival names over to the next hand of the same match', () => {
    const state = { players: [] as GamePlayer[] }
    resetLocalPlayers(state)
    const firstHand = state.players.map((player) => player.name)
    state.players.forEach((player) => { player.score = 1234 })

    resetLocalPlayers(state)

    expect(state.players.map((player) => player.name)).toEqual(firstHand)
    expect(state.players.map((player) => player.score)).toEqual([1234, 1234, 1234, 1234])
  })

  it('pickRivalSeedNames returns distinct names from the pool', () => {
    let seed = 42
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    const names = pickRivalSeedNames(3, random)
    expect(names).toHaveLength(3)
    expect(new Set(names).size).toBe(3)
    for (const name of names) expect(RIVAL_SEED_NAMES as readonly string[]).toContain(name)
  })

  it('never deals the human’s chosen character to a bot seat', () => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const state = { players: [] as GamePlayer[] }
      resetLocalPlayers(state, undefined, undefined, { name: '青原土鸡', avatar: '' })
      expect(state.players[0].name).toBe('青原土鸡')
      const rivals = state.players.slice(1).map((player) => player.name)
      expect(new Set(rivals).size).toBe(3)
      expect(rivals).not.toContain('青原土鸡')
    }
  })
})
