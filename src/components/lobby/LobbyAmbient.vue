<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'

type Rgb = [number, number, number]
type ParticleMode = 'dust' | 'confetti' | 'none'

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  alpha: number
  phase: number
  twinkle: number
  sway: number
  sprite: number
  rot: number
  spin: number
}

const rootRef = ref<HTMLDivElement | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)
let dispose: (() => void) | null = null

const FALLBACK_ACCENT: Rgb = [223, 189, 104]
const FALLBACK_SECONDARY: Rgb = [121, 164, 135]

function parseColor(raw: string, fallback: Rgb): Rgb {
  const value = raw.trim()
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value)
  if (hex) {
    const h = hex[1]
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
    return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)]
  }
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(value)
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
  return fallback
}

/** 预渲染粒子贴图：dust 用径向柔光圆点，confetti 用实心小纸片（绘制时再旋转/压缩）。 */
function makeSprite(color: Rgb, soft: boolean): HTMLCanvasElement {
  const size = 48
  const sprite = document.createElement('canvas')
  sprite.width = size
  sprite.height = size
  const ctx = sprite.getContext('2d')
  if (!ctx) return sprite
  const [r, g, b] = color
  if (soft) {
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
    gradient.addColorStop(0, `rgba(${r},${g},${b},1)`)
    gradient.addColorStop(.22, `rgba(${r},${g},${b},.92)`)
    gradient.addColorStop(.48, `rgba(${r},${g},${b},.3)`)
    gradient.addColorStop(1, `rgba(${r},${g},${b},0)`)
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, size, size)
  } else {
    ctx.fillStyle = `rgb(${r},${g},${b})`
    ctx.fillRect(12, 12, size - 24, size - 24)
  }
  return sprite
}

function rnd(min: number, max: number): number {
  return min + Math.random() * (max - min)
}

