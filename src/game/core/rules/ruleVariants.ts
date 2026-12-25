export type RuleVariant = 'jianan-legacy'

export interface RuleVariantOption {
  id: RuleVariant
  name: string
  description: string
  highlights: string[]
  badge?: string
  /** 规则集标识，与引擎 ruleset.id 对应。 */
  rulesetId?: string
}

export const DEFAULT_RULE_VARIANT: RuleVariant = 'jianan-legacy'

/** 当前只有一个本地玩法：吉安麻将·推精。 */
export const RULE_VARIANTS: readonly RuleVariantOption[] = [
  {
    id: 'jianan-legacy',
    name: '吉安麻将·推精',
    description: '吉安本地推精打法',
    highlights: ['翻牌往后推正副精', '精分每局必算', '正精2分·副精1分', '德国胡分翻倍'],
    badge: '默认',
    rulesetId: 'jianan-legacy',
  },
]

export function getRuleVariant(id: RuleVariant) {
  const variant = RULE_VARIANTS.find((variant) => variant.id === id)
  if (!variant) throw new Error(`Unknown ruleset: ${id}`)
  return variant
}
