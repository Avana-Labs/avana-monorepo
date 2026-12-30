import {
  poolIdForRow,
  resolvePoolRiskPremiumBps,
  type DashboardBorrowMarkets,
} from "@/app/dashboard/dashboard-wallet-tab"
import { buildCollateralBands, type CollateralMarketDoc } from "@/app/lib/detail-page/collateral-bands"
import { loopRangeOf } from "@/app/lib/loop-system/data"
import type { LoopRange } from "@/app/lib/loop-system/types"
import { BORROW_MARKET_OPTIONS, borrowMarketForSpoke } from "@/app/lib/markets/filters"
import { getSwapAsset } from "@/app/lib/swap-system/catalog"
import type { UserAssetBalance } from "@/app/lib/swap-system/contracts"
import type { DashboardWalletBalanceRow } from "@/app/lib/swap-system/wallet-balances"

export type WalletTabFigures = { tokensUsd: number; poolsUsd: number; balanceUsd: number }

function pricedValueUsd(rows: readonly DashboardWalletBalanceRow[]): number {
  return rows.reduce((sum, row) => (row.priceUnavailable || !(row.valueUsd > 0) ? sum : sum + row.valueUsd), 0)
}

export function walletTabFigures(
  tokens: readonly DashboardWalletBalanceRow[],
  pools: readonly DashboardWalletBalanceRow[],
): WalletTabFigures {
  const tokensUsd = pricedValueUsd(tokens)
  const poolsUsd = pricedValueUsd(pools)
  return { tokensUsd, poolsUsd, balanceUsd: tokensUsd + poolsUsd }
}

/** How far from a token's live price a recorded unit price may sit and still be a price the token traded at: half, either way. */
export const RECORDED_PRICE_BAND = 0.5

export function livePriceByAssetId(priceFor: (symbol: string) => number | undefined) {
  return (assetId: string) => priceFor(getSwapAsset(assetId)?.symbol ?? assetId)
}

/** Each token's cost basis per unit (by lowercased asset id) from the value its balance rows were recorded at. */
export function recordedUnitBasis(
  balances: readonly UserAssetBalance[] | undefined,
  livePriceOf?: (assetId: string) => number | undefined,
): Record<string, number> {
  const totals = new Map<string, { amount: number; valueUsd: number }>()
  for (const row of balances ?? []) {
    const valueUsd = row.valueUsd ?? 0
    if (row.sourceType !== "wallet" || !(row.amount > 0) || !(valueUsd > 0)) continue
    const livePrice = livePriceOf?.(row.assetId)
    if (
      livePrice !== undefined &&
      Number.isFinite(livePrice) &&
      livePrice > 0 &&
      Math.abs(valueUsd / row.amount / livePrice - 1) > RECORDED_PRICE_BAND
    )
      continue
    const key = row.assetId.toLowerCase()
    const total = totals.get(key) ?? { amount: 0, valueUsd: 0 }
    totals.set(key, { amount: total.amount + row.amount, valueUsd: total.valueUsd + valueUsd })
  }
  return Object.fromEntries([...totals].map(([key, total]) => [key, total.valueUsd / total.amount]))
}

export type WalletPoolFacts = {
  marketId: string
  venue: string | null
  marketName: string | null
  feeTier: string | null
  /** The market's band: Full range, or a Custom band around its center price. Null without the band market. */
  range: LoopRange | null
  inRange: boolean | null
  /** The band's LTV and its liquidation threshold (%): Max LTV is min(LTV, threshold / 1.10). */
  ltvPct: number | null
  liquidationThresholdPct: number | null
  riskPremiumBps: number | null
}

/** A listed band market's range (Full range, or a Custom band around its center price); null when it is not listed. */
export function bandRangeOf(marketId: string, bands: readonly CollateralMarketDoc[]): LoopRange | null {
  const doc = bands.find((band) => band.slug === marketId)
  return doc ? loopRangeOf({ kind: doc.kind, band: { lower: doc.bandLower, upper: doc.bandUpper } }) : null
}

export function lpRangeKey(range: LoopRange | null): "Full range" | "Custom range" | null {
  return range ? (range.kind === "full" ? "Full range" : "Custom range") : null
}

export function lpVenueLabel(venue: string): string {
  const market = borrowMarketForSpoke(venue)
  return BORROW_MARKET_OPTIONS.find((option) => option.id === market)?.label ?? venue
}

export function walletPoolFacts(
  row: DashboardWalletBalanceRow,
  { markets, bands }: { markets?: DashboardBorrowMarkets; bands: readonly CollateralMarketDoc[] },
): WalletPoolFacts {
  const marketId = poolIdForRow(row)
  const doc = row.unsupportedLp ? undefined : bands.find((band) => band.slug === marketId)
  const band = doc
    ? buildCollateralBands(bands, { chainId: doc.chainId, pool: doc.pool }).find((entry) => entry.slug === marketId)
    : undefined
  const venue = row.unsupportedLp ? lpVenueLabel(row.unsupportedLp.venue) : markets?.[marketId]?.display?.venue
  return {
    marketId,
    venue: venue?.trim() || null,
    marketName: row.unsupportedLp ? null : markets?.[marketId]?.display?.name?.trim() || null,
    feeTier: row.unsupportedLp ? null : markets?.[marketId]?.display?.feeTier?.trim() || null,
    range: doc ? bandRangeOf(marketId, bands) : null,
    // The held positions' own ticks first (a v3/v4 NFT's range is its own), else the band's.
    inRange: row.unsupportedLp ? null : (row.inRange ?? band?.priceInside ?? null),
    // The listed band's own LTV and collateral factor, where liquidation starts; the balance row's factor without one.
    ltvPct: doc && doc.ltvBps > 0 ? doc.ltvBps / 100 : row.ltvPct != null && Number.isFinite(row.ltvPct) ? row.ltvPct : null,
    liquidationThresholdPct: doc && doc.collateralFactorBps > 0 ? doc.collateralFactorBps / 100 : null,
    riskPremiumBps: resolvePoolRiskPremiumBps(row, markets) ?? null,
  }
}
