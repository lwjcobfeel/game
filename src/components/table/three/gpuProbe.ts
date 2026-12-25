/**
 * 浏览器 GPU 能力探测。
 *
 * 360 等国产双核浏览器 / 旧版 Chromium 在关闭「使用硬件加速」或显卡驱动被拉黑时，
 * WebGL 会静默回退到 SwiftShader（CPU 软件光栅化）。这时主线程脚本和 rAF 间隔都正常，
 * 但 GPU 进程画一帧 PBR 牌桌要 500–600ms，用户看到的就是整屏卡成幻灯片。
 * 只能靠 WEBGL_debug_renderer_info 读到的渲染器字符串来识别。
 */

export interface GpuProbeResult {
  /** WebGL 是否由 CPU 软件光栅化（SwiftShader / llvmpipe / Basic Render 等） */
  software: boolean
  /** 未混淆的 WebGL 渲染器字符串（拿不到时为空字符串） */
  renderer: string
  /** 是否 360 系浏览器（部分版本 UA 保留 360 标识，极速浏览器 X 则伪装成纯 Chrome） */
  is360: boolean
  /** Chromium 内核主版本（拿不到为 0） */
  chromiumMajor: number
}

const SOFTWARE_RENDERER_RE = /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic|mesa offscreen|subzero|swangle/i

let cached: GpuProbeResult | null = null

function readWebglRenderer(): string {
  if (typeof document === 'undefined') return ''
  let gl: WebGLRenderingContext | WebGL2RenderingContext | null = null
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    gl = canvas.getContext('webgl2') as WebGL2RenderingContext | null
      ?? canvas.getContext('webgl') as WebGLRenderingContext | null
    if (!gl) return ''
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    const renderer = ext
      ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)
      : gl.getParameter(gl.RENDERER)
    return typeof renderer === 'string' ? renderer : ''
  } catch {
    return ''
  } finally {
    // 及时释放探测用的临时上下文，避免占用浏览器有限的 WebGL 上下文名额。
    try {
      gl?.getExtension('WEBGL_lose_context')?.loseContext()
    } catch { /* 忽略 */ }
  }
}

export function probeGpu(search = typeof window !== 'undefined' ? window.location.search : ''): GpuProbeResult {
  if (cached) return cached
  const force = new URLSearchParams(search).get('gpu')
  const renderer = readWebglRenderer()
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  const chromeMatch = /Chrome\/(\d+)/.exec(ua)
  const detectedSoftware = SOFTWARE_RENDERER_RE.test(renderer)
  const software = force === 'sw' ? true : force === 'hw' ? false : detectedSoftware
  cached = {
    software,
    renderer,
    is360: /360SE|360EE|360Chrome|QIHU 360|360\s*(?:安全|极速)/i.test(ua),
    chromiumMajor: chromeMatch ? Number(chromeMatch[1]) : 0,
  }
  return cached
}
