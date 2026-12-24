/**
 * The one source of an Earn rate as the app quotes it (owner, 23 Dec: Earn uses Borrow's convention).
 *
 * A Hub pays depositors its base Deposit APY (what the rate curve gives at the Hub's utilization) plus what borrowers'
 * collateral risk premiums add. The snapshots report the two together (`supplyApyPct`, the rate a deposit earns) and
 * the premium's share of it (`riskPremiumApyPct`). Every Earn surface shows the base as the headline with the green
 * "+X%" on top, as Borrow shows a borrow rate: 3.63% +0.89% is a deposit earning 4.52%.
 *
 * Each figure is rounded once, to the cent shown, and the base is the difference of the two rounded figures, so the
 * headline and the "+X%" add up to the total on screen. Earnings (interest, "a year", Net APY) keep using the total.
 */
export type EarnApyFigures = {
  /** The headline: the base Deposit APY, a percent. */
  baseApyPct: number
  /** The green "+X%": what borrowers' risk premiums add, in APY points (0 at none). */
  premiumApyPct: number
  /** What a deposit earns: base + premium. */
  totalApyPct: number
}

const toCents = (pct: number) => Math.round(pct * 100) / 100

/** `totalApyPct` is the rate a deposit earns, premium included; `premiumApyPct` the premium's part of it. */
export function earnApyFigures(totalApyPct: number, premiumApyPct?: number | null): EarnApyFigures {
  if (!Number.isFinite(totalApyPct)) return { baseApyPct: Number.NaN, premiumApyPct: 0, totalApyPct: Number.NaN }
  const total = toCents(totalApyPct)
  const stated = premiumApyPct != null && Number.isFinite(premiumApyPct) ? toCents(Math.max(0, premiumApyPct)) : 0
  // A premium never exceeds the rate it is part of.
  const premium = Math.min(stated, Math.max(0, total))
  return { baseApyPct: toCents(total - premium), premiumApyPct: premium, totalApyPct: total }
}

/** A Lend market's figures: its `supplyApy` and `riskPremiumApy` are fractions (0.0452). */
export function earnMarketApyFigures(market: { supplyApy: number; riskPremiumApy?: number | null }): EarnApyFigures {
  return earnApyFigures(market.supplyApy * 100, market.riskPremiumApy != null ? market.riskPremiumApy * 100 : null)
}

/**
 * Portfolio's Earn tab: a deposit's APY as Earn's list prints it, from the market row the session holds and the list's own function
 * (`earnMarketApyFigures`), so the headline and its green "+X%" are the list's figures. X54: rETH read 1.60% +0.25% there
 * beside 1.51% +0.24% on Earn, whose list read the server's fixed snapshot while this tab's moves with the visitor's own
 * actions; the list now reads the tab's too (`withLendRates`). Without its market, the deposit's own rate, no "+X%".
 */
export function depositApyFigures(
  market: { supplyApy: number; riskPremiumApy?: number | null } | undefined,
  totalApyPct: number,
): EarnApyFigures {
  return market ? earnMarketApyFigures(market) : earnApyFigures(totalApyPct)
}
