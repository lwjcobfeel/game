import { getCurrentInstance, inject, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import type { InjectionKey, Ref } from 'vue'
import { AI_VOICE_PACKS, tableAiVoicePacks, voicePackAudioFiles, type AiVoicePackId } from './voicePacks'
const AUDIO_BASE = `${import.meta.env.BASE_URL}audio/`
const SUIT_AUDIO_FILES = ['m', 'p', 's'].flatMap((suit) => (
  Array.from({ length: 9 }, (_, index) => `${index + 1}${suit}.mp3`)
))
const HONOR_AUDIO_FILES = Array.from({ length: 7 }, (_, index) => `${index + 1}z.mp3`)
const EFFECT_AUDIO_FILES = [
  ...SUIT_AUDIO_FILES,
  ...HONOR_AUDIO_FILES,
  'chi.mp3',
  'click.mp3',
  'dapai.mp3',
  'deal.mp3',
  'dice.mp3',
  'game_start.mp3',
  'gang.mp3',
  'give.mp3',
  'hu.mp3',
  'hu_effect_sound.mp3',
  'peng.mp3',
  'zimo.mp3',
  'didu.ogg',
  'sounds/angang_rainy.wav',
  'sounds/mingang_windy.wav',
]
const EFFECT_WAIT_TIMEOUT_MS = 4_000
/** 牌名报牌语音（可带 voices/<声线>/ 前缀）：新弃牌报牌要先收掉上一条未播完的报牌。 */
const TILE_VOICE_NAME = /^(?:voices\/[^/]+\/)?[1-9][mpsz]\.mp3$/
const BGM_VOLUME = 0.32
/** 默认循环 BGM；`audio/` 下的文件名。 */
export const DEFAULT_BGM_FILE = 'bg.ogg'
/** 可选循环 BGM 曲目（`audio/` 下的文件名）。换曲统一走下面的顺序淡出→淡入机制。 */
export const BGM_TRACKS = [
  { file: DEFAULT_BGM_FILE, label: '默认曲目', description: '牌桌默认循环 BGM' },
  { file: 'HuMusic.ogg', label: '胡牌音乐', description: '备用循环单曲' },
] as const
export function isBgmTrackFile(file: string): boolean {
  return BGM_TRACKS.some((track) => track.file === file)
}
/** 换曲总时长：先把旧曲淡到 0（此时才停旧曲），再让新曲从 0 淡起。 */
export const BGM_SWITCH_FADE_SECONDS = 1.4
/** 总时长里分给「淡出」的比例（其余给「淡入」）：约 0.5s 淡出 + 0.9s 淡入。 */
const BGM_FADE_OUT_RATIO = 0.36
const BGM_FADE_STEP_MS = 40
export const AUDIO_PREFERENCES_STORAGE_KEY = 'cobfeel:audio-preferences:v1'

interface AudioPreferences {
  soundOn: boolean
  bgmOn: boolean
  effectsOn: boolean
  bgmTrack: string
}

export interface AudioControls {
  soundOn: Ref<boolean>
  bgmOn: Ref<boolean>
  effectsOn: Ref<boolean>
  bgmTrack: Ref<string>
  setBgmTrack: (file: string) => void
}

const AUDIO_CONTROLS_KEY: InjectionKey<AudioControls> = Symbol('audio-controls')
type EffectPlayer=(name:string,volume?:number)=>HTMLAudioElement|null
const EFFECT_PLAYER_KEY:InjectionKey<EffectPlayer>=Symbol('effect-player')
/** Shared UI effects use the existing player and its sound/effects mute controls. */
export function useEffectPlayer(){return getCurrentInstance()?inject(EFFECT_PLAYER_KEY,null):null}

/**
 * BGM 曲目端口：玩法层用它换循环 BGM，不直接碰音频实现。
 * `useAudio()` 注册到模块级单例，玩法层随时取用。
 */
export interface BgmTrackPort {
  /** 顺序切换循环 BGM：旧曲先淡到 0 停掉，新曲再从 0 淡起；file 为 `audio/` 下的文件名。 */
  fadeTo(file: string, fadeSeconds?: number): void
  /** 预热目标曲目，避免第一次换曲时才下载（可选）。 */
  preload?(file: string): void
}

let bgmTrackPort: BgmTrackPort | null = null

/** 当前页面注册的 BGM 曲目端口；未挂载音频层时为 null。 */
export function activeBgmTrackPort(): BgmTrackPort | null {
  return bgmTrackPort
}

export function useAudioControls(): AudioControls {
  const controls = inject(AUDIO_CONTROLS_KEY, null)
  if (!controls) throw new Error('Audio controls must be used below useAudio()')
  return controls
}

const DEFAULT_AUDIO_PREFERENCES: AudioPreferences = {
  soundOn: true,
  bgmOn: true,
  effectsOn: true,
  bgmTrack: DEFAULT_BGM_FILE,
}

function readAudioPreferences(): AudioPreferences {
  try {
    const stored = globalThis.localStorage?.getItem(AUDIO_PREFERENCES_STORAGE_KEY)
    if (!stored) return DEFAULT_AUDIO_PREFERENCES
    const parsed = JSON.parse(stored) as Partial<AudioPreferences>
    return {
      soundOn: typeof parsed.soundOn === 'boolean' ? parsed.soundOn : true,
      bgmOn: typeof parsed.bgmOn === 'boolean' ? parsed.bgmOn : true,
      effectsOn: typeof parsed.effectsOn === 'boolean' ? parsed.effectsOn : true,
      bgmTrack: typeof parsed.bgmTrack === 'string' && isBgmTrackFile(parsed.bgmTrack)
        ? parsed.bgmTrack
        : DEFAULT_BGM_FILE,
    }
  } catch {
    return DEFAULT_AUDIO_PREFERENCES
  }
}

function persistAudioPreferences(preferences: AudioPreferences) {
  try {
    globalThis.localStorage?.setItem(AUDIO_PREFERENCES_STORAGE_KEY, JSON.stringify(preferences))
  } catch {
    // 隐私模式或存储配额异常时只放弃持久化，不影响本局声音控制。
  }
}

type EffectAudio = HTMLAudioElement & { __releaseEffect?: () => void }
export function useAudio() {
  const initialPreferences = readAudioPreferences()
  const soundOn = ref(initialPreferences.soundOn)
  const bgmOn = ref(initialPreferences.bgmOn)
  const effectsOn = ref(initialPreferences.effectsOn)
  const bgmTrack = ref(initialPreferences.bgmTrack)
  const controls: AudioControls = { soundOn, bgmOn, effectsOn, bgmTrack, setBgmTrack }
  // App 根组件在 setup 中初始化音频；子组件直接注入控制状态，避免两条联机分支
  // 各自维护一套声音 props/事件接线。
  if (getCurrentInstance()) provide(AUDIO_CONTROLS_KEY, controls)
  if (getCurrentInstance()) provide(EFFECT_PLAYER_KEY, playEffect)
  const bgmStarted = ref(false)
  const activeEffects = new Set<EffectAudio>()
  const effectTemplates = new Map<string, HTMLAudioElement>()
  const effectObjectUrls = new Set<string>()
  // BGM：优先走 Web Audio 的 BufferSource.loop —— 循环边界样本级无缝，避免
  // HTMLAudio loop 每次到头 seek/缓冲的卡顿。Web Audio 不可用时回退 HTMLAudio。
  // 换曲是**顺序切换**（2026-09-11 用户选定）：旧曲先淡到 0 → 旧曲停 → 新曲从 0 淡起，
  // 线性淡入（中点 0.5），不做等功率重叠——用户要的是"收干净再起新曲"的听感，
  // 因此过渡中间允许出现短暂的安静（不要把这里改成两曲重叠的 crossfade）。
  // BGM 恒定音量 BGM_VOLUME。
  let audioContext: AudioContext | null = null
  const bgmBuffers = new Map<string, AudioBuffer>()
  let webBgmTrack: { file: string; source: AudioBufferSourceNode; gain: GainNode } | null = null
  /** 正在淡出的旧轨（顺序切换期间）与它的换轨定时器。 */
  let pendingWebBgmTrack: { file: string; source: AudioBufferSourceNode; gain: GainNode } | null = null
  let webBgmSwapTimer = 0
  let bgmGain: GainNode | null = null
  let bgmWebAudio = false
  let bgmPreloadPromise: Promise<void> | null = null
  let bgmTrackFile = bgmTrack.value
  // HTMLAudio 兜底（无 Web Audio / 解码失败时使用）
  const bgm = new Audio(`${AUDIO_BASE}${DEFAULT_BGM_FILE}`)
  bgm.preload = 'auto'
  bgm.loop = true
  bgm.volume = BGM_VOLUME
  let bgmFallbackSrc: string | null = null
  interface FallbackTrack { file: string; element: HTMLAudioElement; fade: number }
  const fallbackTracks: FallbackTrack[] = [{ file: DEFAULT_BGM_FILE, element: bgm, fade: 1 }]
  /** 回退路径的换曲斜坡：同一时刻只有一条，暂停/卸载时立刻结算到目标状态。 */
  let fallbackFadeTimer = 0

  function createTemplate(src: string) {
    const audio = new Audio(src)
    audio.preload = 'auto'
    audio.load()
    return audio
  }

  const effectPreloadTasks = new Map<string, Promise<void>>()
  const effectLoaded = new Set<string>()
  /** 正在预加载或已成功预加载的 AI 声线（避免同一套重复拉 39 条；失败后移除，后续可补拉）。 */
  const requestedVoicePacks = new Set<AiVoicePackId>()

  async function preloadEffect(name: string) {
    if (effectLoaded.has(name)) return
    const pending = effectPreloadTasks.get(name)
    if (pending) return pending
    const task = (async () => {
      try {
        const response = await fetch(`${AUDIO_BASE}${name}`, { cache: 'force-cache' })
        if (!response.ok) throw new Error(`Failed to preload audio: ${name}`)
        const objectUrl = URL.createObjectURL(await response.blob())
        effectObjectUrls.add(objectUrl)
        effectTemplates.set(name, createTemplate(objectUrl))
        effectLoaded.add(name)
      } catch {
        // 单个资源异常时保留网络地址回退，避免阻断整局游戏；环境无 Audio（测试/卸载）时直接放弃该条预加载。
        try {
          effectTemplates.set(name, createTemplate(`${AUDIO_BASE}${name}`))
        } catch {
          // 播放时 playEffect 会自行 new Audio，不依赖预加载模板
        }
      } finally {
        effectPreloadTasks.delete(name)
      }
    })()
    effectPreloadTasks.set(name, task)
    return task
  }

  // 主动 fetch 才能确保移动浏览器完整下载资源；单纯 audio.preload 可能被系统忽略。
  const effectsReady = Promise.all(EFFECT_AUDIO_FILES.map(preloadEffect)).then(() => {})

  // 保持预加载任务活跃，但不让网络请求阻塞牌桌首次渲染。
  void effectsReady

  /**
   * 按需预加载 AI 声线（每套 39 条）：只在牌桌名单确定/换人时加载这一桌用到的 3 套，
   * 不再首屏后台把 12 套 468 条全拉一遍；某套还没加载完就用到时，playEffect 会自动走网络地址回退，不卡动作。
   */
  function preloadVoicePacks(packs: readonly AiVoicePackId[]): Promise<void> {
    const targets = packs.filter((pack) => AI_VOICE_PACKS.includes(pack) && !requestedVoicePacks.has(pack))
    if (!targets.length) return Promise.resolve()
    for (const pack of targets) requestedVoicePacks.add(pack)
    const releaseFailed = () => {
      // 任一文件未成功即释放整套声线占位：下次调用/播放时只补拉失败条目（已成功的会直接跳过）。
      for (const pack of targets) {
        if (voicePackAudioFiles(pack).some((name) => !effectLoaded.has(name))) requestedVoicePacks.delete(pack)
      }
    }
    return effectsReady
      .then(async () => {
        for (const pack of targets) {
          await Promise.all(voicePackAudioFiles(pack).map(preloadEffect))
        }
        releaseFailed()
      })
      .catch(() => {
        // 预加载失败不阻断游戏；播放时会回退到网络地址，并保留后续补拉机会
        releaseFailed()
      })
  }

  /** 按整桌四人名单预加载实际会用到的 AI 声线（同桌防撞声后每桌 3 套）。 */
  function preloadTableVoices(playerNames: readonly (string | null | undefined)[]): Promise<void> {
    return preloadVoicePacks(tableAiVoicePacks(playerNames))
  }

  function playEffect(name: string, volume = 1, onFinish?: () => void): EffectAudio | null {
    if (!soundOn.value || !effectsOn.value || !name) return null
    // 报牌一次只留最新一条：旧报牌还没播完就叠上新牌名，会把上一张听成这一张。
    if (TILE_VOICE_NAME.test(name)) stopTileVoices()
    const template = effectTemplates.get(name)
    // 用到还没预加载的声线（刚换上的对手，或上次预加载失败只剩网络回退模板）时补拉这一套，本次先走回退。
    const voicePack = /^voices\/([^/]+)\//.exec(name)?.[1] as AiVoicePackId | undefined
    if ((!template || !effectLoaded.has(name)) && voicePack && AI_VOICE_PACKS.includes(voicePack)) {
      void preloadVoicePacks([voicePack])
    }
    const audio = (template
      ? template.cloneNode(true)
      : new Audio(`${AUDIO_BASE}${name}`)) as EffectAudio
    audio.preload = 'auto'
    audio.volume = volume
    if(audio.dataset)audio.dataset.effectName=name
    activeEffects.add(audio)
    let finished = false
    const release = () => {
      if (finished) return
      finished = true
      activeEffects.delete(audio)
      onFinish?.()
    }
    audio.__releaseEffect = release
    audio.addEventListener('ended', release, { once: true })
    audio.addEventListener('error', release, { once: true })
    audio.play().catch(release)
    return audio
  }

  function playEffectAndWait(name: string, volume = 1): Promise<void> {
    if (!soundOn.value || !effectsOn.value || !name) return Promise.resolve()
    return new Promise<void>((resolve) => {
      let timeoutId: number | undefined
      const finish = () => {
        if (timeoutId !== undefined) globalThis.clearTimeout(timeoutId)
        resolve()
      }
      const audio = playEffect(name, volume, finish)
      if (!audio) {
        finish()
        return
      }
      // Audio loading/decoding is decorative and must never block the game timeline.
      timeoutId = globalThis.setTimeout(() => {
        audio.__releaseEffect?.()
        finish()
      }, EFFECT_WAIT_TIMEOUT_MS)
    })
  }

  function applyFallbackVolumes() {
    for (const track of fallbackTracks) track.element.volume = BGM_VOLUME * track.fade
  }

  function ensureAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null
    if (!audioContext) {
      const Ctor = window.AudioContext || (window as any).webkitAudioContext
      if (!Ctor) return null
      try {
        audioContext = new Ctor()
      } catch {
        return null
      }
    }
    return audioContext
  }

  /** BGM 主动下载并解码（移动端 preload='auto' 可能被忽略）。首次用户交互时触发：
   *  同步创建/恢复 AudioContext（手势内解锁自动播放策略），fetch+decode 在后台完成。 */
  async function loadBgmBuffer(file: string): Promise<AudioBuffer | null> {
    const cached = bgmBuffers.get(file)
    if (cached) return cached
    const ctx = ensureAudioContext()
    if (!ctx) return null
    try {
      const response = await fetch(`${AUDIO_BASE}${file}`, { cache: 'force-cache' })
      if (!response.ok) throw new Error(`Failed to preload bgm: ${response.status}`)
      const buffer = await ctx.decodeAudioData(await response.arrayBuffer())
      bgmBuffers.set(file, buffer)
      return buffer
    } catch {
      return null
    }
  }

  function preloadBgm(): Promise<void> {
    if (bgmPreloadPromise) return bgmPreloadPromise
    const ctx = ensureAudioContext()
    if (ctx && ctx.state === 'suspended') void ctx.resume()
    bgmPreloadPromise = (async () => {
      if (await loadBgmBuffer(DEFAULT_BGM_FILE)) {
        bgmWebAudio = true
        return
      }
      // 无 Web Audio 或解码失败：改用 object URL 喂给 HTMLAudio，避免只靠网络地址。
      try {
        const response = await fetch(`${AUDIO_BASE}${DEFAULT_BGM_FILE}`, { cache: 'force-cache' })
        if (!response.ok) throw new Error(`Failed to preload bgm: ${response.status}`)
        const blob = new Blob([await response.arrayBuffer()], { type: 'audio/ogg' })
        const objectUrl = URL.createObjectURL(blob)
        effectObjectUrls.add(objectUrl)
        bgmFallbackSrc = objectUrl
      } catch {
        // 解码/下载失败：保持 HTMLAudio 网络地址回退
      }
    })()
    return bgmPreloadPromise
  }

  function removeBgmPrimeListeners() {
    window.removeEventListener('pointerdown', primeBgm)
    window.removeEventListener('keydown', primeBgm)
    window.removeEventListener('touchstart', primeBgm)
  }

  function primeBgm() {
    removeBgmPrimeListeners()
    void preloadBgm()
  }

  onMounted(() => {
    window.addEventListener('pointerdown', primeBgm, { once: true, passive: true })
    window.addEventListener('keydown', primeBgm, { once: true })
    window.addEventListener('touchstart', primeBgm, { once: true, passive: true })
  })

  // Web Audio 无缝循环：BufferSource.loop 在缓冲区边界样本级拼接，无 HTMLAudio 的卡顿。
  // 换曲顺序：旧轨先线性淡到 0 → 停旧轨 → 新轨从 0 线性淡起（中点 0.5）。
  const FADE_CURVE_STEPS = 64
  function fadeCurve(from: number, to: number, steps = FADE_CURVE_STEPS) {
    const curve = new Float32Array(steps + 1)
    for (let index = 0; index <= steps; index += 1) curve[index] = from + (to - from) * (index / steps)
    curve[0] = from
    curve[steps] = to
    return curve
  }

  /** 曲线优先；个别浏览器拒绝曲线调度时退回等效斜坡，绝不把新轨留在 0 增益。 */
  function scheduleFade(param: AudioParam, from: number, to: number, startTime: number, duration: number) {
    try {
      param.setValueCurveAtTime(fadeCurve(from, to), startTime, duration)
    } catch {
      param.cancelScheduledValues(startTime)
      param.setValueAtTime(from, startTime)
      param.linearRampToValueAtTime(to, startTime + duration)
    }
  }

  function stopWebBgmTrack(track: { source: AudioBufferSourceNode; gain: GainNode }) {
    try { track.source.stop() } catch { /* 已停止 */ }
    track.source.disconnect()
    track.gain.disconnect()
  }

  /** 收掉所有 Web Audio BGM 轨（在播的 + 正在淡出的）。不变量：同一时刻只有一条 BGM。 */
  function stopAllWebBgmTracks() {
    if (webBgmSwapTimer) { globalThis.clearTimeout(webBgmSwapTimer); webBgmSwapTimer = 0 }
    if (pendingWebBgmTrack) { stopWebBgmTrack(pendingWebBgmTrack); pendingWebBgmTrack = null }
    if (webBgmTrack) { stopWebBgmTrack(webBgmTrack); webBgmTrack = null }
  }

  /** 起一条新轨（从 0 线性淡起；fadeInSeconds=0 直接满音量）。 */
  function startWebBgmTrack(file: string, buffer: AudioBuffer, fadeInSeconds: number) {
    const ctx = ensureAudioContext()
    if (!ctx) return
    // 不变量：同一时刻只有一条在播 BGM。调用方漏停旧轨时也必须先收干净——
    // 只覆盖 webBgmTrack 引用会让旧轨继续以满音量播放且再也停不掉（"多次开局多重 BGM" 的根因）。
    if (webBgmTrack) stopAllWebBgmTracks()
    if (ctx.state === 'suspended') void ctx.resume()
    if (!bgmGain) {
      bgmGain = ctx.createGain()
      bgmGain.gain.value = BGM_VOLUME
      bgmGain.connect(ctx.destination)
    }
    const now = ctx.currentTime
    const gain = ctx.createGain()
    if (fadeInSeconds > 0) scheduleFade(gain.gain, 0, 1, now, fadeInSeconds)
    else gain.gain.setValueAtTime(1, now)
    gain.connect(bgmGain)
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = true
    source.connect(gain)
    source.start(0)
    webBgmTrack = { file, source, gain }
  }

  /** 顺序切换：旧轨淡到 0 后才停，随后新轨才起（两曲不重叠）。 */
  function switchWebBgmTrack(file: string, buffer: AudioBuffer, outSeconds: number, inSeconds: number) {
    // 上一次切换还没换完就被打断：立刻收掉在淡出的那条，避免两条旧轨叠加。
    if (webBgmSwapTimer) { globalThis.clearTimeout(webBgmSwapTimer); webBgmSwapTimer = 0 }
    if (pendingWebBgmTrack) { stopWebBgmTrack(pendingWebBgmTrack); pendingWebBgmTrack = null }
    const outgoing = webBgmTrack
    webBgmTrack = null
    if (!outgoing || outSeconds <= 0) {
      if (outgoing) stopWebBgmTrack(outgoing)
      startWebBgmTrack(file, buffer, inSeconds)
      return
    }
    const ctx = ensureAudioContext()
    if (!ctx) { stopWebBgmTrack(outgoing); startWebBgmTrack(file, buffer, inSeconds); return }
    const now = ctx.currentTime
    outgoing.gain.gain.cancelScheduledValues(now)
    scheduleFade(outgoing.gain.gain, outgoing.gain.gain.value, 0, now, outSeconds)
    pendingWebBgmTrack = outgoing
    webBgmSwapTimer = globalThis.setTimeout(() => {
      webBgmSwapTimer = 0
      pendingWebBgmTrack = null
      stopWebBgmTrack(outgoing)
      startWebBgmTrack(file, buffer, inSeconds)
    }, Math.ceil(outSeconds * 1_000) + 60)
  }

  function fallbackTrackFor(file: string) {
    const existing = fallbackTracks.find(track => track.file === file)
    if (existing) return existing
    const element = new Audio(`${AUDIO_BASE}${file}`)
    element.preload = 'auto'
    element.loop = true
    element.volume = 0
    const track: FallbackTrack = { file, element, fade: 0 }
    fallbackTracks.push(track)
    return track
  }

  /** 默认 BGM 若已预下载成 object URL，优先用它（离线/隐私模式下的解码回退）。 */
  function usePreloadedFallbackSrc(track: FallbackTrack) {
    if (track.file !== DEFAULT_BGM_FILE || !bgmFallbackSrc) return
    if (track.element.src === bgmFallbackSrc) return
    track.element.src = bgmFallbackSrc
  }

  function stopFallbackTrack(track: FallbackTrack) {
    track.fade = 0
    track.element.pause()
    // 默认 BGM 元素常驻（恢复播放与静音开关都复用它），换曲产生的元素用完即弃。
    if (track.element === bgm) { track.element.volume = BGM_VOLUME; return }
    const index = fallbackTracks.indexOf(track)
    if (index >= 0) fallbackTracks.splice(index, 1)
  }

  /** 立刻结束换曲斜坡：目标曲目满音量，其余停掉（暂停 BGM、卸载时调用）。 */
  function settleFallbackBgm(file: string) {
    if (fallbackFadeTimer) { globalThis.clearTimeout(fallbackFadeTimer); fallbackFadeTimer = 0 }
    for (const track of [...fallbackTracks]) {
      if (track.file === file) { usePreloadedFallbackSrc(track); track.fade = 1; continue }
      if (track.fade > 0 || track.element !== bgm) stopFallbackTrack(track)
    }
    applyFallbackVolumes()
  }

  /** 新曲从 0 线性淡起（中点 0.5）；fadeInSeconds=0 直接满音量。 */
  function fadeInFallbackBgm(file: string, fadeInSeconds: number) {
    const incoming = fallbackTrackFor(file)
    usePreloadedFallbackSrc(incoming)
    incoming.fade = 0
    applyFallbackVolumes()
    incoming.element.play().catch(() => {})
    if (fadeInSeconds <= 0) { incoming.fade = 1; applyFallbackVolumes(); return }
    const startedAt = Date.now()
    const step = () => {
      const progress = Math.min(1, (Date.now() - startedAt) / (fadeInSeconds * 1_000))
      incoming.fade = progress
      applyFallbackVolumes()
      if (progress < 1) { fallbackFadeTimer = globalThis.setTimeout(step, BGM_FADE_STEP_MS); return }
      fallbackFadeTimer = 0
    }
    step()
  }

  /** 顺序切换：旧曲淡到 0 才停，随后新曲才从 0 淡起（两曲不重叠）。 */
  function switchFallbackBgm(file: string, outSeconds: number, inSeconds: number) {
    if (fallbackFadeTimer) { globalThis.clearTimeout(fallbackFadeTimer); fallbackFadeTimer = 0 }
    const outgoing = fallbackTracks.filter(track => track.file !== file && track.fade > 0)
    if (!outgoing.length || outSeconds <= 0) {
      outgoing.forEach(stopFallbackTrack)
      fadeInFallbackBgm(file, inSeconds)
      return
    }
    const starts = outgoing.map(track => track.fade)
    const startedAt = Date.now()
    const stepOut = () => {
      const progress = Math.min(1, (Date.now() - startedAt) / (outSeconds * 1_000))
      outgoing.forEach((track, index) => { track.fade = starts[index] * (1 - progress) })
      applyFallbackVolumes()
      if (progress < 1) { fallbackFadeTimer = globalThis.setTimeout(stepOut, BGM_FADE_STEP_MS); return }
      fallbackFadeTimer = 0
      outgoing.forEach(stopFallbackTrack)
      fadeInFallbackBgm(file, inSeconds)
    }
    stepOut()
  }

  async function applyBgmTrack(file: string, fadeSeconds: number) {
    // 总时长拆成「先淡出再淡入」两段；0 表示立即切换（开局起步）。
    const outSeconds = fadeSeconds > 0 ? fadeSeconds * BGM_FADE_OUT_RATIO : 0
    const inSeconds = fadeSeconds > 0 ? fadeSeconds * (1 - BGM_FADE_OUT_RATIO) : 0
    if (bgmWebAudio) {
      const buffer = await loadBgmBuffer(file)
      if (buffer) { switchWebBgmTrack(file, buffer, outSeconds, inSeconds); return }
    }
    switchFallbackBgm(file, outSeconds, inSeconds)
  }

  /** 预热一条 BGM：Web Audio 下解码进缓存，回退路径下预建元素让浏览器先下载。 */
  function preloadBgmTrack(file: string) {
    if (ensureAudioContext()) { void loadBgmBuffer(file); return }
    usePreloadedFallbackSrc(fallbackTrackFor(file))
  }

  function persistPreferences() {
    persistAudioPreferences({
      soundOn: soundOn.value,
      bgmOn: bgmOn.value,
      effectsOn: effectsOn.value,
      bgmTrack: bgmTrack.value,
    })
  }

  /** 顺序切换循环 BGM（旧曲先淡到 0 停掉，新曲再从 0 淡起；同一时刻只有一条在播）。
   *  file 为 `audio/` 下的文件名，fadeSeconds 是整段过渡总时长（缺省见 BGM_SWITCH_FADE_SECONDS）。 */
  function fadeToBgm(file: string, fadeSeconds = BGM_SWITCH_FADE_SECONDS) {
    if (!isBgmTrackFile(file)) return
    if (file === bgmTrackFile) { bgmTrack.value = file; return }
    bgmTrackFile = file
    bgmTrack.value = file
    persistPreferences()
    if (!bgmStarted.value || !soundOn.value || !bgmOn.value) return
    void applyBgmTrack(file, fadeSeconds)
  }

  /** 选择循环 BGM 曲目（设置面板/玩法层共用入口）：未开局时只记偏好，已开局才真正换曲。 */
  function setBgmTrack(file: string) {
    if (!isBgmTrackFile(file) || file === bgmTrackFile) return
    fadeToBgm(file)
  }

  /** 回到默认 BGM（bg.ogg）。 */
  function fadeToDefaultBgm(fadeSeconds = BGM_SWITCH_FADE_SECONDS) {
    fadeToBgm(DEFAULT_BGM_FILE, fadeSeconds)
  }

  // 玩法层通过注册表取端口，不必在 App.vue 里逐分支接线。
  const bgmPort: BgmTrackPort = { fadeTo: fadeToBgm, preload: preloadBgmTrack }
  bgmTrackPort = bgmPort

  async function startBgm() {
    bgmStarted.value = true
    if (!soundOn.value || !bgmOn.value) return
    await preloadBgm()   // 确保 buffer 就绪，避免开局静音
    if (!bgmStarted.value || !soundOn.value || !bgmOn.value) return
    // 开局起步不做淡入。BGM 跨局常驻（回大厅不中断），因此这里必须先确认「目标曲目是否已在播」：
    // 已经在播就续播（同一条轨），否则先收掉旧轨再起新轨，绝不能只是再起一条（见 startWebBgmTrack 的注释）。
    if (bgmWebAudio) {
      const buffer = bgmBuffers.get(bgmTrackFile)
      if (buffer) {
        if (webBgmTrack?.file === bgmTrackFile && !pendingWebBgmTrack && !webBgmSwapTimer) return
        stopAllWebBgmTracks()
        startWebBgmTrack(bgmTrackFile, buffer, 0)
        return
      }
      // 目标曲目没有解码缓存：走回退路径接管，同时确保不留下仍在播的 Web Audio 轨。
      stopAllWebBgmTracks()
    }
    await applyBgmTrack(bgmTrackFile, 0)
  }

  /** 收掉仍在播放的牌名报牌语音（不影响吃碰杠胡等动作喊话与其它音效）。 */
  function stopTileVoices() {
    for (const audio of [...activeEffects]) {
      if (!TILE_VOICE_NAME.test(audio.dataset?.effectName ?? '')) continue
      audio.pause()
      try { audio.currentTime = 0 } catch { /* 只读媒体元素 */ }
      audio.__releaseEffect?.()
    }
  }

  function stopEffects() {
    activeEffects.forEach((audio) => {
      audio.pause()
      audio.currentTime = 0
      audio.__releaseEffect?.()
    })
    activeEffects.clear()
  }

  watch([soundOn, bgmOn, effectsOn], ([globalEnabled, bgmEnabled, effectsEnabled]) => {
    persistPreferences()

    if (!globalEnabled || !bgmEnabled) {
      // Web Audio：suspend 保留播放位置，再次开启时 resume 无缝续播
      if (bgmWebAudio) void audioContext?.suspend()
      else {
        // 回退路径：先把在飞的换曲斜坡结算到目标曲目，再整体静音，避免斜坡回调在后台继续跑。
        settleFallbackBgm(bgmTrackFile)
        fallbackTracks.filter(track => track.fade > 0 || track.element === bgm).forEach(track => track.element.pause())
      }
    } else if (bgmStarted.value) {
      if (bgmWebAudio && audioContext) {
        if (audioContext.state === 'suspended') void audioContext.resume()
        // 换曲进行中（旧轨在淡出）不要插一条新轨，等换轨定时器把它接上。
        if (!webBgmTrack && !webBgmSwapTimer) void applyBgmTrack(bgmTrackFile, 0)
      } else {
        const current = fallbackTrackFor(bgmTrackFile)
        usePreloadedFallbackSrc(current)
        current.element.play().catch(() => {})
      }
    }

    if (!globalEnabled || !effectsEnabled) stopEffects()
  })

  onBeforeUnmount(() => {
    removeBgmPrimeListeners()
    if (bgmTrackPort === bgmPort) bgmTrackPort = null
    if (bgmWebAudio) {
      stopAllWebBgmTracks()
      void audioContext?.close()
      audioContext = null
    } else {
      if (fallbackFadeTimer) { globalThis.clearTimeout(fallbackFadeTimer); fallbackFadeTimer = 0 }
      fallbackTracks.forEach(track => track.element.pause())
    }
    stopEffects()
    effectObjectUrls.forEach((url) => URL.revokeObjectURL(url))
    effectObjectUrls.clear()
    effectTemplates.clear()
  })

  return {
    soundOn,
    bgmOn,
    effectsOn,
    bgmTrack,
    setBgmTrack,
    playEffect,
    playEffectAndWait,
    preloadVoicePacks,
    preloadTableVoices,
    startBgm,
    preloadBgm,
    preloadBgmTrack,
    fadeToBgm,
    fadeToDefaultBgm,
  }
}
