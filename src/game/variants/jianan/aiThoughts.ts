// 牌桌上 AI 气泡的状态容器：保存每个 AI 座位当前正在说的那句话。
// 只负责「短暂显示」——词句与时长都来自 aiThought.ts 的真实评估事实。
import { shallowRef } from 'vue'
import type { AiThought } from './aiThought'

export interface SeatThought extends AiThought {
  seat: number
  id: number
}

/** 座位号 → 当前气泡。座位 1-3 为 AI。 */
export const seatThoughts = shallowRef<Record<number, SeatThought>>({})

let sequence = 0
const timers = new Map<number, ReturnType<typeof setTimeout>>()

/** 发布一条气泡；同座位新话顶掉旧话。显示时长 = 阅读时间 + 本次思考停顿。 */
export function publishAiThought(seat: number, thought: AiThought | null | undefined): void {
  if (!thought || !thought.text) return
  const id = ++sequence
  seatThoughts.value = {
    ...seatThoughts.value,
    [seat]: { ...thought, seat, id },
  }
  const previous = timers.get(seat)
  if (previous !== undefined) clearTimeout(previous)
  const hold = 1500 + Math.max(0, thought.delayMs)
  timers.set(seat, setTimeout(() => {
    timers.delete(seat)
    if (seatThoughts.value[seat]?.id !== id) return
    const next = { ...seatThoughts.value }
    delete next[seat]
    seatThoughts.value = next
  }, hold))
}

/** 清空全部气泡（新一局/回大厅）。 */
export function clearAiThoughts(): void {
  for (const timer of timers.values()) clearTimeout(timer)
  timers.clear()
  if (Object.keys(seatThoughts.value).length) seatThoughts.value = {}
}
