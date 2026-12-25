import {
  RAY,
  parseFixed,
  type BorrowAssetRecord,
  type BorrowMarketRecord,
  type BorrowMetricSeries,
  type BorrowSystemState,
  type BorrowVisual,
} from "@/app/lib/borrow-system/model"
import { amountToUnits } from "@/app/lib/action-system/amount-input"
import { getTokenIconMeta } from "@/app/lib/token-icons"
import { chainName } from "@/app/lib/chains"
import { withDebtReserveFixture, withPoolFixture } from "@/app/lib/market-fixtures"
import { assetIdSymbol, titleIconUrl } from "@/app/lib/detail-page/title-icon"
import { marketTokenName } from "@/app/lib/markets/token-names"
import { aprToApyPct } from "@/app/lib/rates/aave-reference"
import { borrowSpokeName } from "@/app/lib/borrow-market-rows"

export type ConvexMarketSnapshot = {
  slug: string
  scope: string
  name?: string
  symbol?: string
  chainId?: number
  venueLabel?: string
  category?: string
  description?: string
  spokeId?: string
  spokeName?: string
  hubId?: string
  hubLabel?: string
  hubAssetKey?: string
  hubLiquidityUsd?: number
  feeTier?: string
  liquidationThresholdPct?: number
  maxLtvPct?: number
  premiumBps?: number
  reserveFactorPct?: number
  visuals?: ReadonlyArray<{
    symbol: string
    shortLabel: string
    bgClassName: string
    textClassName: string
    iconUrl?: string
  }>
  suppliedUsd: number
  borrowedUsd: number
  availableUsd: number
  utilizationPct: number
  supplyApyPct: number
  borrowAprPct: number
  tvlUsd: number
  volumeUsd: number
  feesUsd: number
  lpPriceUsd?: number
  assetPriceUsd?: number
}

export function chainLabel(chainId: number | undefined): string {
  return chainId !== undefined ? (chainName(chainId) ?? `Chain ${chainId}`) : "—"
}

function usd6(value: number | undefined) {
  return parseFixed(Math.max(0, Number.isFinite(value) ? (value as number) : 0).toFixed(6), 6)
}

function wadFromPct(pct: number | undefined) {
  return amountToUnits(Math.max(0, Number.isFinite(pct) ? (pct as number) : 0) / 100, 18)
}

function finite(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) ? value : undefined
}

function visualFor(symbol: string): BorrowVisual {
  return {
    symbol,
    shortLabel: symbol.slice(0, 4),
    iconUrl: getTokenIconMeta(symbol).iconUrl ?? null,
    bgClassName: "bg-muted",
    textClassName: "text-foreground",
  }
}

function pairVisuals(snap: ConvexMarketSnapshot): [BorrowVisual, BorrowVisual] {
  const listed = snap.visuals ?? []
  if (listed.length >= 2) {
    const [a, b] = listed
    return [
      { ...a, iconUrl: titleIconUrl(a.symbol, a.iconUrl) },
      { ...b, iconUrl: titleIconUrl(b.symbol, b.iconUrl) },
    ]
  }
  const parts = (snap.name ?? snap.symbol ?? snap.slug)
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean)
  const first = parts[0] ?? snap.symbol ?? snap.slug
  return [visualFor(first), visualFor(parts[1] ?? first)]
}

function emptySeries(label: string, unit: BorrowMetricSeries["unit"]): BorrowMetricSeries {
  return { label, unit, points: [] }
}

function category(value: string | undefined, symbol: string): BorrowAssetRecord["display"]["category"] {
  if (value === "stable") return "stable"
  const upper = symbol.toUpperCase()
  if (upper.includes("BTC")) return "btc"
  if (upper.includes("ETH")) return "eth"
  return "crypto"
}

export { borrowSpokeName }

export function borrowMarketFromSnapshot(
  row: ConvexMarketSnapshot,
  related: readonly ConvexMarketSnapshot[],
): BorrowMarketRecord {
  const snap = withPoolFixture(row)
  const visuals = pairVisuals(snap)
  const cf = wadFromPct(snap.maxLtvPct)
  const spokeId = snap.spokeId ?? ""
  return {
    id: snap.slug,
    spokeId,
    display: {
      name: snap.name?.trim() || `${visuals[0].symbol} / ${visuals[1].symbol}`,
      lpSymbol: snap.symbol?.trim() || `${visuals[0].symbol}-${visuals[1].symbol}`,
      venue: snap.venueLabel ?? "",
      chain: chainLabel(snap.chainId),
      feeTier: snap.feeTier ?? "",
      subtitle: snap.venueLabel ?? "",
      visuals,
    },
    riskConfig: {
      collateralFactorWad: cf,
      liquidationThresholdWad: wadFromPct(snap.liquidationThresholdPct ?? snap.maxLtvPct),
      riskScoreWad: 0n,
    },
    ...(snap.fixture ? { fixture: true } : {}),
    listPremiumBps: finite(snap.premiumBps),
    ...(snap.hubId ? { hubId: snap.hubId.toLowerCase(), hubLabel: snap.hubLabel?.trim() || snap.hubId } : {}),
    ...(snap.spokeName?.trim() ? { spokeName: borrowSpokeName(snap.spokeName) } : {}),
    reserveFactorPct: finite(snap.reserveFactorPct),
    relations: {
      supportedBorrowAssetIds: related
        .filter((row) => row.scope === "asset" && sameSpokeOrChain(row, snap))
        .map((row) => row.slug),
      relatedMarketIds: related
        .filter((row) => row.scope === "pool" && row.slug !== snap.slug && row.spokeId === snap.spokeId)
        .map((row) => row.slug),
    },
    snapshot: {
      lpTokenPriceUsd6: usd6(snap.lpPriceUsd),
      feeApyWad: wadFromPct(aprToApyPct(snap.supplyApyPct)),
      totalLiquidityUsd6: usd6(snap.tvlUsd),
      totalBorrowedUsd6: usd6(snap.borrowedUsd),
      availableUsd6: usd6(snap.availableUsd),
      volume24hUsd6: usd6(snap.volumeUsd),
      fees24hUsd6: usd6(snap.feesUsd),
      totalCollateralShares: 0n,
      supplyIndexRay: RAY,
    },
    detail: { about: snap.description ?? "", faqs: [], parameterChanges: [], governanceNotes: [] },
    analytics: {
      keyMetrics: {},
      engagement: emptySeries("Engagement", "count"),
    },
  }
}

