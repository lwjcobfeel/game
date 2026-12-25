// 主线程 → AI Worker 的客户端。
// - 单例 Worker 惰性创建；三个 AI 座位共用，Worker 内的向听/听牌缓存整场复用。
// - Worker 不可用（单元测试 / 老浏览器 / 创建失败 / 通信异常）时自动退回主线程同步计算，
//   行为与改造前完全一致，调用方无感知。
import type { RuleSet } from '../../core/rules/ruleset'
import type { JiananClaimAction, JiananTurnDecision } from './jiananAi'
import {
  runJiananAiClaimLocally,
  runJiananAiTurnLocally,
  type JiananAiClaimTaskView,
  type JiananAiTurnTaskView,
  type JiananAiWorkerRequest,
  type JiananAiWorkerResponse,
} from './jiananAiTasks'

interface PendingEntry {
  resolve: (value: unknown) => void
  reject: (reason: unknown) => void
  fallback: () => unknown
}

let worker: Worker | null | undefined
let sequence = 0
const pending = new Map<number, PendingEntry>()

function resolveWithFallback(entry: PendingEntry) {
  try {
    entry.resolve(entry.fallback())
  } catch (error) {
    entry.reject(error)
  }
}

function dropWorker() {
  const dead = worker
  worker = null
  try {
    dead?.terminate()
  } catch {
    // 进程已退出时忽略
  }
  for (const [id, entry] of [...pending]) {
    pending.delete(id)
    resolveWithFallback(entry)
  }
}

function ensureWorker(): Worker | null {
  if (worker !== undefined) return worker
  if (typeof Worker === 'undefined') {
    worker = null
    return null
  }
  try {
    const created = new Worker(new URL('./jiananAiWorker.ts', import.meta.url), { type: 'module' })
    created.onmessage = (event: MessageEvent<JiananAiWorkerResponse>) => {
      const data = event.data
      const entry = data ? pending.get(data.id) : undefined
      if (!data || !entry) return
      pending.delete(data.id)
      if (data.error !== undefined) resolveWithFallback(entry)
      else entry.resolve(data.result)
    }
    created.onerror = () => dropWorker()
    created.onmessageerror = () => dropWorker()
    worker = created
  } catch {
    worker = null
  }
  return worker
}

function request<T>(
  message: { kind: 'turn'; view: JiananAiTurnTaskView } | { kind: 'claim'; view: JiananAiClaimTaskView },
  fallback: () => T,
): Promise<T> {
  const active = ensureWorker()
  if (!active) return Promise.resolve().then(fallback)
  return new Promise<T>((resolve, reject) => {
    const id = ++sequence
    const entry: PendingEntry = { resolve: resolve as (value: unknown) => void, reject, fallback }
    pending.set(id, entry)
    let payload: JiananAiWorkerRequest
    try {
      // 视图里可能混入 Vue 响应式 Proxy（hand / melds），Proxy 不能被结构化克隆，
      // postMessage 会抛 DataCloneError 并让每次决策都静默退回主线程。
      payload = { ...message, id, view: JSON.parse(JSON.stringify(message.view)) }
    } catch {
      pending.delete(id)
      resolveWithFallback(entry)
      return
    }
    try {
      active.postMessage(payload)
    } catch {
      pending.delete(id)
      resolveWithFallback(entry)
    }
  })
}

export function runJiananAiTurn(view: JiananAiTurnTaskView, rulesetOverride?: RuleSet): Promise<JiananTurnDecision> {
  return request({ kind: 'turn', view }, () => runJiananAiTurnLocally(view, rulesetOverride))
}

export function runJiananAiClaim(view: JiananAiClaimTaskView): Promise<JiananClaimAction> {
  const fallbackView = view
  return request({ kind: 'claim', view }, () => runJiananAiClaimLocally(fallbackView))
}
