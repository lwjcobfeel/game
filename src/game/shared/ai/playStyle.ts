// AI 打分权重倍率（只由代码里的对手牌风表配置，不提供玩家侧开关）。
//
// 说明：内置 AI 是固定打分规则（向听/进张/牌值/放炮危险），
// 这里只是给不同对手叠加的一组温和系数（见 core/local/rivalProfiles.ts）。
// 曾经的「按本机回放统计玩家习惯 → 大厅 AI 打法风格（模仿/针对）」已整体移除。

/** AI 打分权重倍率（只在推精「拟人积极」评估里生效）。 */
export interface PlayStyleTuning {
  /** 精牌飘出奖励倍率（>1 更愿意打精，<1 更愿意留精）。 */
  floatScale: number
  /** 放炮危险权重倍率（>1 更保守，<1 更敢冲）。 */
  dangerScale: number
  /** 牌效权重倍率（>1 更偏速度/听牌，<1 更偏牌值）。 */
  efficiencyScale: number
  /** 牌值/番型权重倍率（>1 更偏做大牌）。 */
  valueScale: number
  /** 开副露门槛偏移（正数=更不愿吃碰，负数=更愿吃碰）。 */
  claimBias: number
}
