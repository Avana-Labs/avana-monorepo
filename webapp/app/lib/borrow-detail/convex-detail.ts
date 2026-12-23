import "server-only"
import { heroContractFromRows } from "@/app/lib/detail-page/hero-contract"
import { requestCache as cache } from "@/app/lib/detail-page/request-cache"
import {
  emptyBorrowSystemState,
  mergeConvexMarketSnapshots,
  type ConvexMarketSnapshot,
} from "@/app/lib/borrow-system/market-hydration"
import {
  fetchBorrowAssetDetailHydration,
  fetchBorrowPoolDetailHydration,
  fetchConvexMarketSnapshot,
  type ConvexContractAddressRow,
} from "@/app/lib/borrow-system/market-hydration-server"
import type { PreloadedQuickStatRow } from "@/app/lib/detail-page/apply-preloaded-overlays"
import { canonicalPriceMap } from "@/app/lib/prices/canonical"
import { priceKey } from "@/app/lib/prices/format"
import { formatOraclePrice, humanPairRate } from "@/app/lib/borrow-detail/formatters"
import { allocationVenueLabel } from "@/app/lib/borrow-detail/allocation"
import { formatBorrowPairLabel, formatRiskPremium } from "@/app/lib/borrow-market-rows"
import { selectBorrowMarketSummaries } from "@/app/lib/borrow-system/selectors"
import { buildAssetDetail, buildPoolDetail, spokeBorrowableFromRecord } from "@/app/lib/borrow-detail/detail-base"
import { getTokenIconMeta } from "@/app/lib/token-icons"
import {
  borrowAssetDetailPath,
  normalizeBorrowAssetRouteId,
  normalizeBorrowMarketRouteId,
} from "@/app/lib/borrow-routes"
import type { BorrowableAssetRef } from "@/app/lib/borrow-detail/cross-market"
import { GUEST_WALLET_ID } from "@/app/lib/data/wallet/profiles"
import {
  applyDetailContentOverlay,
  injectBaselinePrice,
  mergeAliasedQuickStats,
} from "@/app/lib/detail-page/live-detail-helpers"
import { QUICK_STAT_ALIASES } from "@/app/lib/detail-page/live-quick-stats"
import { injectSiloedMarketQuickStats, overlayHeroIdentity } from "@/app/lib/detail-page/siloed-market-overlay"
import {
  debtReserveFixtureRates,
  fixtureInterestRateModel,
  fixtureMarketBorrowAprPct,
  marketFixturesOn,
  withRiskFixture,
  withoutFixtureStats,
  type FixtureHubRates,
} from "@/app/lib/market-fixtures"
import { EMPTY_RISK_ASSESSMENT } from "@/app/lib/detail-page/empty-risk-assessment"
import {
  aboutContractAddressLabelForSalt,
  isAboutContractAddressStat,
  sortAboutContractAddressRows,
} from "@/app/lib/detail-page/about-contract-addresses"
import type { AllocationRow, AssetDetail, PoolDetail, QuickStat } from "./types"
import { buildPoolKeyStatistics } from "./pool-key-stats"
import { plainFigure } from "@/app/lib/currency/locale-digits"

/**
 * Server-only detail builders. The borrow detail pages call these so their numbers come from
 * services/convex and match the list/hero:
 *   - the page is resolved from its services/convex snapshot row (no row → 404)
 *   - reference values (TVL, available, utilization, APY, quick stats) ← snapshot
 *   - HERO chart ← daily series, preloaded on the page
 * A section services/convex does not serve renders its empty state.
 *
 * Kept OUT of `./index.ts` because that module is also imported by client
 * components, and `market-hydration-server.ts` is `server-only`.
 */
const detailWalletId = GUEST_WALLET_ID

/**
 * Convex `getQuickStats` emits supplied/borrowed/utilization/supplyApy/borrowApy.
 * Pool pages still use totalSupplied/totalBorrowed/apr; asset pages now follow the
 * lend headline set (available/supplyApy/borrowApy), so unused Convex ids no-op.
 */
