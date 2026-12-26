import { HIGH_PRICE_IMPACT_PCT } from "@/app/lib/swap-system/swap-labels"

export type QuoteDeviation = { direction: "above" | "below"; pct: number }

/**
 * How far a quote's Buy value sits from the Sell value at market prices, once it passes the amber impact threshold
 * (`HIGH_PRICE_IMPACT_PCT`). A thin or unbalanced pool can quote well over or under the market, which neither the
 * pool's own impact nor the Buy amount says. Null when within it, unpriced, or when the amber button already names the loss.
 */
export function quoteDeviation({
  inputAmount,
  outputAmount,
  inputPriceUsd,
  outputPriceUsd,
  impactPct,
}: {
  inputAmount: number | null
  outputAmount: number | null
  inputPriceUsd: number
  outputPriceUsd: number
  /** The impact the main button reads: at or past the threshold it already turns amber with it. */
  impactPct: number
}): QuoteDeviation | null {
  if (!inputAmount || !outputAmount || !(inputAmount > 0) || !(outputAmount > 0)) return null
  const valueIn = inputAmount * inputPriceUsd
  const valueOut = outputAmount * outputPriceUsd
  if (!Number.isFinite(valueIn) || !Number.isFinite(valueOut) || valueIn <= 0 || valueOut <= 0) return null
  const pct = (valueOut / valueIn - 1) * 100
  if (Math.abs(pct) < HIGH_PRICE_IMPACT_PCT) return null
  if (pct < 0 && impactPct >= HIGH_PRICE_IMPACT_PCT) return null
  return { direction: pct > 0 ? "above" : "below", pct: Math.abs(pct) }
}
