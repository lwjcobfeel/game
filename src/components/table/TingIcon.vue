<script setup lang="ts">
import { useId } from "vue"

// 方案 A：牌面「听」。
// 整枚图标就是一张迷你麻将牌：象牙牌面刻墨绿「听」字，底部露出一截翠绿牌背，右上角一点金色灵光。
// HUD 与 PaintWarmup 会在同一文档各挂一份，渐变 id 必须按实例隔离，否则会串到另一份实例的定义。
const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "")
const faceId = `ting-face-${uid}`
const sideId = `ting-side-${uid}`
const goldId = `ting-gold-${uid}`
</script>

<template>
  <svg class="ting-icon" viewBox="0 0 44 44" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient :id="faceId" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#fffdf5" />
        <stop offset=".5" stop-color="#f4ead0" />
        <stop offset="1" stop-color="#ddc99b" />
      </linearGradient>
      <linearGradient :id="sideId" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#2f8265" />
        <stop offset="1" stop-color="#134635" />
      </linearGradient>
      <linearGradient :id="goldId" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#fff0c4" />
        <stop offset="1" stop-color="#d29c3e" />
      </linearGradient>
    </defs>
    <rect x="5" y="8.6" width="34" height="31.4" rx="7" :fill="`url(#${sideId})`" />
    <rect x="5" y="8.6" width="34" height="31.4" rx="7" fill="none" stroke="#071e16" stroke-opacity=".6" stroke-width=".8" />
    <rect x="5" y="5" width="34" height="32" rx="7" :fill="`url(#${faceId})`" stroke="#b79d64" stroke-width="1" />
    <rect x="7" y="7" width="30" height="28" rx="5.4" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width=".7" />
    <text x="22.55" y="28.8" text-anchor="middle" font-family="'Noto Serif SC', serif" font-weight="900" font-size="20.5" fill="#ffffff" fill-opacity=".75">听</text>
    <text x="22" y="28.1" text-anchor="middle" font-family="'Noto Serif SC', serif" font-weight="900" font-size="20.5" fill="#154336">听</text>
    <path d="M37.4 1 l1.05 2.75 2.75 1.05 -2.75 1.05 -1.05 2.75 -1.05-2.75 -2.75-1.05 2.75-1.05z" :fill="`url(#${goldId})`" stroke="#fff" stroke-opacity=".4" stroke-width=".4" />
  </svg>
  <span class="dot" aria-hidden="true"></span>
</template>

<style scoped>
.ting-icon {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
}
.dot {
  display: none;
  position: absolute;
  top: 0;
  right: 0;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, #ffe9b0, #ec8a3c 58%, #b5522a);
  border: 1.5px solid color-mix(in srgb, var(--theme-panel) 82%, #000);
  box-shadow: 0 0 8px rgba(255, 170, 80, .8);
  z-index: 2;
  pointer-events: none;
}
:global(.waiting-action.is-ting .dot) { display: block; }
</style>
