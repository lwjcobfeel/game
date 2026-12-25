// AI 决策 Worker 入口：把 decideTurn / decideClaim 的整段计算搬离主线程。
// 每步决策原本要 50–125ms（evaluateHandProgress 34 面枚举 × 多个候选），
// 在主线程里会形成肉眼可见的掉帧；放到 Worker 后主线程只等一条消息。
import {
  runJiananAiClaimLocally,
  runJiananAiTurnLocally,
  type JiananAiWorkerRequest,
  type JiananAiWorkerResponse,
} from './jiananAiTasks'

interface WorkerScope {
  onmessage: ((event: MessageEvent<JiananAiWorkerRequest>) => void) | null
  postMessage(message: JiananAiWorkerResponse): void
}

const scope = self as unknown as WorkerScope

scope.onmessage = (event) => {
  const request = event.data
  if (!request || typeof request.id !== 'number') return
  try {
    const result = request.kind === 'turn'
      ? runJiananAiTurnLocally(request.view)
      : runJiananAiClaimLocally(request.view)
    scope.postMessage({ id: request.id, result })
  } catch (error) {
    scope.postMessage({ id: request.id, error: error instanceof Error ? error.message : String(error) })
  }
}
