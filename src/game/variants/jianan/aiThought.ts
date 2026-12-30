// 「吉安推精」AI 的表层思考（停顿节奏 + 气泡台词）。
//
// 这里不改变任何决策：它只把决策时真实算出来的事实（所选计划、向听、听口多少种、
// 对手威胁、所打牌的危险度、最优与次优候选的分差、是哪条计划/性格规则改了选牌）
// 翻译成两件事：
//   1. 停多久——分差越小、威胁越高、残局越近、被规则改过选牌，就停得越久；
//      废牌/一边倒的决策停得短。测试或无停顿配置（baseDelay <= 0）时为 0。
//   2. 说什么——每条台词都对应一个真实条件（例如只有计划确实是 guard 且威胁高才说
//      「这局先稳」；只有确实听牌才说「听牌了」）。普通回合大概率不出声，避免刷屏。
import type { AiPlanId } from './aiPlan'
import type { HandRouteId } from './aiRoutePlan'
import type { AiBubbleMode } from './aiStrategyConfig'

export type AiThoughtAction = 'discard' | 'peng' | 'chi' | 'gang' | 'pass' | 'win'
export type AiThoughtTone = 'calm' | 'alert' | 'happy'

/** 台词对应的事件类型；key 模式用它做「一局一次 + 冷却」节流（见 aiBubbleGate.ts）。 */
export type AiThoughtEvent =
  | 'win' | 'gang' | 'peng' | 'chi'
  | 'guard' | 'ready' | 'danger' | 'route' | 'threat' | 'big' | 'ordinary'

export interface AiThought {
  /** 气泡台词；空串表示本次不出声（例如吃碰过牌）。 */
  text: string
  tone: AiThoughtTone
  /** 本次决策实际停顿（毫秒）；0 表示不额外停顿。 */
  delayMs: number
  /** 真实难度（0~1）：由候选分差、威胁、规则改选等算出。 */
  difficulty: number
  plan: AiPlanId | null
  action: AiThoughtAction
  /** 本次台词的事件类型（无台词时不带）。 */
  event?: AiThoughtEvent
}

/** 一次决策的「真实事实」。全部来自 AI 评估过程，不在展示层另行猜测。 */
export interface ThoughtFacts {
  action: AiThoughtAction
  plan: AiPlanId | null
  ready: boolean
  shanten: number
  /** 听牌时的听口种类数（不展示具体牌，避免把 AI 听什么直接告诉玩家）。 */
  waitKinds: number
  /** 其余三家的最大威胁（0~1，来自读牌）。 */
  threat: number
  /** 所打出的牌对三家的放炮危险分（0~20，来自读牌）。 */
  danger: number
  /** 实际参与评估的候选数（弃牌为候选张数；吃碰为可执行动作数）。 */
  candidates: number
  /** 笃定程度：0 = 两个候选几乎一样纠结；越大越没悬念。 */
  topGap: number
  /** 计划/性格把原最优改掉的原因。 */
  changedBy: 'guard' | 'big' | 'mix' | 'mistake' | null
  wallCount: number
  /** 控制器的基础停顿（turn 650 / afterKong 550 / claim 500；测试传 0）。 */
  baseDelay: number
  /** 气泡节奏：full 全部台词；key 只在关键节点说；off 不出声。缺省 full（兼容旧测试）。 */
  bubbleMode?: AiBubbleMode
  /** 本回合路线与是否刚刚换路线（换路线时才说路线台词）。 */
  route?: HandRouteId | null
  routeChanged?: boolean
  rand?: () => number
}

/** 弃牌评估时顺手记录的事实（由 chooseDiscardIndex 填写）。 */
export interface DiscardTrace {
  plan: AiPlanId | null
  ready: boolean
  shanten: number
  waitKinds: number
  danger: number
  candidates: number
  topGap: number
  changedBy: 'guard' | 'big' | 'mix' | 'mistake' | null
}

export function emptyDiscardTrace(): DiscardTrace {
  return {
    plan: null,
    ready: false,
    shanten: 2,
    waitKinds: 0,
    danger: 0,
    candidates: 0,
    topGap: 16,
    changedBy: null,
  }
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1, value))
}

function roll(rand?: () => number): number {
  const value = rand ? rand() : 0.5
  return Number.isFinite(value) ? clamp01(value) : 0.5
}

