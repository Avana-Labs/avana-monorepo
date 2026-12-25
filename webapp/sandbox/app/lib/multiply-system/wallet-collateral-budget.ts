import { canonicalPriceUsd } from "@sandbox/app/lib/prices/canonical"

// The open flow caps collateral at a per-market USD bucket in `walletBalancesUsd`: the wallet's real
// liquid holdings of the market's collateral token, plus any equity an older close parked in an
// explicit multiplyBalances "available" row (the engine folds that row back into the wallet on the
// next Multiply write, so both are spendable).

/** A wallet's liquid holding of a single token (walletLiquidBalances view, minimally typed). */
type MultiplyLiquidHolding = {
  symbol: string
  valueUsd: number
  amount?: number
}

/**
 * Per-market collateral budget (USD), keyed by market id: the wallet's liquid holding of that
 * market's collateral token, matched by symbol case-insensitively, plus the market's explicit
 * `multiplyBalances` "available" bucket. The bucket adds to the holding, never replaces it, so a
 * small amount parked by an old deleverage does not cap a larger holding.
 */
export function deriveMultiplyCollateralBudgetUsd({
  explicitBucketsUsd,
  markets,
  liquidHoldings,
}: {
  explicitBucketsUsd: Record<string, number>
  markets: Record<string, { collateralAsset: { symbol: string } }>
  liquidHoldings: readonly MultiplyLiquidHolding[]
}): Record<string, number> {
  // Wallet tokens are worth amount × today's price; `valueUsd` is what they cost, so 119.05 AAVE
  // bought at $105 read as 90.33 AAVE of budget at $138.
  const liquidUsdBySymbol = new Map<string, number>()
  for (const holding of liquidHoldings) {
    const symbol = holding?.symbol?.toLowerCase()
    if (!symbol) continue
    // The same live price store the Multiply form divides the budget by.
    const livePriceUsd = canonicalPriceUsd(symbol)
    const holdingUsd =
      holding.amount !== undefined && holding.amount > 0 && livePriceUsd !== undefined
        ? holding.amount * livePriceUsd
        : holding.valueUsd
    if (!Number.isFinite(holdingUsd) || holdingUsd <= 0) continue
    liquidUsdBySymbol.set(symbol, (liquidUsdBySymbol.get(symbol) ?? 0) + holdingUsd)
  }

  const buckets: Record<string, number> = { ...explicitBucketsUsd }
  for (const [marketId, market] of Object.entries(markets)) {
    const symbol = market.collateralAsset?.symbol?.toLowerCase()
    if (!symbol) continue
    const liquidUsd = liquidUsdBySymbol.get(symbol)
    if (liquidUsd && liquidUsd > 0) buckets[marketId] = Math.max(0, buckets[marketId] ?? 0) + liquidUsd
  }
  return buckets
}
