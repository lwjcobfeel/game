<script setup lang="ts">
import TingIcon from './TingIcon.vue'
import type { TableThemeName } from './three/tableTheme'

defineProps<{ themeName: TableThemeName }>()

// 内联 SVG 占位图：只触发图片绘制路径，不额外发网络请求。
const placeholderSrc = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='48' height='48'%3E%3Crect width='48' height='48' fill='%23556058'/%3E%3C/svg%3E"
const placeholderTileStyle = { backgroundImage: `url("${placeholderSrc}")` }
</script>

<!--
  首次绘制预热层。
  Chromium 的 GPU 进程在第一次光栅化/合成某种新的绘制与特效组合时才创建管线，
  单次会阻塞 GPU 主线程 50–150ms（渲染主线程没有长任务，整屏却冻一下）。
  碰/杠/胡动作字、操作按钮行、听牌提示、一局结算、最终排名等浮层分散在牌局各处首次出现，
  逐个首次出现就会各卡一次。这里在加载遮罩仍盖着牌桌时把它们以 2% 不透明度实际绘制一遍，
  把这份一次性开销集中挪到加载阶段。纯样式占位，不参与交互；类名必须与真实浮层保持一致。
-->
<template>
  <Teleport to="body">
    <div class="game-app paint-warmup" :data-table-theme="themeName" aria-hidden="true" inert>
      <div class="table-controls" style="right: 2%; bottom: 2%">
        <div class="turn-action-row">
          <div class="action-bar">
            <div class="waiting-control">
              <button type="button" class="action waiting-action"><TingIcon /></button>
            </div>
            <div class="waiting-control">
              <button type="button" class="action waiting-action is-ting" aria-expanded="true"><TingIcon /></button>
              <div class="waiting-tip compact-waiting-tip"><strong>听</strong><span>一万</span><em>2</em></div>
            </div>
            <button type="button" class="action hu"><b>胡</b></button>
            <button type="button" class="action primary"><b>碰</b></button>
            <button type="button" class="action primary"><b>杠</b></button>
            <button type="button" class="action pass"><b>过</b></button>
          </div>
          <div class="turn-timer prompt-timer"><span>10</span><small>秒</small></div>
        </div>
      </div>

      <div class="announcement"><span>东1局 · 开牌</span></div>
      <div class="announcement red"><span>翻精</span></div>
      <div class="table-action-cue win action-win strength-climax action-from-right"><span>胡</span></div>
      <div class="table-action-cue gang action-gang strength-strong action-from-left"><span>杠</span></div>
      <div class="table-action-cue action-peng strength-medium action-from-top"><span>碰</span></div>
      <div class="table-action-cue action-chi strength-medium action-from-bottom"><span>吃</span></div>
      <div class="score-delta positive">+12</div>
      <div class="score-delta negative">-12</div>
      <div class="hand-rack playable">
        <div class="hand-tile-slot drawn">
          <span class="ting-arrow"></span>
          <span class="ting-arrow reform-arrow"></span>
          <span class="reform-badge">改</span>
        </div>
      </div>
      <div class="opening-overlay start-cue"><span>吉安推精 · 东1局</span><strong>对局开始</strong><i></i></div>
      <div class="flip-indicator">
        <div class="mahjong-tile small joker" :style="placeholderTileStyle"><span class="joker-mark">正</span></div>
        <div class="mahjong-tile small joker" :style="placeholderTileStyle"><span class="joker-mark">副</span></div>
      </div>

      <div class="result-backdrop round-settlement result-self-draw">
        <section class="result-card settlement-card result-self-draw">
          <h2>东1局 · 自摸</h2>
          <div class="score-total">
            <span class="total-cell"><small>胡牌</small><b class="positive">+8 元</b></span>
            <span class="total-cell"><small>精</small><b class="positive">+4 元</b></span>
            <span class="total-cell total-sum"><small>本局总金额</small><strong class="positive">+12 元</strong></span>
          </div>
          <div class="score-details"><span>自摸 <b>×2</b></span><span class="detail-jing">博精 正精1·副精1 <b>×8</b></span></div>
          <div class="horse-area">
            <div>
              <div class="mahjong-tile small horse-hit joker" :style="placeholderTileStyle"><span class="joker-mark">精</span></div>
              <div class="mahjong-tile small wildcard" :style="placeholderTileStyle"><span class="joker-mark">替</span></div>
              <div class="mahjong-tile small laizi" :style="placeholderTileStyle"><span class="joker-mark">癞</span></div>
              <div class="mahjong-tile small red" :style="placeholderTileStyle"><span class="joker-mark">精</span></div>
            </div>
          </div>
          <div class="round-rankings">
            <article class="winner">
              <strong class="rank-number">1<small>位</small></strong>
              <img :src="placeholderSrc" alt="" />
              <span class="player-line">阿乐<i class="mark dealer">庄</i><i class="mark tenpai">听</i></span>
              <em class="positive">+12</em><b>100</b>
            </article>
            <article>
              <strong class="rank-number">2<small>位</small></strong>
              <img :src="placeholderSrc" alt="" />
              <span class="player-line">阿乐</span><em class="negative">-4</em><b>88</b>
            </article>
          </div>
          <div class="settlement-footer">
            <div class="result-actions">
              <button type="button" class="secondary">查看牌桌</button>
              <button type="button" disabled>等待其他玩家确定...</button>
              <button type="button">继续</button>
            </div>
            <p class="result-disclaimer-note">游戏结果禁止用于赌博行为</p>
          </div>
        </section>
      </div>

      <div class="result-backdrop kong-picker-backdrop">
        <section class="result-card kong-picker-card">
          <h2>选择要杠的牌</h2>
          <div class="kong-picker-tiles">
            <div class="mahjong-tile kong-picker-tile" :style="placeholderTileStyle"><span class="joker-mark">精</span></div>
            <div class="mahjong-tile kong-picker-tile disabled" :style="placeholderTileStyle"></div>
          </div>
        </section>
      </div>

      <div class="result-backdrop final-backdrop">
        <section class="final-board">
          <p>吉安推精 · 对局结束</p>
          <h2>最终排名</h2>
          <div class="final-ranking-panel">
            <div class="final-rankings">
              <article class="rank-1 self">
                <div class="final-rank"><b>1</b><span>位</span></div>
                <img :src="placeholderSrc" alt="" />
                <div class="final-name"><strong>阿乐</strong><small>你</small></div>
                <em>120</em>
              </article>
              <article class="rank-2">
                <div class="final-rank"><b>2</b><span>位</span></div>
                <img :src="placeholderSrc" alt="" />
                <div class="final-name"><strong>阿乐</strong></div>
                <em>80</em>
              </article>
            </div>
          </div>
          <div class="final-footer">
            <button type="button">查看本局结算</button>
            <button type="button">返回大厅</button>
            <p class="result-disclaimer-note">游戏结果禁止用于赌博行为</p>
          </div>
        </section>
      </div>
      <button type="button" class="result-reopen">查看结算</button>
      <button type="button" class="result-reopen continue">继续</button>
    </div>
  </Teleport>
</template>

<style>
.game-app.paint-warmup {
  opacity: .02;
  z-index: 300;
  background: transparent;
  pointer-events: none;
}
</style>