function pick(lines: readonly string[], rand?: () => number): string {
  const index = Math.min(lines.length - 1, Math.floor(roll(rand) * lines.length))
  return lines[index] ?? lines[0] ?? ''
}

/** 真实难度：越大说明这一步越值得多想一会儿。 */
export function thoughtDifficulty(facts: ThoughtFacts): number {
  if (facts.action === 'win') return 0.1
  if (facts.action === 'gang') return 0.3
  if (facts.action === 'pass') {
    if (facts.candidates === 0) return 0.08
    return clamp01(0.18 + (1 - clamp01(facts.topGap / 16)) * 0.6)
  }
  if (facts.action === 'peng' || facts.action === 'chi') {
    return clamp01(0.34 + (1 - clamp01(facts.topGap / 16)) * 0.42)
  }
  const gap = 1 - clamp01(Math.max(0, facts.topGap) / 16)
  // 系数让「普通一手」落在 0.5 左右（停顿≈原固定值），难局拉到 0.9+，废牌压到 0.1 左右。
  let difficulty = 0.08 + gap * 0.4 + clamp01(facts.threat) * 0.16 + (facts.changedBy ? 0.08 : 0)
  if (facts.wallCount > 0 && facts.wallCount <= 24) difficulty += 0.05
  if (!facts.ready && facts.danger >= 7) difficulty += 0.04
  return clamp01(difficulty)
}

/** 由难度换算停顿：基础值 ± 难度偏移（弃牌跨度更大），夹在基础值的 0.5~2.2 倍内。 */
export function thoughtDelay(facts: ThoughtFacts, difficulty: number): number {
  if (!(facts.baseDelay > 0)) return 0
  const spread = facts.action === 'discard' ? 1100 : 560
  const jitter = (roll(facts.rand) - 0.5) * 80
  const raw = facts.baseDelay + (difficulty - 0.5) * spread + jitter
  const min = facts.baseDelay * 0.5
  const max = facts.baseDelay * 2.2
  return Math.round(Math.max(min, Math.min(max, raw)))
}

function routeLine(route: HandRouteId, rand?: () => number): string {
  switch (route) {
    case 'fast':
      return pick(['改打快攻，先听上再说。', '不绕了，抢听。'], rand)
    case 'special':
      return pick(['这牌型有搞头，往特殊牌靠一靠。', '牌型够特别，试试七对/十三烂。'], rand)
    case 'flush':
      return pick(['花色够齐，改做清一色。', '手牌集中，往一色做。'], rand)
    case 'value':
      return pick(['转做大牌，慢一手也行。', '这牌值得往大里做。'], rand)
    case 'bojing':
      return pick(['留下精，博大一点。', '改走博精，倍数有搞头。'], rand)
    case 'defend':
      return pick(['场面不对，先收手防一手。', '转防守，先别点炮。'], rand)
    default:
      return pick(['换个打法。'], rand)
  }
}

interface ThoughtLine {
  text: string
  tone: AiThoughtTone
  event: AiThoughtEvent
}

