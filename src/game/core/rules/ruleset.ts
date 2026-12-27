import type { GamePlayer, ScoreDelta, TileType } from '../contracts/types'

/** 吉安博精明细：胡牌者本局打出的正精/副精张数与连乘倍率。 */
export interface BoJingInfo {
  mainCount: number
  viceCount: number
  multiplier: number
}

export interface RuleEvaluationContext {
  /** Variant-specific wild tiles. */
  jokers?: readonly TileType[]
  /** Physical tiles that may substitute for the configured jokers; they are not joker tiles themselves. */
  jokerSubstitutes?: readonly TileType[]
  /** Tiles that must be evaluated by face value instead of as wild tiles. */
  ordinaryJokers?: readonly TileType[]
  /** 吉安博精：胡牌者打出的精牌倍率（仅 jianan-legacy 使用；其它规则集忽略）。 */
  boJing?: BoJingInfo
  /** 吉安推精：德国（手牌无精，或精全部还原没当万能牌用）：胡分 ×2，牌型倍数算完后固定 +5 个底注，最后整体乘博精倍数。 */
  tuijingDeutsch?: boolean
  /** 副露中刻子/杠的数量（碰、明杠、暗杠；不含吃）；推精判断带副露的大七对用。 */
  exposedTripletMeldCount?: number
}

export interface FanPattern {
  label: string
  multiplier?: number
  points?: number
}

export interface WinSettlement {
  H: number
  dealerPays: number
  nonDealerPays: number
  total: number
  /** 平收番型（天胡/地胡）：三家等额，不做庄/闲分档，也不翻倍点炮者那一笔。 */
  flat?: boolean
  /**
   * 每家固定加计（原始分）：三家各付一份，不参与庄/闲分档、不随点炮者翻倍。
   * 推精德国的 +5 底注（含博精倍数）经此固定加到每家；不参与庄/闲分档，也不随点炮者翻倍。
   */
  bonusPerPayer?: number
}

export interface WinScoreFlags {
  dealer: boolean
  /** 普通点炮时，出铳者是否为庄家；用于计算结算总额。 */
  discarderIsDealer?: boolean
  selfDraw: boolean
  robbedKong: boolean
  kongBloom: boolean
  tianhu: boolean
  dihu: boolean
}

export interface FanResult {
  fan: number
  baseFan: number
  patterns: FanPattern[]
  settlement: WinSettlement
}

export interface FanRules {
  scoreFan(
    tiles: TileType[],
    exposedMeldCount: number,
    flags: WinScoreFlags,
    context?: RuleEvaluationContext,
  ): FanResult | null
}

export type KongType = 'discard' | 'concealed' | 'added'

export interface WinFlowConfig {
  /** Current game behavior is one winner per round. */
  mode: 'single-win' | 'multi-win'
  /** Future modes can continue the round after a player wins. */
  continueAfterWin: boolean
  /** Future modes can settle more than one winner from the same discard. */
  allowMultipleWinners: boolean
}

export interface RuleSet {
  readonly id: string
  readonly baseScore: number
  readonly flow: WinFlowConfig
  readonly win: {
    isWinningHand(
      tiles: TileType[],
      exposedMeldCount?: number,
      context?: RuleEvaluationContext,
    ): boolean
    waitingTiles(
      tiles: TileType[],
      exposedMeldCount?: number,
      context?: RuleEvaluationContext,
    ): TileType[]
    canRobKong(
      tiles: TileType[],
      kongTile: TileType,
      exposedMeldCount?: number,
      context?: RuleEvaluationContext,
    ): boolean
    concealedKongs(tiles: TileType[], context?: RuleEvaluationContext): TileType[]
    /** Optional base-pattern evaluation for rulesets that expose fan details. */
    evaluatePattern?(
      tiles: TileType[],
      exposedMeldCount: number,
      context?: RuleEvaluationContext,
    ): { pattern: string; fan: number } | null
  }
  readonly fan?: FanRules
  readonly score: {
    applyKongScore(
      players: GamePlayer[],
      kongPlayerIndex: number,
      type: KongType,
      fromIndex?: number | null,
    ): ScoreDelta[]
    applyWinSettlement?(
      players: GamePlayer[],
      winnerIndex: number,
      settlement: WinSettlement,
      dealerIndex: number,
      sourceIndex?: number | null,
    ): number
  }
  readonly extension?: {
    /** Optional future pattern providers, evaluated after the base hand shape. */
    patternProviders?: readonly unknown[]
    /** Optional future multi-win settlement hooks. */
    settlementHooks?: readonly unknown[]
  }
}
