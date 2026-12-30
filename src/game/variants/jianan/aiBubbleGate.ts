// key 模式气泡节流闸门：让 AI 只在真正值得开口的节点说话。
//
// 为什么需要它：AI 每回合都会产出 thought（停顿节奏照常使用），但「听牌」「危险张」
// 「对手威胁」「换路线」这些条件在听牌/残局后会连续多回合成立。如果每次决策都冒泡，
// 玩家看到的就是每打一张牌都在说话。这里按「每手牌一类事件只说一次 + 本席冷却」压下来：
//   - 胡 / 杠 / 碰：动作事件，照常出声（一局可多次）；
//   - 听牌 / 忍一手：每手牌各一次，不受冷却限制（真正的转折点）；
//   - 换路线 / 危险张 / 对手威胁：每手牌各一次，且距上次开口至少 KEY_BUBBLE_MIN_QUIET 次本席决策；
//   - 吃 / 普通碎碎念 / 做大牌：key 模式不单独冒泡。
import type { AiThought, AiThoughtEvent } from './aiThought'
import type { AiBubbleMode } from './aiStrategyConfig'

/** 两条非动作气泡之间至少隔多少次本席决策（含过牌/吃碰判断）。 */
export const KEY_BUBBLE_MIN_QUIET = 4

export interface AiBubbleGateState {
  /** 距上次开口已经过的本席决策数（每次判断先 +1）。 */
  quietActions: number
  /** 本手牌已经说过的一次性事件。 */
  spoken: AiThoughtEvent[]
}

export function createAiBubbleGateState(): AiBubbleGateState {
  return { quietActions: 0, spoken: [] }
}

/** 换手牌 / 回大厅时清空：下一局重新从安静开始。 */
export function resetAiBubbleGateState(state: AiBubbleGateState): void {
  state.quietActions = 0
  state.spoken.length = 0
}

const ALWAYS_ACTIONS: readonly AiThoughtEvent[] = ['win', 'gang', 'peng']
const ONCE_WITHOUT_COOLDOWN: readonly AiThoughtEvent[] = ['ready', 'guard']
const ONCE_WITH_COOLDOWN: readonly AiThoughtEvent[] = ['route', 'danger', 'threat']

function fallbackEvent(thought: AiThought): AiThoughtEvent {
  switch (thought.action) {
    case 'win': return 'win'
    case 'gang': return 'gang'
    case 'peng': return 'peng'
    case 'chi': return 'chi'
    default: return 'ordinary'
  }
}

/**
 * 每次本席决策调用一次（即使 thought 为空/没台词也要调，用于累计冷却）。
 * 返回 true 表示这句话可以出现在气泡里。
 */
export function admitAiBubble(
  thought: AiThought | null | undefined,
  mode: AiBubbleMode,
  state: AiBubbleGateState,
): boolean {
  state.quietActions += 1
  if (!thought || !thought.text) return false
  if (mode === 'off') return false
  if (mode === 'full') return true
  const event = thought.event ?? fallbackEvent(thought)
  if (ALWAYS_ACTIONS.includes(event)) {
    state.quietActions = 0
    return true
  }
  if (ONCE_WITHOUT_COOLDOWN.includes(event)) {
    if (state.spoken.includes(event)) return false
    state.spoken.push(event)
    state.quietActions = 0
    return true
  }
  if (!ONCE_WITH_COOLDOWN.includes(event)) return false
  if (state.spoken.includes(event)) return false
  if (state.quietActions < KEY_BUBBLE_MIN_QUIET) return false
  state.spoken.push(event)
  state.quietActions = 0
  return true
}
