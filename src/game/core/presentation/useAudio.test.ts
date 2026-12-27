import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AUDIO_PREFERENCES_STORAGE_KEY, useAudio } from './useAudio'

class MockAudio {
  static instances: MockAudio[] = []

  src: string
  preload = ''
  loop = false
  dataset: Record<string, string> = {}
  volume = 1
  currentTime = 0
  duration = 4
  readonly pause = vi.fn()
  readonly play = vi.fn(async () => {})
  private listeners = new Map<string, Array<() => void>>()

  constructor(src = '') {
    this.src = src
    MockAudio.instances.push(this)
  }

  load() {}

  cloneNode() {
    return new MockAudio(this.src)
  }

  addEventListener(type: string, listener: () => void) {
    const listeners = this.listeners.get(type) ?? []
    listeners.push(listener)
    this.listeners.set(type, listeners)
  }

  emit(type: string) {
    for (const listener of this.listeners.get(type) ?? []) listener()
  }
}

beforeEach(() => {
  MockAudio.instances = []
  vi.stubGlobal('Audio', MockAudio)
  const testWindow = Object.assign(new EventTarget(), {
    location: { href: 'http://localhost:5173/' },
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  })
  vi.stubGlobal('window', testWindow)
  // 音效预加载与本测试无关；保持请求 pending，避免创建数十个模板 Audio。
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))
  const stored = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})


describe('useAudio preferences', () => {
  it('restores and persists the global, BGM, and effects switches independently', async () => {
    localStorage.setItem(AUDIO_PREFERENCES_STORAGE_KEY, JSON.stringify({
      soundOn: false,
      bgmOn: true,
      effectsOn: false,
    }))
    const audio = useAudio()

    expect(audio.soundOn.value).toBe(false)
    expect(audio.bgmOn.value).toBe(true)
    expect(audio.effectsOn.value).toBe(false)

    audio.soundOn.value = true
    audio.bgmOn.value = false
    audio.effectsOn.value = true
    await nextTick()

    expect(JSON.parse(localStorage.getItem(AUDIO_PREFERENCES_STORAGE_KEY)!)).toEqual({
      soundOn: true,
      bgmOn: false,
      effectsOn: true,
      bgmTrack: 'bg.ogg',
    })
  })

  it('keeps effects playable while BGM is disabled', async () => {
    const audio = useAudio()
    const bgm = MockAudio.instances[0]

    audio.bgmOn.value = false
    await nextTick()
    expect(bgm.pause).toHaveBeenCalled()

    const effect = audio.playEffect('click.mp3') as unknown as MockAudio
    expect(effect).not.toBeNull()
    expect(effect.play).toHaveBeenCalledOnce()
  })

  it('新弃牌报牌会先收掉上一条未播完的报牌语音，动作喊话不受影响', () => {
    const audio = useAudio()
    const first = audio.playEffect('voices/grandpa/4p.mp3') as unknown as MockAudio
    expect(first.play).toHaveBeenCalledOnce()

    // 吃碰杠胡的喊话仍与报牌共存，不应打断报牌。
    audio.playEffect('voices/grandpa/peng.mp3')
    expect(first.pause).not.toHaveBeenCalled()

    const second = audio.playEffect('voices/grandpa/3p.mp3') as unknown as MockAudio
    expect(first.pause).toHaveBeenCalledOnce()
    expect(second.play).toHaveBeenCalledOnce()
    expect(second.pause).not.toHaveBeenCalled()
  })

  it('blocks effects and voices without muting BGM when only effects are disabled', async () => {
    const audio = useAudio()
    const bgm = MockAudio.instances[0]

    audio.effectsOn.value = false
    await nextTick()

    expect(audio.playEffect('click.mp3')).toBeNull()
    expect(MockAudio.instances.some((item) => item.src.endsWith('/blocked.mp3'))).toBe(false)
    expect(bgm.pause).not.toHaveBeenCalled()
  })

  it('按桌预加载 AI 声线：首屏不拉语音，只加载本桌三家声线且不重复请求', async () => {
    const requested: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      requested.push(String(input))
      return { ok: true, blob: async () => new Blob([]) } as Response
    }))
    vi.stubGlobal('URL', {
      ...globalThis.URL,
      createObjectURL: vi.fn(() => 'blob:test'),
      revokeObjectURL: vi.fn(),
    })
    const audio = useAudio()
    await new Promise((resolve) => setTimeout(resolve, 0))
    // 首屏只预加载基础音效，不会主动请求任何 voices/ 语音（不再后台全量拉 12 套 468 条）
    expect(requested.some((url) => url.includes('/audio/voices/'))).toBe(false)

    const names = ['吉州薄酥', '吉水腐竹', '永新狗肉', '峡江米粉']
    await audio.preloadTableVoices(names)
    const voiceRequests = requested.filter((url) => url.includes('/audio/voices/'))
    expect(new Set(voiceRequests.map((url) => /voices\/([^/]+)\//.exec(url)?.[1]))).toEqual(new Set(['female', 'uncle', 'youth']))
    expect(voiceRequests).toHaveLength(39 * 3)

    // 同一桌重复调用不会重复下载同一套声线
    await audio.preloadTableVoices(names)
    expect(requested.filter((url) => url.includes('/audio/voices/'))).toHaveLength(39 * 3)
  })

  it('语音预加载失败后下次只补拉失败条目，补齐后同套声线不重复请求', async () => {
    const requested: string[] = []
    const failedFile = '/audio/voices/female/1m.mp3'
    let failOnce = true
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      const url = String(input)
      requested.push(url)
      if (url.endsWith(failedFile) && failOnce) {
        failOnce = false
        throw new Error('offline')
      }
      return { ok: true, blob: async () => new Blob([]) } as Response
    }))
    vi.stubGlobal('URL', {
      ...globalThis.URL,
      createObjectURL: vi.fn(() => 'blob:test'),
      revokeObjectURL: vi.fn(),
    })
    const audio = useAudio()
    const names = ['吉州薄酥', '吉水腐竹', '永新狗肉', '峡江米粉']
    const count = (fragment: string) => requested.filter((url) => url.includes(fragment)).length

    await audio.preloadTableVoices(names)
    expect(count(failedFile)).toBe(1)
    expect(count('/audio/voices/female/7z.mp3')).toBe(1)

    await audio.preloadTableVoices(names)
    expect(count(failedFile)).toBe(2)
    expect(count('/audio/voices/female/7z.mp3')).toBe(1)

    await audio.preloadTableVoices(names)
    expect(count(failedFile)).toBe(2)
    expect(count('/audio/voices/uncle/1m.mp3')).toBe(1)
  })

  it('uses the global switch as a master gate without changing child preferences', async () => {
    const audio = useAudio()
    audio.soundOn.value = false
    await nextTick()

    expect(audio.bgmOn.value).toBe(true)
    expect(audio.effectsOn.value).toBe(true)
    expect(audio.playEffect('click.mp3')).toBeNull()
    await audio.startBgm()
    expect(MockAudio.instances[0].play).not.toHaveBeenCalled()
  })
})
