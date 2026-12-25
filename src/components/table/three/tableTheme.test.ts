import { describe, expect, it } from 'vitest'
import {
  defaultTableTheme,
  rosewoodTheme,
  TABLE_THEMES,
  TABLE_THEME_OPTIONS,
  tableThemeByName,
} from './tableTheme'

describe('牌桌主题注册表', () => {
  it('只公开三个保留主题并拒绝旧主题 ID', () => {
    expect(TABLE_THEME_OPTIONS.map(({ value }) => value)).toEqual([
      'jade', 'happyMahjong', 'rosewood',
    ])
    expect(Object.keys(TABLE_THEMES)).toEqual([
      'jade', 'happyMahjong', 'rosewood',
    ])
    expect(tableThemeByName('majsoul')).toBeUndefined()
    expect(tableThemeByName('llm')).toBeUndefined()
    expect(tableThemeByName('llmAnime')).toBeUndefined()
    expect(tableThemeByName('unknown')).toBeUndefined()
  })
})

describe('红木金丝牌桌主题', () => {
  it('牌背使用与红木协调的暗红漆面', () => {
    expect(rosewoodTheme.tileBackGradient).toEqual(['#8e3f2e', '#6d2a20', '#46170f'])
    expect(rosewoodTheme.tile.faceSide.color).toBe(0x7e3023)
    expect(rosewoodTheme.tile.faceSide.color).not.toBe(defaultTableTheme.tile.faceSide.color)
  })
})