/**
 * Overlay Convex Market-overview quick stats onto the mock headline numbers,
 * keeping mock-only stats (price, rewards, reserve factor, risk exposure) intact.
 * Alias map is the single source in live-quick-stats.ts (shared with the client live grid).
 */
function mergeConvexQuickStats(
  base: QuickStat[],
  convex: ReadonlyArray<{ id: string; value: string; delta?: QuickStat["delta"] }> | null,
): QuickStat[] {
  return mergeAliasedQuickStats(base, convex, QUICK_STAT_ALIASES.borrow)
}

/**
 * Overlay the pool "Price" quick stat with the base asset's USD price (price0) from the
 * canonical per-token prices — a real USD value, NOT the base-in-quote pair ratio.
 *
 * The pair ratio (price0 / price1) is only a USD price when the quote is a USD-pegged asset;
 * for a pool like cbBTC / WETH it is the cross rate (~33.7 WETH per cbBTC), which shown with a
 * "$" prefix reads as a bogus "$33.75" instead of cbBTC's true ~$64k. Showing price0 gives the
 * correct USD figure for every pool and is unchanged for USD-quoted pools (price1 ≈ 1, so
 * price0/price1 ≈ price0). The pair exchange rate still belongs on a dedicated rate line, not
 * on a "$"-formatted USD stat. Both legs must be priced (a fully-priced pool); otherwise the
 * stat is DROPPED rather than surfacing the fabricated mock fallback.
 */
export function injectPoolOraclePrice(
  quickStats: QuickStat[],
  prices: Record<string, number> | null,
  symbol0: string,
  symbol1: string,
): QuickStat[] {
  const p0 = prices?.[priceKey(symbol0)]
  const p1 = prices?.[priceKey(symbol1)]
  const pair = p0 === undefined || p1 === undefined ? null : humanPairRate(p0, p1, symbol0, symbol1)
  if (!pair) {
    return quickStats.filter((s) => s.id !== "price" && s.id !== "oraclePrice")
  }
  // Pool price = the pair spot rate: the dearer leg priced in the other leg's units (not USD), so it differs per pool
  // (cbBTC/WETH ≈ 33.7 WETH vs cbBTC/USDC ≈ 64k USDC), never mislabels a non-USD rate with a "$", and never reads as a
  // tiny inverted figure ("0.000011 WBTC"). The tooltip carries the USD value.
  const value = pair.label
  const tooltip =
    `${pair.label} (${formatOraclePrice(pair.baseUsd)}) — the pair spot rate, ` +
    `P(${pair.base}) ÷ P(${pair.quote}) from the oracle, with the USD value of ${pair.base} shown in parentheses.`
  return quickStats.map((s) => (s.id === "price" || s.id === "oraclePrice" ? { ...s, value, tooltip } : s))
}

/**
 * Restate the "Risk premium" quick stat (Market data > Risk exposure) from the SAME
 * premium the Risk assessment card renders (detail.risk.premiumBps), so a page never
 * shows two different values for the one metric. The mock quick stat comes from the
 * catalog row while risk is overlaid from Convex; without this they can disagree.
 */
export function syncQuickStatsRiskPremium(quickStats: QuickStat[], premiumBps: number): QuickStat[] {
  // The collateral premium is a share of the base rate, not APR points.
  const value = formatRiskPremium(premiumBps)
  return quickStats.map((s) => (s.id === "riskPremium" ? { ...s, value } : s))
}

/**
 * Derive the asset `historicalUtilization` series from the `supplyBorrow` utilization series.
 *
 * `getHistoricalUtilization` used to read a SECOND, identical 1Y window of the same asset's
 * daily rows just to project `utilizationPct` — the exact series `getSupplyBorrow` already
 * builds from those same rows. Convex reported both queries at 16.6 MB: the same bytes,
 * twice, on every asset detail render. The points are identical, so only the id suffix is
 * restated, keeping downstream series keys byte-for-byte what they were.
 */
