/** Each figure is rounded once, to the cent shown, and the base is the difference of the two rounded figures, so the headline and the "+X%" add up to the total on screen. */
export type EarnApyFigures = {
  /** The headline: the base Deposit APY, a percent. */
  baseApyPct: number
  premiumApyPct: number
  totalApyPct: number
}

const toCents = (pct: number) => Math.round(pct * 100) / 100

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

export function depositApyFigures(
  market: { supplyApy: number; riskPremiumApy?: number | null } | undefined,
  totalApyPct: number,
): EarnApyFigures {
  return market ? earnMarketApyFigures(market) : earnApyFigures(totalApyPct)
}
