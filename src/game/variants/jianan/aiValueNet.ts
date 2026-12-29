// 小型价值网络（第三批）：纯数学推理层。
//
// 输入是候选弃牌后「本家局面」的固定维特征（向听/进张/听口/精牌/副露/牌墙/危险/分数形势等），
// 输出是对本手牌最终净得分的估计（单位：300 元 = 1，即一局封顶输付的量级），
// 在弃牌候选分差接近时作为长期价值修正项加到候选分上。
//
// 网络很小：F 维输入 → H 个 tanh 隐单元 → 1 维线性输出，权重由离线自对弈采样训练后
// 固化在 aiValueNetWeights.ts 里；推理只是一次矩阵乘，耗时远小于 1ms，不依赖任何外部库。
// 特征定义必须与训练采样保持一致（见 jiananAi.ts 的 valueNetFeaturesForHand）。
import type { TileType } from '../../core/contracts/types'
import type { HandProgress } from '../../shared/ai/handProgress'
import { progressValue, shapeValue } from './aiRead'
import { VALUE_NET_WEIGHTS } from './aiValueNetWeights'

/** 特征维度（顺序与 VALUE_FEATURE_NAMES、训练脚本完全一致）。 */
export const VALUE_FEATURE_COUNT = 30

export const VALUE_FEATURE_NAMES: readonly string[] = [
  'ready',
  'shanten',
  'shantenOne',
  'ukeire',
  'ukeireKinds',
  'waitKinds',
  'waitLive',
  'waitLivePerKind',
  'specialPotential',
  'valueScore',
  'jokersInHand',
  'noJoker',
  'exposedMelds',
  'closedHand',
  'exposedTriplets',
  'wall',
  'lateGame',
  'pairs',
  'triplets',
  'adjacency',
  'honors',
  'terminals',
  'shapeValue',
  'progressValue',
  'threat',
  'discardDanger',
  'scoreDiff',
  'selfDiscards',
  'boJing',
  'discardedJoker',
]

/** 一个待评估局面的预计算事实（由 jiananAi 的 valueNetFeaturesForHand 填写）。 */
export interface ValueFeatureState {
  /** 候选弃牌后的手牌（13 张或更少，已扣除弃牌）。 */
  hand: readonly TileType[]
  /** 本局精牌。 */
  jokers: readonly TileType[]
  /** 有效向听（带精不能胡时已按规则降级）与有效进张。 */
  progress: HandProgress
  ready: boolean
  /** 已听牌时听口活张总数；未听为 0。 */
  effectiveRemaining: number
  /** 特殊牌型潜力分（七对/十三烂，来自 patternPotentialInfo）。 */
  specialScore: number
  /** 牌值分（德国/博精/特殊牌型加权 + 主动弃精，对应 DiscardQuality.valueScore）。 */
  valueScore: number
  exposedMelds: number
  exposedTripletMeldCount: number
  wallCount: number
  /** 其余三家最大威胁（0~1）。 */
  threat: number
  /** 本次弃牌的放炮危险分（discardDanger）。 */
  danger: number
  /** 桌面分差（本家余额 - 三家均值），单位元；无形势数据时为 0。 */
  scoreDiff: number
  selfDiscardCount: number
  /** 牌河博精倍率（1 起）。 */
  boJingMultiplier: number
  discardedIsJoker: boolean
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(min, Math.min(max, value))
}

function countShapes(hand: readonly TileType[], jokers: readonly TileType[]) {
  const counts = new Map<string, number>()
  for (const tile of hand) counts.set(tile, (counts.get(tile) ?? 0) + 1)
  const sortedTiles = [...counts.keys()].sort()
  const jokerSet = new Set<string>(jokers)
  let pairs = 0
  let triplets = 0
  let honors = 0
  let terminals = 0
  let adjacency = 0
  for (const tile of sortedTiles) {
    const count = counts.get(tile) ?? 0
    if (count >= 2) pairs += 1
    if (count >= 3) triplets += 1
    if (jokerSet.has(tile)) continue
    if (!/^[mps][1-9]$/.test(tile)) {
      honors += count
      continue
    }
    const rank = Number(tile[1])
    if (rank === 1 || rank === 9) terminals += count
    if (counts.has(`${tile[0]}${rank + 1}`) || counts.has(`${tile[0]}${rank + 2}`)) adjacency += count
  }
  return { pairs, triplets, honors, terminals, adjacency }
}

