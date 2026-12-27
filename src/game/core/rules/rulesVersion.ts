/**
 * 牌桌规则 / 金额口径版本。
 *
 * 凡是改动会影响存档金额与排名口径的规则（起始资金、封顶、杠分、番型、排名分母等），
 * 都要把这里 +1，同时把 server/account/accountCore.mjs 里的 TABLE_RULES_VERSION 改成同一个值。
 *
 * 存档里会记录保存时的版本；读档时版本不一致即视为旧口径存档：
 * 客户端提示「规则已更新」并按新口径清档重开，避免新旧口径混在一个赛季里算不清。
 */
export const TABLE_RULES_VERSION = 2

/** 存档记录的版本是否与当前规则口径一致（缺省视为旧版 v1）。 */
export function isSavedMatchRulesCurrent(version: unknown): boolean {
  return Number(version) === TABLE_RULES_VERSION
}

/** 该存档是否为旧规则口径、需要按新口径重开（无存档不算过期）。 */
export function isSavedMatchRulesOutdated(saved: { rulesVersion?: number } | null | undefined): boolean {
  if (!saved) return false
  return !isSavedMatchRulesCurrent(saved.rulesVersion)
}