function sameSpokeOrChain(asset: ConvexMarketSnapshot, pool: ConvexMarketSnapshot) {
  if (asset.spokeId && pool.spokeId) return asset.spokeId.toLowerCase() === pool.spokeId.toLowerCase()
  return asset.chainId !== undefined && asset.chainId === pool.chainId
}

export function borrowAssetFromSnapshot(
  row: ConvexMarketSnapshot,
  related: readonly ConvexMarketSnapshot[],
): BorrowAssetRecord {
  const snap = withDebtReserveFixture(row)
  const symbol = snap.symbol?.trim() || assetIdSymbol(snap.slug)
  const borrowed = usd6(snap.borrowedUsd)
  return {
    id: snap.slug,
    baseAssetId: symbol.toLowerCase(),
    spokeId: snap.spokeId ?? "",
    marketIds: related.filter((row) => row.scope === "pool" && sameSpokeOrChain(snap, row)).map((row) => row.slug),
    slug: snap.slug,
    contextLabel: snap.hubLabel ?? snap.venueLabel ?? "",
    symbol,
    display: {
      name: marketTokenName(symbol, snap.name),
      subtitle: snap.hubLabel ?? "",
      chain: chainLabel(snap.chainId),
      category: category(snap.category, symbol),
      visual: snap.visuals?.[0]
        ? { ...snap.visuals[0], iconUrl: titleIconUrl(snap.visuals[0].symbol || symbol, snap.visuals[0].iconUrl) }
        : visualFor(symbol),
    },
    borrowConfig: { baseBorrowAprWad: wadFromPct(snap.borrowAprPct) },
    ...(snap.fixture ? { fixture: true } : {}),
    reserveFactorPct: finite(snap.reserveFactorPct),
    snapshot: {
      priceUsd6: snap.assetPriceUsd !== undefined && snap.assetPriceUsd > 0 ? usd6(snap.assetPriceUsd) : 0n,
      priceChange24hWad: 0n,
      availableLiquidityUsd6: usd6(snap.availableUsd),
      ...(snap.hubAssetKey ? { hubAssetKey: snap.hubAssetKey, hubLiquidityUsd6: usd6(snap.hubLiquidityUsd ?? 0) } : {}),
      totalBorrowedUsd6: borrowed,
      totalDebtSharesUsd6: borrowed,
      ...(finite(snap.utilizationPct) !== undefined ? { utilizationPct: snap.utilizationPct } : {}),
    },
    detail: { about: snap.description ?? "", faqs: [] },
    analytics: { utilization: emptySeries("Utilization", "pct"), supplyBorrow: {} },
  }
}

export function mergeConvexMarketSnapshots(
  state: BorrowSystemState,
  snapshots: readonly ConvexMarketSnapshot[],
): BorrowSystemState {
  const rows = snapshots.filter((snap) => snap.scope === "pool" || snap.scope === "asset")
  if (rows.length === 0) return state
  const markets: Record<string, BorrowMarketRecord> = {}
  const assets: Record<string, BorrowAssetRecord> = {}
  for (const snap of rows) {
    if (snap.scope === "pool") markets[snap.slug] = borrowMarketFromSnapshot(snap, rows)
    else assets[snap.slug] = borrowAssetFromSnapshot(snap, rows)
  }
  const key = (value: unknown) => JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v))
  if (key(markets) === key(state.markets) && key(assets) === key(state.assets)) return state
  return { ...state, markets, assets }
}

export function emptyBorrowSystemState(walletId: string, now = Date.now()): BorrowSystemState {
  return {
    now,
    markets: {},
    assets: {},
    accounts: {
      [walletId]: {
        walletId,
        walletBalanceUsd6: 0n,
        walletLpBalancesUsd6: {},
        interestSettledUsd6: 0n,
        lastUpdatedAt: now,
        collateralPositions: [],
        debtPositions: [],
        rewardPositions: [],
      },
    },
    transactions: [],
  }
}