export function deriveHistoricalUtilization<T extends { id: string }>(utilization: T | null | undefined): T | null {
  if (!utilization) return null
  return { ...utilization, id: utilization.id.replace(/:sb:utilization$/, ":historical-utilization") }
}

/**
 * Fail-closed empty defaults used when a Convex query returns null. These stand in for
 * the removed nullish-mock cascades — the mock's shape survives (so UI type contracts
 * hold) but none of its VALUES leak into the hydrated detail. Each shape is the minimal
 * that makes the corresponding UI section render empty (no rows, no bars).
 */
const EMPTY_SERIES = { id: "empty", label: "", points: [] }
const EMPTY_SUPPLY_BORROW = {
  supplied: { id: "supplied", label: "Supplied", points: [] },
  borrowed: { id: "borrowed", label: "Borrowed", points: [] },
  utilization: { id: "utilization", label: "Utilization", points: [] },
}

function mapConvexBorrowables(
  rows: ReadonlyArray<{ id: string; name: string; symbol: string; borrowAprPct: number }> | null,
): BorrowableAssetRef[] | undefined {
  if (!rows || rows.length === 0) return undefined
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    symbol: row.symbol,
    visual: {
      symbol: row.symbol,
      shortLabel: row.symbol.slice(0, 1),
      iconUrl: getTokenIconMeta(row.symbol).iconUrl ?? undefined,
      bgClass: "bg-muted",
      textClass: "text-foreground",
    },
    apy: row.borrowAprPct,
    // poolBorrowables carries no liquidity; the "… Supply" sub-label stays empty.
    tvlUsd: undefined,
    href: borrowAssetDetailPath(row.id),
  }))
}

function collateralFactorFromRiskParameters(
  parameters: ReadonlyArray<{ id: string; value: string }> | null | undefined,
): number | undefined {
  const raw = parameters?.find((parameter) => parameter.id === "collateralFactor")?.value
  if (!raw) return undefined
  const numeric = Number.parseFloat(plainFigure(raw).replace(/[^0-9.-]/g, ""))
  return Number.isFinite(numeric) ? numeric : undefined
}

function hydrateAllocationRows(
  rows:
    | ReadonlyArray<{
        poolSlug: string
        poolName: string
        venueLabel: string
        sharePct: number
        valueUsd: number
        utilizationPct: number
        borrowAprPct: number
        tokenSymbols?: readonly string[]
      }>
    | null
    | undefined,
  assetId: string,
  fixture?: { rates: FixtureHubRates; chainHubAprPct: number },
): AllocationRow[] | null {
  if (!rows || rows.length === 0) return null
  return foldAllocationByPair(rows).map((row) => {
    const named = row.tokenSymbols?.length === 2 ? row.tokenSymbols : row.poolName.split("/").map((part) => part.trim())
    const [first = row.poolName, second = first] = named
    const visual = (symbol: string) => ({
      symbol,
      shortLabel: symbol.slice(0, 4),
      iconUrl: getTokenIconMeta(symbol).iconUrl ?? undefined,
      bgClass: "bg-muted",
      textClass: "text-foreground",
    })
    return {
      id: `${assetId}-${row.poolSlug}`,
      poolName: row.poolName,
      venueLabel: allocationVenueLabel({ dexLabel: row.venueLabel, venue: row.venueLabel }),
      visuals: [visual(first), visual(second)] as AllocationRow["visuals"],
      sharePct: row.sharePct,
      valueUsd: row.valueUsd,
      utilizationPct: row.utilizationPct,
      // A test network's fixture Hub: its rate × (1 + this market's collateral risk, read off the chain's two rates).
      borrowAprPct: fixture
        ? fixtureMarketBorrowAprPct(fixture.rates, { chainMarketAprPct: row.borrowAprPct, chainHubAprPct: fixture.chainHubAprPct })
        : row.borrowAprPct,
    }
  })
}

