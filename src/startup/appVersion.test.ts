import { describe, expect, it, vi } from 'vitest'
import {
  APP_BUILD_META_NAME,
  fetchRemoteAppBuild,
  isNewAppBuild,
  readOwnAppBuild,
} from './appVersion'

describe('发版自动更新：构建号比对', () => {
  it('只有两边构建号都存在且不同才认为有新版本', () => {
    expect(isNewAppBuild('build-new', 'build-old')).toBe(true)
    expect(isNewAppBuild('build-a', 'build-a')).toBe(false)
    expect(isNewAppBuild('', 'build-a')).toBe(false)
    expect(isNewAppBuild('build-a', '')).toBe(false)
    expect(isNewAppBuild('build-a', undefined)).toBe(false)
    expect(isNewAppBuild('build-a', null)).toBe(false)
  })

  it('从入口 meta 读取当前页面构建号', () => {
    const meta = { getAttribute: (name: string) => (name === 'content' ? ' abc123 ' : null) }
    const doc = { querySelector: (selector: string) => (selector === `meta[name="${APP_BUILD_META_NAME}"]` ? meta : null) }
    expect(readOwnAppBuild(doc as unknown as Pick<Document, 'querySelector'>)).toBe('abc123')
    expect(readOwnAppBuild(null)).toBe('')
    expect(readOwnAppBuild({ querySelector: () => null })).toBe('')
  })

  it('拉取线上 version.json 并带防缓存参数；失败返回 null', async () => {
    const okFetch = vi.fn(async () => ({ ok: true, json: async () => ({ build: 'next-build' }) })) as unknown as typeof fetch
    const build = await fetchRemoteAppBuild({ fetchImpl: okFetch, baseUri: 'https://mj.example.com/', now: () => 123 })
    expect(build).toBe('next-build')
    const [url, init] = (okFetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(url).toBe('https://mj.example.com/version.json?t=123')
    expect(init).toMatchObject({ cache: 'no-store' })

    const badFetch = vi.fn(async () => ({ ok: false, json: async () => ({}) })) as unknown as typeof fetch
    expect(await fetchRemoteAppBuild({ fetchImpl: badFetch, baseUri: 'https://mj.example.com/' })).toBeNull()
    const throwFetch = vi.fn(async () => { throw new Error('offline') }) as unknown as typeof fetch
    expect(await fetchRemoteAppBuild({ fetchImpl: throwFetch, baseUri: 'https://mj.example.com/' })).toBeNull()
  })
})
