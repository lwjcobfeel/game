import { createApp } from 'vue'
import App from './App.vue'
import './style.css'
import { startAiStrategySync } from './game/variants/jianan/aiStrategySync'

export function mountGame() {
  // 线上 AI 调参后台：先应用本机缓存，再异步拉最新配置（后台改完最多约 30 秒生效）。
  startAiStrategySync()
  createApp(App).mount('#app')
}
