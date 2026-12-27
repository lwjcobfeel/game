import { afterEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error Node APIs are used only by Vitest, not the browser application.
import { createHash } from 'node:crypto'
import type { AssetProgress, GameAsset } from './gameAssets'

const baseUri = 'https://mj.example.test/'
const encoder = new TextEncoder()

function makeAsset(path: string, body: string, deferred = false): GameAsset {
  const bytes = encoder.encode(body)
  return {
    path,
    size: bytes.byteLength,
    revision: createHash('sha256').update(bytes).digest('hex'),
    ...(deferred ? { deferred: true } : {}),
  }
}

/** 模块顶层会读取 document.baseURI，需先 stub 再重新导入。 */
function stubBrowserGlobals() {
  vi.stubGlobal('document', { baseURI: baseUri })
  vi.stubGlobal('window', {
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  })
}

async function loadGameAssetsModule() {
  vi.resetModules()
  stubBrowserGlobals()
  return import('./gameAssets')
}

describe('游戏资源预加载：deferred 资源不阻塞启动', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('启动进度只统计非 deferred 资源，语音由 preloadDeferred 后台下载且幂等', async () => {
    const bodies = new Map<string, string>([
      [`${baseUri}audio/bgm.mp3`, 'bgm-bytes'],
      [`${baseUri}avatars/a.webp`, 'avatar-bytes'],
      [`${baseUri}audio/voices/female/1m.mp3`, 'voice-1'],
      [`${baseUri}audio/voices/uncle/1m.mp3`, 'voice-2'],
    ])
    const requested: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      requested.push(url)
      const body = bodies.get(url)
      if (body === undefined) throw new Error('unexpected url ' + url)
      return new Response(body)
    }))
    const assets = [
      makeAsset('audio/bgm.mp3', 'bgm-bytes'),
      makeAsset('avatars/a.webp', 'avatar-bytes'),
      makeAsset('audio/voices/female/1m.mp3', 'voice-1', true),
      makeAsset('audio/voices/uncle/1m.mp3', 'voice-2', true),
    ]
    const reports: AssetProgress[] = []
    const { createGamePreloader } = await loadGameAssetsModule()
    const preloader = createGamePreloader(assets, progress => reports.push(progress))

    await preloader.preload()

    // 进度总量只算 9 + 12 字节，不含两条语音；完成时语音一条都还没请求
    const startupDone = reports.at(-1)!
    expect(startupDone.totalBytes).toBe(9 + 12)
    expect(startupDone.readyBytes).toBe(9 + 12)
    expect(startupDone.complete).toBe(true)
    expect(requested.sort()).toEqual([
      `${baseUri}audio/bgm.mp3`,
      `${baseUri}avatars/a.webp`,
    ])

    const reportsAfterStartup = reports.length
    await preloader.preloadDeferred()
    await preloader.preloadDeferred() // 幂等：重复调用不再发起请求

    expect(requested.sort()).toEqual([...bodies.keys()].sort())
    expect(requested).toHaveLength(4)
    // 后台下载不改变启动进度的统计口径
    expect(reports).toHaveLength(reportsAfterStartup)
  })

  it('后台语音下载失败只告警不抛出，不影响已完成的启动进度', async () => {
    const voiceUrl = `${baseUri}audio/voices/female/1m.mp3`
    const requested: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      requested.push(url)
      if (url === voiceUrl) throw new Error('offline')
      return new Response('bgm-bytes')
    }))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { createGamePreloader } = await loadGameAssetsModule()
    const preloader = createGamePreloader([
      makeAsset('audio/bgm.mp3', 'bgm-bytes'),
      makeAsset('audio/voices/female/1m.mp3', 'voice-1', true),
    ], () => {})

    await preloader.preload()
    await expect(preloader.preloadDeferred()).resolves.toBeUndefined()
    // 每条语音最多尝试两次（首次 + 重试）
    expect(requested.filter(url => url === voiceUrl)).toHaveLength(2)
    expect(warn).toHaveBeenCalled()
  })

  it('后台语音部分失败后再次调用只补下失败条目，补齐后保持幂等', async () => {
    const good = `${baseUri}audio/voices/female/1m.mp3`
    const bad = `${baseUri}audio/voices/uncle/1m.mp3`
    let failBad = true
    const requested: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      requested.push(url)
      if (url === good) return new Response('voice-1')
      if (url === bad) {
        if (failBad) throw new Error('offline')
        return new Response('voice-2')
      }
      throw new Error('unexpected url ' + url)
    }))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { createGamePreloader } = await loadGameAssetsModule()
    const preloader = createGamePreloader([
      makeAsset('audio/voices/female/1m.mp3', 'voice-1', true),
      makeAsset('audio/voices/uncle/1m.mp3', 'voice-2', true),
    ], () => {})

    await preloader.preload()
    await preloader.preloadDeferred()
    expect(requested.filter(url => url === good)).toHaveLength(1)
    expect(requested.filter(url => url === bad)).toHaveLength(2)

    failBad = false
    await preloader.preloadDeferred()
    // 已成功的不重复下载，只补拉失败的那一条
    expect(requested.filter(url => url === good)).toHaveLength(1)
    expect(requested.filter(url => url === bad)).toHaveLength(3)

    await preloader.preloadDeferred()
    expect(requested).toHaveLength(4)
    expect(warn).toHaveBeenCalled()
  })
})
