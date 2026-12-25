import { describe, expect, it } from 'vitest'
import {
  TABLE_THEME_PREFERENCE_STORAGE_KEY,
  isTableThemeName,
  readTableThemePreference,
  resolveInitialTableTheme,
  saveTableThemePreference,
} from './tableThemePreference'

function memoryStorage(initial?: string) {
  const values = new Map<string, string>()
  if (initial !== undefined) values.set(TABLE_THEME_PREFERENCE_STORAGE_KEY, initial)
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  }
}

describe('牌桌主题默认选择', () => {
  it('把 URL 合法主题视为明确选择', () => {
    expect(isTableThemeName('jade')).toBe(true)
    expect(isTableThemeName('rosewood')).toBe(true)
    expect(resolveInitialTableTheme('rosewood')).toEqual({ theme: 'rosewood', explicit: true })
    expect(resolveInitialTableTheme('happyMahjong')).toEqual({ theme: 'happyMahjong', explicit: true })
  })

  it('未知 URL、旧 majsoul 与已移除的大模型主题回退墨玉', () => {
    for (const value of ['unknown', 'majsoul', 'llm', 'llmAnime']) {
      expect(isTableThemeName(value)).toBe(false)
      expect(resolveInitialTableTheme(value)).toEqual({ theme: 'jade', explicit: true })
    }
  })

  it('URL 缺省且无本地偏好时用默认墨玉', () => {
    expect(resolveInitialTableTheme(null)).toEqual({ theme: 'jade', explicit: false })
  })

  it('URL 优先于本地偏好，本地偏好可作为明确选择恢复', () => {
    expect(resolveInitialTableTheme(null, 'rosewood')).toEqual({ theme: 'rosewood', explicit: true })
    expect(resolveInitialTableTheme('happyMahjong', 'rosewood')).toEqual({ theme: 'happyMahjong', explicit: true })
  })

  it('迁移旧 majsoul 与损坏的本地偏好到墨玉', () => {
    for (const value of ['majsoul', 'unknown', '{broken', 'llmAnime']) {
      const storage = memoryStorage(value)
      expect(readTableThemePreference(storage)).toBe('jade')
      expect(storage.getItem(TABLE_THEME_PREFERENCE_STORAGE_KEY)).toBe('jade')
    }
  })

  it('读写合法主题，并在存储不可用时安全降级', () => {
    const storage = memoryStorage()
    expect(readTableThemePreference(storage)).toBeNull()
    expect(saveTableThemePreference('rosewood', storage)).toBe('rosewood')
    expect(readTableThemePreference(storage)).toBe('rosewood')
    expect(saveTableThemePreference('majsoul', storage)).toBe('jade')
    expect(readTableThemePreference(storage)).toBe('jade')

    const unavailable = {
      getItem: () => { throw new Error('blocked') },
      setItem: () => { throw new Error('blocked') },
    }
    expect(readTableThemePreference(unavailable)).toBeNull()
    expect(saveTableThemePreference('rosewood', unavailable)).toBe('rosewood')
  })
})
