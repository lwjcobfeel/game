import { describe, expect, it } from 'vitest'
import { clampSettlementDragOffset } from './settlementDrag'

const container = { left: 0, top: 0, right: 1080, bottom: 520 }
// 卡片居中于 1080×520，宽 860、高 320
const card = { left: 110, top: 100, right: 970, bottom: 420 }

describe('结算框拖动位移约束', () => {
  it('在容器范围内自由平移', () => {
    expect(clampSettlementDragOffset(50, -60, { container, card })).toEqual({ x: 50, y: -60 })
  })

  it('拖出左右上下的部分会被夹回容器内', () => {
    expect(clampSettlementDragOffset(9999, 9999, { container, card })).toEqual({ x: 110, y: 100 })
    expect(clampSettlementDragOffset(-9999, -9999, { container, card })).toEqual({ x: -110, y: -100 })
  })

  it('某个轴卡片比容器还大时该轴保持居中', () => {
    const tallCard = { left: 110, top: 20, right: 970, bottom: 560 }
    expect(clampSettlementDragOffset(80, 90, { container, card: tallCard })).toEqual({ x: 80, y: 0 })
  })

  it('缺少尺寸信息时原样返回', () => {
    expect(clampSettlementDragOffset(12, -8, null)).toEqual({ x: 12, y: -8 })
  })
})
