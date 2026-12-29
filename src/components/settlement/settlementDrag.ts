/** 矩形（视口坐标）。 */
export interface SettlementDragRect {
  left: number
  top: number
  right: number
  bottom: number
}

export interface SettlementDragBounds {
  /** 可拖动范围（结算弹层铺满的区域）。 */
  container: SettlementDragRect
  /** 卡片未平移时的基础位置。 */
  card: SettlementDragRect
}

/**
 * 约束结算框的拖动位移：卡片要整体留在弹层可见范围内，不能拖出屏幕。
 * 某个轴向上卡片比容器还大时（窄屏/矮屏），该轴保持居中（位移归零），
 * 避免卡片被卡在一侧导致另一半内容永远看不到。
 */
export function clampSettlementDragOffset(
  x: number,
  y: number,
  bounds: SettlementDragBounds | null,
): { x: number; y: number } {
  if (!bounds) return { x, y }
  const { container, card } = bounds
  const clampAxis = (value: number, cardStart: number, cardEnd: number, containerStart: number, containerEnd: number) => {
    const min = containerStart - cardStart
    const max = containerEnd - cardEnd
    if (!Number.isFinite(value) || !Number.isFinite(min) || !Number.isFinite(max)) return 0
    if (min > max) return 0
    return Math.min(max, Math.max(min, value))
  }
  return {
    x: clampAxis(x, card.left, card.right, container.left, container.right),
    y: clampAxis(y, card.top, card.bottom, container.top, container.bottom),
  }
}