/** 把预计算好的局面事实转成固定顺序、归一化后的特征向量。 */
export function extractValueFeatures(state: ValueFeatureState): number[] {
  const { hand, jokers, progress, ready } = state
  const waits = ready ? progress.waits : []
  const jokersInHand = hand.reduce((sum, tile) => sum + (jokers.includes(tile) ? 1 : 0), 0)
  const shapes = countShapes(hand, jokers)
  const waitKinds = waits.length
  const feature: number[] = []
  // 1~8：听牌与进张
  feature.push(ready ? 1 : 0)
  feature.push(clamp(progress.shanten, 0, 6) / 6)
  feature.push(!ready && progress.shanten === 1 ? 1 : 0)
  feature.push(clamp(progress.ukeire, 0, 48) / 48)
  feature.push(clamp(progress.effectiveTiles.length, 0, 16) / 16)
  feature.push(clamp(waitKinds, 0, 13) / 13)
  feature.push(clamp(state.effectiveRemaining, 0, 32) / 32)
  feature.push(ready ? clamp(state.effectiveRemaining / Math.max(1, waitKinds), 0, 8) / 8 : 0)
  // 9~16：牌值与副露
  feature.push(clamp(state.specialScore, 0, 80) / 80)
  feature.push(clamp(state.valueScore, -20, 240) / 240)
  feature.push(clamp(jokersInHand, 0, 4) / 4)
  feature.push(jokersInHand === 0 ? 1 : 0)
  feature.push(clamp(state.exposedMelds, 0, 4) / 4)
  feature.push(state.exposedMelds === 0 ? 1 : 0)
  feature.push(clamp(state.exposedTripletMeldCount, 0, 4) / 4)
  // 17~19：牌墙与阶段
  feature.push(clamp(state.wallCount, 0, 70) / 70)
  feature.push(state.wallCount <= 24 ? 1 : 0)
  // 20~26：手牌形状
  feature.push(clamp(shapes.pairs, 0, 7) / 7)
  feature.push(clamp(shapes.triplets, 0, 4) / 4)
  feature.push(clamp(shapes.adjacency, 0, 10) / 10)
  feature.push(clamp(shapes.honors, 0, 7) / 7)
  feature.push(clamp(shapes.terminals, 0, 6) / 6)
  feature.push(clamp(shapeValue(hand, [...jokers]), 0, 36) / 36)
  feature.push(clamp(progressValue(progress), 0, 280) / 280)
  // 27~30：对手威胁、放炮危险、桌面分差、牌河状态
  feature.push(clamp(state.threat, 0, 1))
  feature.push(clamp(state.danger, 0, 20) / 20)
  feature.push(clamp(state.scoreDiff / 300, -1, 1))
  feature.push(clamp(state.selfDiscardCount, 0, 20) / 20)
  feature.push(clamp((state.boJingMultiplier - 1) / 7, 0, 1))
  feature.push(state.discardedIsJoker ? 1 : 0)
  return feature
}

/**
 * 价值网络前向推理：输入特征向量，返回对最终净收益的估计（300 元 = 1）。
 * 权重未训练/全零时恒为 0（不影响任何排序）。
 */
export function valueNetScore(feature: readonly number[]): number {
  const weights = VALUE_NET_WEIGHTS
  const count = Math.min(feature.length, weights.featureCount)
  if (count <= 0 || weights.w1.length < weights.hidden * weights.featureCount) return 0
  const normalized = new Array<number>(weights.featureCount)
  for (let index = 0; index < weights.featureCount; index += 1) {
    const value = index < count ? feature[index] : 0
    const scale = weights.scale[index] || 1
    normalized[index] = (value - weights.mean[index]) / scale
  }
  let output = weights.b2
  for (let h = 0; h < weights.hidden; h += 1) {
    let sum = weights.b1[h]
    const row = h * weights.featureCount
    for (let i = 0; i < weights.featureCount; i += 1) {
      sum += weights.w1[row + i] * normalized[i]
    }
    output += weights.w2[h] * Math.tanh(sum)
  }
  return Number.isFinite(output) ? output : 0
}