/**
 * A pool page's "Assets you can borrow" on a test network: an asset whose Hub is a fixture one pays the Hub's fixture
 * rate × (1 + this market's collateral risk). The rows carry no Hub figures, so each reads its Spoke row's (only on a
 * chain this applies to).
 */
async function withPoolBorrowablesFixture<Row extends { id: string; symbol: string; borrowAprPct: number }>(
  chainId: number | undefined,
  rows: readonly Row[],
): Promise<Row[]> {
  if (!marketFixturesOn(chainId) || rows.length === 0) return [...rows]
  const spokes = await Promise.all(rows.map((row) => fetchConvexMarketSnapshot("asset", row.id)))
  return rows.map((row, index) => {
    const spoke = spokes[index]
    const rates = spoke ? debtReserveFixtureRates({ ...spoke, symbol: spoke.symbol ?? row.symbol }) : null
    return rates && spoke
      ? { ...row, borrowAprPct: fixtureMarketBorrowAprPct(rates, { chainMarketAprPct: row.borrowAprPct, chainHubAprPct: spoke.borrowAprPct }) }
      : row
  })
}

/**
 * One row per pair (Josue, 22 Dec: "USDC / GHO" twice and raw "univ4-USDC-USDe-100" rows): a pair's bands and fee tiers
 * on this Spoke fold into one row, as the Borrow list folds them. Its value and share add up; its utilization and rate
 * are value-weighted; it links to the pair's largest pool. Rows without their symbols keep their own pool.
 */
function foldAllocationByPair<
  Row extends { poolSlug: string; poolName: string; sharePct: number; valueUsd: number; utilizationPct: number; borrowAprPct: number; tokenSymbols?: readonly string[] },
