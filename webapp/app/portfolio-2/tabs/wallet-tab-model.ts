import {
  poolIdForRow,
  resolvePoolRiskPremiumBps,
  type DashboardBorrowMarkets,
} from "@/app/dashboard/dashboard-wallet-tab"
import { buildCollateralBands, type CollateralMarketDoc } from "@/app/lib/detail-page/collateral-bands"
import { loopRangeOf } from "@/app/lib/loop-system/data"
import type { LoopRange } from "@/app/lib/loop-system/types"
import { BORROW_MARKET_OPTIONS, borrowMarketForSpoke } from "@/app/lib/markets/filters"
import { priceTrendOf, type PriceTrends } from "@/app/lib/prices/use-price-trends"
import { SANDBOX_STABLECOIN_SYMBOLS } from "@sandbox/app/lib/borrow-detail/risk-parameters"
import { FIXED_PRICES_USD } from "@sandbox/app/lib/prices/price-aliases"
import { getRegistryToken } from "@sandbox/app/lib/tokens/registry"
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

/**
 * A token's price move over the day (%): its market series' (DefiLlama's hourly series); none moved for a token the app
 * prices at a fixed figure with no series to read (a fixture price such as SpaceX's, Aave's fixed GHO, a USD stablecoin
 * with no live quote such as FRAX), as its value does not move either; undefined for a live token whose series is out.
 */
export function dayMovePct(trends: PriceTrends | undefined, symbol: string): number | undefined {
  if (!trends) return undefined
  const key = symbol.trim().toUpperCase()
  if (getRegistryToken(key)?.priceSource === "fixture" || FIXED_PRICES_USD.has(key.toLowerCase())) return 0
  const trend = priceTrendOf(trends, symbol, undefined)
  if (trend) return Number.isFinite(trend.changePct) && trend.changePct > -100 ? trend.changePct : undefined
  return SANDBOX_STABLECOIN_SYMBOLS.has(key) ? 0 : undefined
}

/**
 * Each token's unit price a day ago (by lowercased asset id): its live unit price taken back by the market's own move
 * over the day (DefiLlama's hourly series), so its P/L line reads the day's real price move on every network
 * (`dayMovePct`). A live token with no series is left out.
 */
export function dayStartUnitBasis(
  rows: readonly DashboardWalletBalanceRow[],
  trends: PriceTrends | undefined,
): Record<string, number> {
  const basis: Record<string, number> = {}
  for (const row of rows) {
    if (row.isLpToken || row.priceUnavailable || !(row.amount > 0) || !(row.valueUsd > 0)) continue
    const movePct = dayMovePct(trends, row.symbol)
    if (movePct === undefined) continue
    basis[row.assetId.toLowerCase()] = row.valueUsd / row.amount / (1 + movePct / 100)
  }
  return basis
}

/**
 * An LP's unit value a day ago: its value now split over its pair ("WETH / USDC", even halves; "80/20 WETH / USDC" by
 * its weights), each part taken back by its token's move over the day, so its line reads what the day's prices did to
 * the tokens it holds now. Undefined when a live token of the pair has no series (`dayMovePct`), or the position is out of range (it then
 * holds one token only, and says so).
 */
export function lpDayStartUnitBasis(
  row: DashboardWalletBalanceRow,
  pairName: string,
  trends: PriceTrends | undefined,
  inRange: boolean | null,
): number | undefined {
  if (inRange === false || row.priceUnavailable || row.unsupportedLp || !(row.amount > 0) || !(row.valueUsd > 0)) return undefined
  const weighted = /^(\d{1,2}(?:\/\d{1,2})+)\s+(.+)$/.exec(pairName.trim())
  const symbols = (weighted ? weighted[2]! : pairName)
    .replace(/\s*\bLP$/i, "")
    .split("/")
    // The tickers alone: words round the pair ("… 0.05%") are not tokens.
    .map((part, index, parts) => {
      const words = part.trim().split(/\s+/)
      return (index === 0 ? words[words.length - 1] : index === parts.length - 1 ? words[0] : part.trim()) ?? ""
    })
    .filter(Boolean)
  if (symbols.length < 2) return undefined
  const shares = weighted ? weighted[1]!.split("/").map(Number) : []
  const total = shares.reduce((sum, share) => sum + share, 0)
  const weights =
    shares.length === symbols.length && total > 0
      ? shares.map((share) => share / total)
      : symbols.map(() => 1 / symbols.length)
  let startShare = 0
  for (const [index, symbol] of symbols.entries()) {
    const movePct = dayMovePct(trends, symbol)
    if (movePct === undefined) return undefined
    startShare += weights[index]! / (1 + movePct / 100)
  }
  return (row.valueUsd * startShare) / row.amount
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
