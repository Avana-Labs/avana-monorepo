import type { LendMarket, LendMarketCategory, LendSystemState } from "@/app/lib/lend-system/model"
import { INITIAL_LIQUIDITY_INDEX } from "@/app/lib/lend-system/model/constants"
import { withLendFixture } from "@/app/lib/market-fixtures"
import { categorizeMarket } from "@/app/lib/markets/category"
import { marketTokenName } from "@/app/lib/markets/token-names"

/** Lend state of a wallet before any market snapshot or chain read. Server-safe (no "use client"). */
export function emptyLendSystemState(walletId: string, now = Date.now()): LendSystemState {
  return { now, markets: {}, positions: {}, walletBalances: { [walletId]: {} }, transactions: [] }
}

/**
 * One lend row from services/convex `markets.listMarketSnapshots` (scope === "lend"): one Hub
 * asset. Loose `scope: string` so the raw query result (which also carries asset/pool rows) is
 * assignable without a cast.
 */
export type LendConvexSnapshot = {
  slug: string
  scope: string
  name?: string
  symbol?: string
  chainId?: number
  /** The Hub of this asset (address) and its display label. */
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
  /** The part of `supplyApyPct` borrowers' collateral risk premiums pay (the Sandbox ledger states it; a chain row does not). */
  riskPremiumApyPct?: number
  borrowAprPct?: number
}

function finite(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) ? value : undefined
}

function categoryOf(value: string | undefined, symbol: string): LendMarketCategory {
  return value === "stable" || (!value && categorizeMarket(symbol) === "forex") ? "stable" : "crypto"
}

/**
 * One Lend market built only from what services/convex reports; nothing is filled from a static catalog. The USD
 * figures are kept as reported. With no price for the asset the price is NaN, so token amounts and USD values derived
 * from it read "—" instead of treating the asset as worth $1.
 */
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

/**
 * Replace the Lend markets of a state with the Hub assets services/convex reports. Wallet
 * positions are untouched. Returns the SAME state reference when nothing changed.
 */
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
    // Keep the previous object when only the timestamps differ, so memoized readers stay stable.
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