>(rows: readonly Row[]): Row[] {
  const groups = new Map<string, Row[]>()
  for (const row of rows) {
    const key = row.tokenSymbols?.length === 2 ? [...row.tokenSymbols].map((s) => s.toUpperCase()).sort().join("/") : `pool:${row.poolSlug}`
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  return [...groups.values()].map((group) => {
    if (group.length === 1) return group[0]!
    const lead = [...group].sort((a, b) => b.valueUsd - a.valueUsd)[0]!
    const value = group.reduce((sum, row) => sum + row.valueUsd, 0)
    const weighted = (pick: (row: Row) => number) =>
      value > 0 ? group.reduce((sum, row) => sum + pick(row) * row.valueUsd, 0) / value : pick(lead)
    return {
      ...lead,
      // The pair, not one band's own name ("USDC / USDe Narrow").
      poolName: lead.tokenSymbols?.length === 2 ? lead.tokenSymbols.join(" / ") : lead.poolName,
      sharePct: group.reduce((sum, row) => sum + row.sharePct, 0),
      valueUsd: value,
      utilizationPct: weighted((row) => row.utilizationPct),
      borrowAprPct: weighted((row) => row.borrowAprPct),
    }
  })
}

async function enrichAllocationWithCollateralFactors(
  allocation: AllocationRow[] | null,
  assetId: string,
  preloadedRiskRows?: ReadonlyArray<{ slug: string; parameters: ReadonlyArray<{ id: string; value: string }> }> | null,
): Promise<AllocationRow[] | null> {
  if (!allocation || allocation.length === 0) return allocation
  const riskRows = preloadedRiskRows ?? []
  const cfByPool = new Map<string, number>()
  for (const row of riskRows ?? []) {
    const cf = collateralFactorFromRiskParameters(row.parameters)
    if (cf !== undefined) cfByPool.set(row.slug, cf)
  }
  if (cfByPool.size === 0) return allocation
  return allocation.map((row) => {
    const prefix = `${assetId}-`
    const poolSlug = row.id.startsWith(prefix) ? row.id.slice(prefix.length) : row.id
    const collateralFactorPct = cfByPool.get(poolSlug)
    return collateralFactorPct === undefined ? row : { ...row, collateralFactorPct }
  })
}

type ContractStat = { label: string; value: string; href: string; address: string }

/**
 * Contract-address rows for the About card, from services/convex (manifest addresses). A row's
 * salt maps to a display label when it is one of the known kinds; otherwise its own label shows.
 */
function contractRowToStat(row: ConvexContractAddressRow): ContractStat {
  return {
    label: aboutContractAddressLabelForSalt(row.salt) ?? row.label,
    value: row.label,
    href: row.href,
    address: row.address,
  }
}

/**
 * Replace (not append) the About card's contract-address rows with the canonical
 * Vault / Token / Risk Manager / Oracle Router set from Convex. Stripping any
 * pre-existing contract rows first makes this idempotent against stale/double-seeded
 * `content.stats` (including legacy Staking rows), so the card always shows exactly
 * four. When Convex has no rows (offline), leave the seeded stats untouched.
 */
function injectContractAddressStats<T extends { about: AssetDetail["about"] | PoolDetail["about"] }>(
  detail: T,
  rows: readonly ConvexContractAddressRow[],
): T {
  const contractRows = sortAboutContractAddressRows(rows.filter((row) => Boolean(row.href || row.label)))
  if (contractRows.length === 0) return detail
  const seen = new Set<string>()
  const contractStats: ContractStat[] = []
  for (const stat of contractRows.map(contractRowToStat)) {
    if (seen.has(stat.label)) continue
    seen.add(stat.label)
    contractStats.push(stat)
  }
  return {
    ...detail,
    about: {
      ...detail.about,
      stats: [...detail.about.stats.filter((stat) => !isAboutContractAddressStat(stat)), ...contractStats],
    },
  }
}

function applyRiskParametersToAbout<T extends { about: AssetDetail["about"] | PoolDetail["about"] }>(
  detail: T,
  riskParameters:
    | { parameters: ReadonlyArray<{ id: string; label: string; value: string; description?: string }> }
    | null
    | undefined,
): T {
  if (!riskParameters?.parameters.length) return detail
  return {
    ...detail,
    about: {
      ...detail.about,
      governanceParameters: {
        parameters: riskParameters.parameters.map((parameter) => ({
          id: parameter.id,
          label: parameter.label,
          value: parameter.value,
          description: parameter.description,
        })),
        changelog: detail.about.governanceParameters?.changelog ?? [],
      },
    },
  }
}

async function getPoolDetailFromConvexUncached(id: string): Promise<PoolDetail | null> {
  const routeId = normalizeBorrowMarketRouteId(id)
  // Hero and quick stats are loaded on the page and merged
  // via applyPoolPreloadedOverlays — not fetched here.
  const hydration = await fetchBorrowPoolDetailHydration(routeId, `/borrow/collateral/${id}`)
  const {
    snapshot,
    transactions,
    risk,
    content,
    riskParameters,
    poolBorrowables = [],
    liquidationRisk,
    siloedMarket,
    contractAddresses = [],
    keyStats,
  } = hydration ?? {}
  const snap = snapshot?.scope === "pool" ? (snapshot as ConvexMarketSnapshot) : null
  // The page exists only for a market services/convex reports.
  if (!snap) return null
  const borrowables = await withPoolBorrowablesFixture(snap.chainId, poolBorrowables)
  const state = mergeConvexMarketSnapshots(emptyBorrowSystemState(detailWalletId), [snap])
  const row = selectBorrowMarketSummaries(state, detailWalletId).find((candidate) => candidate.id === snap.slug)
  if (!row) return null
  const detail = buildPoolDetail({ ...row, name: formatBorrowPairLabel(row) })
  const convexRisk = (risk as typeof detail.risk | null) ?? null
  const baseQuickStats = syncQuickStatsRiskPremium(
    injectSiloedMarketQuickStats(
      injectPoolOraclePrice(
        detail.quickStats,
        canonicalPriceMap(),
        detail.row.visuals[0].symbol,
        detail.row.visuals[1].symbol,
      ),
      siloedMarket,
    ),
    convexRisk?.premiumBps ?? row.riskPremiumBps,
  )
  const hydrated = applyDetailContentOverlay(
    {
      ...detail,
      quickStats: baseQuickStats,
      keyStatistics: buildPoolKeyStatistics(
        baseQuickStats.find((stat) => stat.id === "price"),
        keyStats ?? null,
      ),
      // heroFeed / heroBorrowedFeed / heroUtilizationFeed are set by the page from the
      // cached hero series loaded by the page.
      transactions: (transactions as typeof detail.transactions | null) ?? [],
      // The row is about one of the assets this market can borrow; services/convex does not name it.
      risk: withRiskFixture(convexRisk ?? EMPTY_RISK_ASSESSMENT, snap.chainId, poolBorrowables[0]?.symbol),
      borrowableAssets: mapConvexBorrowables(borrowables),
      // Never fabricate liquidation KPIs: without rows the card renders its empty state.
      liquidationRisk: liquidationRisk?.stats?.length ? [...liquidationRisk.stats] : [],
    },
    content,
    { clearWhenMissing: true },
  )

  const hero = overlayHeroIdentity(hydrated.hero, siloedMarket)
  const withIdentity = injectContractAddressStats(
    {
      ...hydrated,
      hero: {
        ...hero,
        name: formatBorrowPairLabel(hero),
        contract: heroContractFromRows(contractAddresses, "Pool"),
      },
    },
    contractAddresses,
  )

  if (!riskParameters?.parameters.length) return withIdentity
  return applyRiskParametersToAbout(withIdentity, riskParameters)
}

async function getAssetDetailFromConvexUncached(id: string): Promise<AssetDetail | null> {
  const slug = normalizeBorrowAssetRouteId(id)
  // Hero and quick stats are loaded on the page.
  const hydration = await fetchBorrowAssetDetailHydration(slug, `/borrow/assets/${id}`)
  const {
    snapshot,
    supplyBorrow,
    transactions,
    allocation = [],
    allocationRiskParameters = null,
    risk,
    content,
    riskParameters,
    interestRateModel,
    siloedMarket,
    contractAddresses = [],
  } = hydration ?? {}
  const snap = snapshot?.scope === "asset" ? (snapshot as ConvexMarketSnapshot) : null
  // The page exists only for a debt reserve services/convex reports.
  if (!snap) return null
  const state = mergeConvexMarketSnapshots(emptyBorrowSystemState(detailWalletId), [snap])
  const assetRecord = state.assets[snap.slug]
  if (!assetRecord) return null
  const record = spokeBorrowableFromRecord(assetRecord)
  const detail = buildAssetDetail(record, assetRecord.display.chain)

  const historicalUtilization = deriveHistoricalUtilization(supplyBorrow?.utilization)

  // A fixture Hub (a test network's made-up usage): Aave's curve at that usage, the rate the row shows.
  const fixtureRates = assetRecord.fixture ? debtReserveFixtureRates(snap) : null
  const allocationRows = hydrateAllocationRows(
    allocation,
    record.id,
    fixtureRates ? { rates: fixtureRates, chainHubAprPct: snap.borrowAprPct } : undefined,
  )
  const allocationWithCf = await enrichAllocationWithCollateralFactors(
    allocationRows,
    record.id,
    allocationRiskParameters,
  )

  const hydrated = applyDetailContentOverlay(
    {
      ...detail,
      quickStats: injectSiloedMarketQuickStats(injectBaselinePrice(detail.quickStats, record.symbol), siloedMarket),
      // Hero feeds are assigned by the page from the public history cache.
      supplyBorrow: (supplyBorrow as typeof detail.supplyBorrow | null) ?? EMPTY_SUPPLY_BORROW,
      historicalUtilization: (historicalUtilization as typeof detail.historicalUtilization | null) ?? EMPTY_SERIES,
      transactions: (transactions as typeof detail.transactions | null) ?? [],
      allocation: (allocationWithCf as typeof detail.allocation | null) ?? [],
      risk: withRiskFixture((risk as typeof detail.risk | null) ?? EMPTY_RISK_ASSESSMENT, snap.chainId, record.symbol),
      interestRateModel: fixtureRates
        ? { ...fixtureInterestRateModel(fixtureRates), hubLiquidityUsd: snap.hubLiquidityUsd }
        : interestRateModel
        ? {
            hubLiquidityUsd: snap.hubLiquidityUsd,
            utilizationPct: interestRateModel.utilizationPct,
            borrowAprPct: interestRateModel.borrowAprPct,
            optimalUtilizationPct: interestRateModel.optimalUtilizationPct,
            slopeBelowOptimalPct: interestRateModel.slopeBelowOptimalPct,
            slopeAboveOptimalPct: interestRateModel.slopeAboveOptimalPct,
            baseBorrowRatePct: interestRateModel.baseBorrowRatePct,
          }
        : undefined,
    },
    content,
    { clearWhenMissing: true },
  )

  return applyRiskParametersToAbout(
    injectContractAddressStats(
      {
        ...hydrated,
        hero: {
          ...overlayHeroIdentity(hydrated.hero, siloedMarket),
          contract: heroContractFromRows(contractAddresses, "Token"),
        },
      },
      contractAddresses,
    ),
    riskParameters,
  )
}

// Request-scoped memoization keeps these builders safe if the route is rendered more
// than once during the same RSC request (the page and its metadata share one fetch).
export const getPoolDetailFromConvex = cache(getPoolDetailFromConvexUncached)
export const getAssetDetailFromConvex = cache(getAssetDetailFromConvexUncached)

/**
 * Merge page `preloadQuery` results for quick stats onto a builder detail.
 * Re-applies pool oracle price + risk-premium sync after the Convex merge (C03).
 */
export function applyPoolPreloadedOverlays(
  detail: PoolDetail,
  overlays: {
    quickStats?: ReadonlyArray<PreloadedQuickStatRow> | null
  },
): PoolDetail {
  const quickStats =
    overlays.quickStats != null
      ? syncQuickStatsRiskPremium(
          injectPoolOraclePrice(
            mergeConvexQuickStats(detail.quickStats, withoutFixtureStats(overlays.quickStats, detail.row)),
            canonicalPriceMap(),
            detail.row.visuals[0].symbol,
            detail.row.visuals[1].symbol,
          ),
          detail.row.riskPremiumBps,
        )
      : detail.quickStats
  // The Key Statistics price follows the restated pair rate; its other figures are the pool's own.
  const price = quickStats.find((stat) => stat.id === "price")
  const keyStatistics =
    price && detail.keyStatistics
      ? detail.keyStatistics.map((stat) => (stat.id === "price" ? price : stat))
      : detail.keyStatistics
  return {
    ...detail,
    quickStats,
    ...(keyStatistics ? { keyStatistics } : {}),
  }
}

/** Same as applyPoolPreloadedOverlays for asset details (baseline price, not pair rate). */
export function applyAssetPreloadedOverlays(
  detail: AssetDetail,
  overlays: {
    quickStats?: ReadonlyArray<PreloadedQuickStatRow> | null
    /** Token symbol for injectBaselinePrice. */
    baselinePriceSymbol: string
  },
): AssetDetail {
  const quickStats =
    overlays.quickStats != null
      ? injectBaselinePrice(
          mergeConvexQuickStats(detail.quickStats, withoutFixtureStats(overlays.quickStats, detail.row)),
          overlays.baselinePriceSymbol,
        )
      : detail.quickStats
  return {
    ...detail,
    quickStats,
  }
}