onMounted(() => {
  const root = rootRef.value
  const canvas = canvasRef.value
  if (!root || !canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  // 复用主题系统预留的 data-theme-particle：墨玉/红木为金色光尘，欢乐麻将为主题彩纸。
  const mode = (root.closest<HTMLElement>('.game-app')?.dataset.themeParticle ?? 'dust') as ParticleMode
  if (mode === 'none') return

  const style = getComputedStyle(root)
  const accent = parseColor(style.getPropertyValue('--theme-accent'), FALLBACK_ACCENT)
  const secondary = parseColor(style.getPropertyValue('--theme-accent-secondary'), FALLBACK_SECONDARY)
  const positive = parseColor(style.getPropertyValue('--theme-positive'), FALLBACK_SECONDARY)
  const palette: Rgb[] = mode === 'confetti'
    ? [accent, secondary, positive, [255, 244, 214]]
    : [accent, accent, accent, secondary]
  const sprites = palette.map((color) => makeSprite(color, mode === 'dust'))

  let width = 0
  let height = 0
  let particles: Particle[] = []
  let raf = 0
  let last = 0
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const coarse = window.matchMedia('(hover: none) and (pointer: coarse)').matches

  const spawn = (particle: Particle, fromTop = false): void => {
    particle.x = rnd(0, width)
    particle.phase = rnd(0, Math.PI * 2)
    particle.twinkle = rnd(.45, 1.3)
    particle.sway = rnd(4, 15)
    if (mode === 'confetti') {
      particle.y = fromTop ? rnd(-30, -8) : rnd(0, height)
      particle.vx = rnd(-8, 10)
      particle.vy = rnd(10, 26)
      particle.size = rnd(4, 8)
      particle.alpha = rnd(.32, .7)
      particle.spin = rnd(-1.8, 1.8)
      particle.rot = rnd(0, Math.PI * 2)
      particle.sprite = Math.floor(Math.random() * sprites.length)
    } else {
      particle.y = fromTop ? height + rnd(6, 30) : rnd(0, height)
      particle.vx = rnd(-3, 3)
      particle.vy = -rnd(4, 12)
      particle.size = rnd(6, 14)
      particle.alpha = rnd(.22, .6)
      particle.spin = 0
      particle.rot = 0
      particle.sprite = Math.random() < .84 ? 0 : 1 + Math.floor(Math.random() * (sprites.length - 1))
    }
  }

  const seed = (): void => {
    const area = width * height
    let count = mode === 'confetti'
      ? Math.round(Math.min(34, Math.max(14, area / 26000)))
      : Math.round(Math.min(38, Math.max(16, area / 24000)))
    if (width < 720 || height < 520) count = Math.min(count, mode === 'confetti' ? 16 : 14)
    if (coarse) count = Math.max(10, Math.round(count * .7))
    particles = Array.from({ length: count }, () => {
      const particle = {} as Particle
      spawn(particle)
      return particle
    })
  }

  const draw = (dt: number): void => {
    ctx.clearRect(0, 0, width, height)
    ctx.globalCompositeOperation = mode === 'dust' ? 'lighter' : 'source-over'
    for (const p of particles) {
      if (dt > 0) {
        p.phase += dt * p.twinkle
        if (mode === 'confetti') {
          p.rot += p.spin * dt
          p.x += (p.vx + Math.sin(p.phase * 1.3) * p.sway) * dt
          p.y += (p.vy + Math.cos(p.phase) * 2) * dt
          if (p.y > height + 16) spawn(p, true)
          if (p.x < -20) p.x = width + 20
          else if (p.x > width + 20) p.x = -20
        } else {
          p.x += (p.vx + Math.sin(p.phase) * p.sway) * dt
          p.y += p.vy * dt
          if (p.y < -24) spawn(p, true)
          if (p.x < -24) p.x = width + 24
          else if (p.x > width + 24) p.x = -24
        }
      }
      const sprite = sprites[p.sprite % sprites.length]
      let alpha = p.alpha
      if (dt > 0) alpha *= mode === 'dust' ? .58 + .42 * Math.sin(p.phase * 1.6) : .82 + .18 * Math.sin(p.phase)
      if (alpha <= .02) continue
      ctx.globalAlpha = alpha
      if (mode === 'confetti') {
        const squash = .55 + .45 * Math.abs(Math.sin(p.phase * 1.1))
        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.rotate(p.rot)
        ctx.drawImage(sprite, -p.size / 2, (-p.size * squash) / 2, p.size, p.size * squash)
        ctx.restore()
      } else {
        ctx.drawImage(sprite, p.x - p.size, p.y - p.size, p.size * 2, p.size * 2)
      }
    }
    ctx.globalAlpha = 1
  }

  const loop = (now: number): void => {
    if (last === 0) last = now
    const dt = Math.min(.05, (now - last) / 1000)
    last = now
    draw(dt)
    raf = requestAnimationFrame(loop)
  }

  const start = (): void => {
    if (raf || document.hidden) return
    if (reduceMotion.matches) {
      draw(0)
      return
    }
    last = 0
    raf = requestAnimationFrame(loop)
  }

  const stop = (): void => {
    if (raf) cancelAnimationFrame(raf)
    raf = 0
  }

  const resize = (): void => {
    const rect = root.getBoundingClientRect()
    const w = Math.max(1, Math.round(rect.width))
    const h = Math.max(1, Math.round(rect.height))
    if (w === width && h === height) return
    width = w
    height = h
    const dpr = Math.min(window.devicePixelRatio || 1, coarse ? 1.5 : 2)
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    seed()
    // 不播放动画（reduced-motion / 后台）时也保留一帧静态光尘。
    if (!raf) draw(0)
  }

  const onVisibility = (): void => {
    if (document.hidden) stop()
    else start()
  }
  const onMotionChange = (): void => {
    stop()
    if (reduceMotion.matches) draw(0)
    else start()
  }

  const observer = new ResizeObserver(() => resize())
  observer.observe(root)
  document.addEventListener('visibilitychange', onVisibility)
  reduceMotion.addEventListener('change', onMotionChange)

  resize()
  start()

  dispose = () => {
    stop()
    observer.disconnect()
    document.removeEventListener('visibilitychange', onVisibility)
    reduceMotion.removeEventListener('change', onMotionChange)
  }
})

onBeforeUnmount(() => {
  dispose?.()
  dispose = null
})
</script>

<template>
  <div ref="rootRef" class="lobby-ambient" aria-hidden="true">
    <span class="lobby-ambient-glow lobby-ambient-glow--warm"></span>
    <span class="lobby-ambient-glow lobby-ambient-glow--jade"></span>
    <span class="lobby-ambient-glyph lobby-ambient-glyph--fa">發</span>
    <span class="lobby-ambient-glyph lobby-ambient-glyph--zhong">中</span>
    <canvas ref="canvasRef" class="lobby-ambient-canvas"></canvas>
  </div>
</template>

<style scoped>
/* 大厅氛围层：两团呼吸光晕 + 淡金描边字水印 + 粒子画布，整体位于内容之下、不接收指针事件。 */
.lobby-ambient {
  position: absolute;
  z-index: 0;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  contain: layout paint;
}
.lobby-ambient-canvas {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
}
.lobby-ambient-glow {
  position: absolute;
  border-radius: 50%;
  will-change: transform, opacity;
}
.lobby-ambient-glow--warm {
  left: -14%;
  bottom: -30%;
  width: min(66vmax, 880px);
  height: min(66vmax, 880px);
  background: radial-gradient(circle, color-mix(in srgb, var(--theme-accent) 18%, transparent) 0%, color-mix(in srgb, var(--theme-accent) 7%, transparent) 36%, transparent 68%);
  animation: lobby-ambient-breathe-a 18s ease-in-out infinite alternate;
}
.lobby-ambient-glow--jade {
  right: -12%;
  top: -32%;
  width: min(58vmax, 780px);
  height: min(58vmax, 780px);
  background: radial-gradient(circle, color-mix(in srgb, var(--theme-accent-secondary) 16%, transparent) 0%, color-mix(in srgb, var(--theme-accent-secondary) 6%, transparent) 38%, transparent 70%);
  animation: lobby-ambient-breathe-b 22s ease-in-out infinite alternate;
}
.lobby-ambient-glyph {
  position: absolute;
  color: transparent;
  -webkit-text-stroke: 1px color-mix(in srgb, var(--theme-accent) 24%, transparent);
  font: 900 clamp(140px, 24vmin, 250px)/1 "ZCOOL XiaoWei", "Noto Serif SC", serif;
  user-select: none;
  will-change: transform;
}
.lobby-ambient-glyph--fa {
  left: 3%;
  bottom: 7%;
  animation: lobby-ambient-float 14s ease-in-out infinite alternate;
}
.lobby-ambient-glyph--zhong {
  right: 3%;
  top: 15%;
  animation: lobby-ambient-float 17s ease-in-out -5s infinite alternate-reverse;
}
@keyframes lobby-ambient-breathe-a {
  0% { transform: translate3d(0, 0, 0) scale(1); opacity: .72; }
  100% { transform: translate3d(5%, -4%, 0) scale(1.12); opacity: 1; }
}
@keyframes lobby-ambient-breathe-b {
  0% { transform: translate3d(0, 0, 0) scale(1.06); opacity: .66; }
  100% { transform: translate3d(-4%, 5%, 0) scale(.94); opacity: .96; }
}
@keyframes lobby-ambient-float {
  0% { transform: translate3d(0, 8px, 0) rotate(-2deg); }
  100% { transform: translate3d(0, -10px, 0) rotate(2deg); }
}
@container game (max-width: 900px) {
  .lobby-ambient-glyph { display: none; }
}
@container game (max-height: 460px) {
  .lobby-ambient-glyph { display: none; }
  .lobby-ambient-glow { opacity: .7; }
}
@media (prefers-reduced-motion: reduce) {
  .lobby-ambient-glow, .lobby-ambient-glyph { animation: none; }
}
</style>
