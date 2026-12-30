// 候选软选择：在「状态相同、分数接近」的候选中按 softmax 概率抽取。
//
// 与旧混合策略的区别：不是「固定概率随机换到第二/第三名」，而是分差越小越可能被选中、
// 分差越大越接近 0；温度由探索参数、性格多变度与桌面分差共同决定。
// 约定：random()=0 时永远选第一个（分数最高，调用方按分数降序传入），
// 这样注入 () => 0 的确定性调用与测试行为不变。

export interface SoftmaxCandidate {
  netScore: number
  index: number
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1, value))
}

/**
 * 从候选里软选一个。temperature 0~1；0 表示不软选（返回 null）。
 * items 需按分数从高到低排好；只有与最高分差在窗口内的候选参与抽取。
 */
export function softmaxPickCandidate<T extends SoftmaxCandidate>(
  items: readonly T[],
  temperature: number,
  random: () => number,
): T | null {
  const temp = clamp01(temperature)
  if (temp <= 0 || items.length < 2) return null
  const top = items[0]
  if (!top) return null
  // 窗口随温度增大：0.3 时约 11 分以内可进入候选池，0.8 时约 19 分。
  const window = 6 + temp * 16
  const scale = 3 + temp * 9
  const pool = [top]
  for (let i = 1; i < items.length; i += 1) {
    const item = items[i]
    if (!item) continue
    if (top.netScore - item.netScore > window) break
    pool.push(item)
  }
  if (pool.length < 2) return null
  const weights = pool.map((item) => Math.exp((item.netScore - top.netScore) / scale))
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  if (!(total > 0)) return null
  const rollValue = random()
  const roll = Number.isFinite(rollValue) ? clamp01(rollValue) : 0.5
  let cursor = 0
  for (let i = 0; i < pool.length; i += 1) {
    cursor += (weights[i] ?? 0) / total
    if (roll <= cursor) return pool[i] ?? top
  }
  return pool[pool.length - 1] ?? top
}

/**
 * 计算本次软选的有效温度：基础探索 × 性格多变度 × 桌面分差（落后更敢试、领先更求稳）。
 * mood 为 -1（落后）~1（领先）。
 */
export function effectiveExploration(
  exploration: number,
  variation: number,
  mood = 0,
): number {
  const base = clamp01(exploration)
  if (base <= 0) return 0
  const variety = 0.65 + clamp01(variation) * 0.7
  const moodScale = mood < 0 ? 1 + Math.min(0.35, -mood * 0.35) : 1 - Math.min(0.25, mood * 0.25)
  return clamp01(base * variety * moodScale)
}
