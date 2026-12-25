// 「吉安推精」结算：杠分与胡牌收付。杠分统一走规则集自己的 applyKongScore；
// 胡牌按 jiananRules 的收付表结算（未胡三家都要支付，庄家双倍，点炮者双倍）。
import type { GamePlayer, ScoreDelta } from '../../core/contracts/types'
import type { RuleSet } from '../../core/rules/ruleset'
import type { WinSettlement } from './jiananRules'

/**
 * 杠分（暗杠/补杠/点杠）统一入口：金额模式下按底注把原始分换算成整数元（四家零和），
 * 返回换算后的飘字明细；不传 convertDeltas 时保持原始分（联机/旧测试）。
 */
export function applyKongScoreWithMoney(
  players: GamePlayer[],
  ruleset: RuleSet,
  kongPlayerIndex: number,
  type: 'discard' | 'concealed' | 'added',
  fromIndex: number | null = null,
  convertDeltas?: (deltas: number[]) => number[],
): ScoreDelta[] {
  if (!convertDeltas) return ruleset.score.applyKongScore(players, kongPlayerIndex, type, fromIndex)
  const before = players.map((player) => player.score)
  ruleset.score.applyKongScore(players, kongPlayerIndex, type, fromIndex)
  const rawDeltas = players.map((player, index) => player.score - before[index])
  const moneyDeltas = convertDeltas(rawDeltas)
  players.forEach((player, index) => { player.score = before[index] + moneyDeltas[index] })
  return moneyDeltas
    .map((amount, playerIndex) => ({ playerIndex, amount }))
    .filter((delta) => delta.amount !== 0)
}

/**
 * 胡牌封顶（金额模式，单位元）：另外三家在胡牌这一项上「每家最多出 cap 元」，
 * 单家应付超过上限的部分不再收取；赢家胡牌实收 = 三家封顶后的支付之和，四家仍零和。
 * 只压胡牌收付这一笔，精分由调用方另行结算、不参与封顶。
 */
export function capWinDeltasToYuan(deltas: readonly number[], winnerIndex: number, cap: number): number[] {
  const perPayerCap = Math.floor(cap)
  if (!Number.isFinite(perPayerCap) || perPayerCap <= 0) return [...deltas]
  const capped = deltas.map((delta, index) => (
    index === winnerIndex ? 0 : Math.max(delta, -perPayerCap)
  ))
  const changed = capped.some((value, index) => index !== winnerIndex && value !== deltas[index])
  if (!changed) return [...deltas]
  capped[winnerIndex] = -capped.reduce((sum, value) => sum + value, 0)
  return capped
}

/**
 * 按收付表向未胡三家收款并计入赢家。
 * settlement 已按赢家身份（庄/闲、自摸/点炮）编码了庄支付额与非庄支付额；
 * 点炮时再由 sourceIndex 标记点炮者，将该玩家的支付额翻倍。
 * 平收番型（settlement.flat，如天胡/地胡）三家等额，不做点炮者翻倍。
 */
export function applyWinScore(
  players: GamePlayer[],
  winnerIndex: number,
  settlement: WinSettlement,
  dealerIndex: number,
  sourceIndex: number | null = null,
): number {
  let totalWon = 0
  players.forEach((player, index) => {
    if (index === winnerIndex) return
    const basePayment = index === dealerIndex ? settlement.dealerPays : settlement.nonDealerPays
    // bonusPerPayer 为通用每家固定加计，不参与点炮翻倍。
    const payment = (!settlement.flat && index === sourceIndex ? basePayment * 2 : basePayment)
      + (settlement.bonusPerPayer ?? 0)
    if (payment <= 0) return
    player.score -= payment
    totalWon += payment
  })
  players[winnerIndex].score += totalWon
  return totalWon
}
