import type { LendMarket, LendMarketCategory, LendSystemState } from "@/app/lib/lend-system/model"
import { INITIAL_LIQUIDITY_INDEX } from "@/app/lib/lend-system/model/constants"
import { withLendFixture } from "@/app/lib/market-fixtures"
import { categorizeMarket } from "@/app/lib/markets/category"
import { marketTokenName } from "@/app/lib/markets/token-names"
import { canonicalPriceUsd } from "@/app/lib/prices/canonical"
import { isUsableConvexPrice } from "@/app/lib/prices/validated-convex-price"

/** Lend state of a wallet before any market snapshot or chain read. Server-safe (no "use client"). */
export function emptyLendSystemState(walletId: string, now = Date.now()): LendSystemState {
  return { now, markets: {}, positions: {}, walletBalances: { [walletId]: {} }, transactions: [] }
}

export type LendConvexSnapshot = {
  slug: string
  scope: string
  name?: string
  symbol?: string
  chainId?: number
  hubId?: string
  hubLabel?: string
  category?: string
  reserveFactorPct?: number
  rewardsApyPct?: number
  assetPriceUsd?: number
  priceUpdatedAt?: number
  /** Its USD totals are the stated figures and its token amounts are worked out from them (the Sandbox): the USD never moves with a price. */
  usdTotals?: boolean
  suppliedUsd: number
  borrowedUsd: number
  availableUsd: number
  utilizationPct: number
  supplyApyPct: number
  riskPremiumApyPct?: number
  borrowAprPct?: number
}

/** A Lend row as Convex lists it (markets.listLendMarketSnapshots, or the "lend" rows of listMarketSnapshots). */
export type LendSnapshotRow = Omit<LendConvexSnapshot, "usdTotals"> & { symbol: string; riskPremiumApyPct?: number }

type PriceSnapshot = {
  prices: ReadonlyArray<{ symbol: string; priceUsd: number; confidence?: number; status?: "fresh" | "stale" | "invalid"; updatedAt: number }>
  status: { invalidAfterMs?: number }
}

/** Convex's Lend rows priced by its oracle snapshot: the server render and the live list build the Earn page from the same figures. */
export function lendSnapshotsFromRows(
  rows: ReadonlyArray<LendSnapshotRow>,
  priceSnapshot: PriceSnapshot,
  now = Date.now(),
): LendConvexSnapshot[] {
  const priceBySymbol = new Map(
    priceSnapshot.prices
      .filter((row) => isUsableConvexPrice(row, now, priceSnapshot.status.invalidAfterMs))
      .map((row) => [row.symbol.trim().toLowerCase(), row] as const),
  )
  return rows.map((row) => {
    const price = priceBySymbol.get(row.symbol.trim().toLowerCase())
    return {
      slug: row.slug,
      scope: row.scope,
      name: row.name,
      symbol: row.symbol,
      ...(row.category ? { category: row.category } : {}),
      ...(row.hubId ? { hubId: row.hubId } : {}),
      ...(row.hubLabel ? { hubLabel: row.hubLabel } : {}),
      ...(row.chainId !== undefined ? { chainId: row.chainId } : {}),
      reserveFactorPct: row.reserveFactorPct,
      rewardsApyPct: row.rewardsApyPct,
      // Then the server price seed (layout's loadServerTokenPrices): Sandbox stocks (GOOGL, AAPL…) are priced there but not in the oracle snapshot, and without a price their token amounts read NaN.
      assetPriceUsd: row.assetPriceUsd ?? price?.priceUsd ?? canonicalPriceUsd(row.symbol),
      priceUpdatedAt: row.priceUpdatedAt ?? price?.updatedAt,
      ...(row.assetPriceUsd === undefined ? { usdTotals: true } : {}),
      suppliedUsd: row.suppliedUsd,
      borrowedUsd: row.borrowedUsd,
      availableUsd: row.availableUsd,
      utilizationPct: row.utilizationPct,
      supplyApyPct: row.supplyApyPct,
      ...(typeof row.riskPremiumApyPct === "number" ? { riskPremiumApyPct: row.riskPremiumApyPct } : {}),
      borrowAprPct: row.borrowAprPct,
    }
  })
}

function finite(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) ? value : undefined
}

function categoryOf(value: string | undefined, symbol: string): LendMarketCategory {
  return value === "stable" || (!value && categorizeMarket(symbol) === "forex") ? "stable" : "crypto"
}

export function lendMarketFromSnapshot(row: LendConvexSnapshot, rank: number, now: number): LendMarket {
  const snap = withLendFixture(row)
  const livePrice = finite(snap.assetPriceUsd)
  const price = livePrice !== undefined && livePrice > 0 ? livePrice : Number.NaN
  const supplyApy = (finite(snap.supplyApyPct) ?? 0) / 100
  const rewardsApy = (finite(snap.rewardsApyPct) ?? 0) / 100
  const symbol = snap.symbol?.trim() || snap.slug.toUpperCase()
  return {
    marketId: snap.slug,
    chainId: snap.chainId ?? 0,
    ...(snap.hubId ? { hubId: snap.hubId.toLowerCase(), hubLabel: snap.hubLabel?.trim() || snap.hubId } : {}),
    rank,
    asset: { symbol, name: marketTokenName(symbol, snap.name), priceUsd: price },
    assetPriceUsd: price,
    supplyApy,
    ...(finite(snap.riskPremiumApyPct) !== undefined ? { riskPremiumApy: snap.riskPremiumApyPct! / 100 } : {}),
    rewardsApy,
    totalApy: supplyApy + rewardsApy,
    totalSupplied: snap.suppliedUsd / price,
    totalBorrowed: snap.borrowedUsd / price,
    availableLiquidity: snap.availableUsd / price,
    totalSuppliedUsd: snap.suppliedUsd,
    totalBorrowedUsd: snap.borrowedUsd,
    availableLiquidityUsd: snap.availableUsd,
    utilization: (finite(snap.utilizationPct) ?? 0) / 100,
    reserveFactor: (finite(snap.reserveFactorPct) ?? 0) / 100,
    status: "active",
    riskTier: "low",
    category: categoryOf(snap.category, symbol),
    liquidityIndex: INITIAL_LIQUIDITY_INDEX,
    lastAccrualTimestamp: now,
    priceUpdatedAt: finite(snap.priceUpdatedAt) ?? now,
    ...(snap.fixture ? { fixture: true } : {}),
    ...(snap.usdTotals ? { usdTotals: true } : {}),
  }
}

export function mergeConvexLendSnapshots(
  state: LendSystemState,
  snapshots: readonly LendConvexSnapshot[],
): LendSystemState {
  const rows = snapshots.filter((snap) => snap.scope === "lend")
  if (rows.length === 0) return state
  const now = Date.now()
  const markets: Record<string, LendMarket> = {}
  rows.forEach((snap, index) => {
    const next = lendMarketFromSnapshot(snap, index + 1, now)
    const existing = state.markets[snap.slug]
    markets[snap.slug] =
      existing &&
      JSON.stringify({ ...existing, lastAccrualTimestamp: 0, priceUpdatedAt: 0 }) ===
        JSON.stringify({ ...next, lastAccrualTimestamp: 0, priceUpdatedAt: 0 })
        ? existing
        : next
  })
  const sameKeys =
    Object.keys(markets).length === Object.keys(state.markets).length &&
    Object.entries(markets).every(([key, market]) => state.markets[key] === market)
  return sameKeys ? state : { ...state, markets }
}