function discardLine(facts: ThoughtFacts): ThoughtLine | null {
  const rand = facts.rand
  const mode = facts.bubbleMode ?? 'full'
  if (mode === 'off') return null
  if (facts.changedBy === 'guard') {
    return {
      text: pick(['对手来势不小，这张先忍一手。', '宁可慢一点，换张安全的。', '这张点炮太亏，换一张稳的。'], rand),
      tone: 'alert',
      event: 'guard',
    }
  }
  if (facts.plan === 'guard' && facts.threat >= 0.55) {
    return {
      text: pick(['这局先稳，别急着点炮。', '手牌不顺，先打安全张。', '对面像听着牌，收着点打。'], rand),
      tone: 'alert',
      event: 'guard',
    }
  }
  if (facts.ready) {
    return {
      text: facts.waitKinds >= 3
        ? pick(['听牌了，口子还不窄。', '听上了，等张就胡。', '听牌，就差一张。'], rand)
        : pick(['听牌了，就等这一口。', '听牌，守好别放炮。'], rand),
      tone: 'happy',
      event: 'ready',
    }
  }
  if (facts.danger >= 7) {
    return {
      text: pick(['这张有点悬，可手牌等不起。', '知道危险，但只能打这张。'], rand),
      tone: 'alert',
      event: 'danger',
    }
  }
  if (facts.routeChanged && facts.route) {
    return {
      text: routeLine(facts.route, rand),
      tone: facts.route === 'defend' ? 'alert' : 'calm',
      event: 'route',
    }
  }
  if (facts.changedBy === 'big') {
    // key 模式下「慢一手做大牌」算策略细节，不值得单独冒泡；换路线时已有路线台词。
    if (mode === 'key') return null
    return {
      text: pick(['先不急着听，牌做大一点。', '这条路牌值更高，慢一手。'], rand),
      tone: 'calm',
      event: 'big',
    }
  }
  if (facts.changedBy === 'mix') {
    if (mode === 'key') return null
    return {
      text: pick(['换个手感，打这张试试。', '换条路走走。'], rand),
      tone: 'calm',
      event: 'ordinary',
    }
  }
  if (facts.changedBy === 'mistake') {
    if (mode === 'key') return null
    return {
      text: pick(['差不多，就这张吧。', '换一张试试，差不多。'], rand),
      tone: 'calm',
      event: 'ordinary',
    }
  }
  if (facts.plan === 'big') {
    if (mode === 'key') return null
    return {
      text: pick(['这把手气顺，做把大的。', '牌型有搞头，往大里做。'], rand),
      tone: 'calm',
      event: 'ordinary',
    }
  }
  if (facts.shanten >= 3) {
    if (mode === 'key') return null
    return {
      text: pick(['手牌还散，先清孤张。', '牌还乱，一张张理。'], rand),
      tone: 'calm',
      event: 'ordinary',
    }
  }
  if (facts.shanten === 1) {
    if (mode === 'key') return null
    return {
      text: pick(['差一步听牌，再加把劲。', '一向听了，盯着进张。'], rand),
      tone: 'calm',
      event: 'ordinary',
    }
  }
  if (facts.threat >= 0.5 && (mode === 'full' || facts.threat >= 0.65)) {
    return {
      text: pick(['对面像听牌了，留个心眼。', '后面得小心放炮。'], rand),
      tone: 'alert',
      event: 'threat',
    }
  }
  // 普通回合：多数时候不出声，避免刷屏；key 节奏下普通回合完全不出声。
  if (mode === 'key') return null
  if (roll(rand) < 0.35) {
    return {
      text: pick(['这张用不上，打掉。', '先打这张，理理牌。', '这张先走。'], rand),
      tone: 'calm',
      event: 'ordinary',
    }
  }
  return null
}

function actionLine(facts: ThoughtFacts): ThoughtLine | null {
  const rand = facts.rand
  const mode = facts.bubbleMode ?? 'full'
  if (mode === 'off') return null
  switch (facts.action) {
    case 'win':
      return { text: pick(['胡了！', '自摸，收钱！', '成了！'], rand), tone: 'happy', event: 'win' }
    case 'gang':
      return { text: pick(['杠！', '杠一张，添个彩头。'], rand), tone: 'happy', event: 'gang' }
    case 'peng':
      return { text: pick(['碰！', '碰一张，凑个刻子。'], rand), tone: 'calm', event: 'peng' }
    case 'chi':
      // 吃是轻微动作，key 模式不单独冒泡；碰/杠/胡仍照常出声。
      if (mode === 'key') return null
      return { text: pick(['吃。', '吃进来顺一顺。'], rand), tone: 'calm', event: 'chi' }
    case 'discard':
      return discardLine(facts)
    default:
      return null
  }
}

/** 把真实事实翻译成停顿与一句台词。永远返回对象；text 为空表示不出声。 */
export function composeThought(facts: ThoughtFacts): AiThought {
  const difficulty = thoughtDifficulty(facts)
  const line = actionLine(facts)
  return {
    text: line?.text ?? '',
    tone: line?.tone ?? 'calm',
    delayMs: thoughtDelay(facts, difficulty),
    difficulty,
    plan: facts.plan,
    action: facts.action,
    ...(line ? { event: line.event } : {}),
  }
}

/** 不经过 Worker 的简单动作（点炮胡 / 抢杠胡 / 吃碰杠）用的轻量事实。 */
export function simpleFacts(
  action: AiThoughtAction,
  baseDelay: number,
  extra: Partial<ThoughtFacts> = {},
): ThoughtFacts {
  return {
    action,
    plan: null,
    ready: action === 'win',
    shanten: action === 'win' ? 0 : 2,
    waitKinds: 0,
    threat: 0,
    danger: 0,
    candidates: 1,
    topGap: 20,
    changedBy: null,
    wallCount: 99,
    baseDelay,
    ...extra,
  }
}
