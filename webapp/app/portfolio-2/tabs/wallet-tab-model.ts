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

/** The Wallet tab's totals: its tokens, its unpledged LPs, and the two together (the "Tokens + LPs" stat, S7-08). */
export type WalletTabFigures = { tokensUsd: number; poolsUsd: number; balanceUsd: number }

/** A row nothing prices (a failed or zero feed) counts for nothing, as on the current Portfolio. */
function pricedValueUsd(rows: readonly DashboardWalletBalanceRow[]): number {
  return rows.reduce((sum, row) => (row.priceUnavailable || !(row.valueUsd > 0) ? sum : sum + row.valueUsd), 0)
}

/** The tab's totals, from the rows it lists, so its stat and its two section notes always add up. */
export function walletTabFigures(
  tokens: readonly DashboardWalletBalanceRow[],
  pools: readonly DashboardWalletBalanceRow[],
): WalletTabFigures {
  const tokensUsd = pricedValueUsd(tokens)
  const poolsUsd = pricedValueUsd(pools)
  return { tokensUsd, poolsUsd, balanceUsd: tokensUsd + poolsUsd }
}

/**
 * How far from a token's live price a recorded unit price may sit and still be a price the token traded at: half,
 * either way. A balance row carries no time, so the live price stands in for the price when it was recorded: a Sandbox
 * session lives in one tab, where the market moves a few percent, while a recording error (USD booked as tokens, a
 * decimals slip) lands far outside.
 */
export const RECORDED_PRICE_BAND = 0.5

/** A wallet token's live price by asset id, as the token rows value it: its catalog symbol's price. */
export function livePriceByAssetId(priceFor: (symbol: string) => number | undefined) {
  return (assetId: string) => priceFor(getSwapAsset(assetId)?.symbol ?? assetId)
}

/**
 * Each token's cost basis per unit (by lowercased asset id) from the value its balance rows were recorded at. The
 * Sandbox engine records a token's USD value when it enters the wallet (the grant, a swap), and the app revalues the
 * same rows at today's price, so the recorded value is what the wallet paid: the basis of its unrealized P/L.
 *
 * With `livePriceOf`, a row whose recorded unit price sits more than `RECORDED_PRICE_BAND` from the token's live price
 * is left out, so one bad row cannot skew the basis; a token left with no row shows no P/L rather than a wrong one.
 */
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

/** What a Pools row shows of one unpledged LP, beyond its name and value. */
export type WalletPoolFacts = {
  /** The market the LP pledges into: the action page's `market`. */
  marketId: string
  /** The DEX it was minted on; null when the market is not loaded yet. */
  venue: string | null
  /** The market's name and fee tier as it lists them ("80/20 WETH/AAVE", "0.30%"); null when not loaded. */
  marketName: string | null
  feeTier: string | null
  /** The market's band: Full range, or a Custom band around its center price. Null without the band market. */
  range: LoopRange | null
  /** Whether the pool's price is inside the band; null when the band's tick is not reported. */
  inRange: boolean | null
  ltvPct: number | null
  riskPremiumBps: number | null
}

/** A listed band market's range (Full range, or a Custom band around its center price); null when it is not listed. */
export function bandRangeOf(marketId: string, bands: readonly CollateralMarketDoc[]): LoopRange | null {
  const doc = bands.find((band) => band.slug === marketId)
  return doc ? loopRangeOf({ kind: doc.kind, band: { lower: doc.bandLower, upper: doc.bandUpper } }) : null
}

/** The range an LP row names, as its English translation key: the one wording the Wallet and Borrow rows share. */
export function lpRangeKey(range: LoopRange | null): "Full range" | "Custom range" | null {
  return range ? (range.kind === "full" ? "Full range" : "Custom range") : null
}

/** The DEX's display name for an LP venue id ("uniswap-v2", "slipstream"...), as the Borrow filters name it. */
export function lpVenueLabel(venue: string): string {
  const market = borrowMarketForSpoke(venue)
  return BORROW_MARKET_OPTIONS.find((option) => option.id === market)?.label ?? venue
}

/**
 * The facts of one unpledged LP row: its venue and terms from the Borrow session's market (as the current Portfolio
 * reads them), and its range from the listed band market (`collateralMarkets.list`). A Full range band holds every
 * price, so it reads in range without a tick; a Custom band reads in range only when its pool's tick is reported.
 */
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
    inRange: band?.priceInside ?? null,
    ltvPct: row.ltvPct != null && Number.isFinite(row.ltvPct) ? row.ltvPct : null,
    riskPremiumBps: resolvePoolRiskPremiumBps(row, markets) ?? null,
  }
}
