import type { LendMarket, LendMarketCategory, LendSystemState } from "@/app/lib/lend-system/model"
import { INITIAL_LIQUIDITY_INDEX } from "@/app/lib/lend-system/model/constants"
import { withLendFixture } from "@/app/lib/market-fixtures"
import { categorizeMarket } from "@/app/lib/markets/category"
import { marketTokenName } from "@/app/lib/markets/token-names"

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
