import "server-only"
import { publicConvexClient as convexClient, isNoDeploymentError, type PublicReadClient } from "@/app/lib/convex/server-client"
import { api } from "@/convex/_generated/api"
import type { LendConvexSnapshot } from "@/app/lib/lend-system/market-hydration"
import { reportServerFetchFailure, reportServerFetchSuccess } from "@/app/lib/detail-page/report-server-fetch-failure"
import { isUsableConvexPrice } from "@/app/lib/prices/validated-convex-price"
import { shareMarketRead } from "@/app/lib/detail-page/shared-market-read"
import { readScopeKey } from "@/app/lib/convex/server-client"
import { canonicalPriceUsd } from "@/app/lib/prices/canonical"

/**
 * Server-side Convex fetchers for the lend detail page. Every fetcher degrades to `null`/`[]`
 * when Convex is unconfigured or unreachable, so the page renders off the catalog fallback.
 */

export type { ConvexSeriesPoint } from "@/app/lib/borrow-system/market-hydration-server"
export { fetchTokenPrices } from "@/app/lib/borrow-system/market-hydration-server"

/** Latest-day reference snapshot for a single lend market. */
type LendMarketSnapshot = {
  slug: string
  suppliedUsd: number
  borrowedUsd: number
  availableUsd: number
  utilizationPct: number
  supplyApyPct: number
  borrowAprPct: number
}

export async function fetchLendDetailHydration(slug: string, route?: string) {
  const client = convexClient()
  if (!client) throw new Error("Market data is unavailable. Please try again.")
  const startedAt = Date.now()
  try {
    const result = await shareMarketRead(["live-lend", await readScopeKey(), slug], () =>
      client.query(api.detailHydration.getLendDetail, { slug }),
    )
    reportServerFetchSuccess(
      "fetchLendDetailHydration",
      { product: "lend", route, slug, query: "detailHydration.getLendDetail" },
      Date.now() - startedAt,
    )
    return result
  } catch (error) {
    if (isNoDeploymentError(error)) return null
    reportServerFetchFailure("fetchLendDetailHydration", error, {
      product: "lend",
      route,
      slug,
      query: "detailHydration.getLendDetail",
    })
    throw new Error("Market data is unavailable. Please try again.", { cause: error })
  }
}

/** All lend-scope latest-day snapshots (for SSR list hydration). [] when unreachable. */
export async function fetchLendMarketSnapshots(): Promise<LendConvexSnapshot[]> {
  const client = convexClient()
  if (!client) return []
  try {
    return await readLendMarketSnapshots(client)
  } catch (error) {
    reportServerFetchFailure("fetchLendMarketSnapshots", error)
    return []
  }
}

/** The same snapshots through a given reader; throws when unreachable, so a cache never keeps a failed read. */
export async function readLendMarketSnapshots(client: PublicReadClient): Promise<LendConvexSnapshot[]> {
  const [rows, priceSnapshot] = await Promise.all([
    client.query(api.markets.listLendMarketSnapshots, {}),
    client.query(api.prices.getPriceSnapshot, {}),
  ])
  const priceBySymbol = new Map(
    priceSnapshot.prices
      .filter((row) => isUsableConvexPrice(row, Date.now(), priceSnapshot.status.invalidAfterMs))
      .map((row) => [row.symbol.trim().toLowerCase(), row] as const),
  )
  return rows.map((row) => {
    const price = priceBySymbol.get(row.symbol.trim().toLowerCase())
    return {
      slug: row.slug,
      scope: row.scope,
      name: row.name,
      symbol: row.symbol,
      // Without these the list groups every row under "Other Assets" and drops the Hub and chain.
      ...(row.category ? { category: row.category } : {}),
      ...(row.hubId ? { hubId: row.hubId } : {}),
      ...(row.hubLabel ? { hubLabel: row.hubLabel } : {}),
      ...(row.chainId !== undefined ? { chainId: row.chainId } : {}),
      reserveFactorPct: row.reserveFactorPct,
      rewardsApyPct: row.rewardsApyPct,
      // Then the server price seed (layout's loadServerTokenPrices): Sandbox stocks (GOOGL, AAPL…) are priced there but
      // not in the oracle snapshot, and without a price their token amounts read NaN.
      assetPriceUsd: row.assetPriceUsd ?? price?.priceUsd ?? canonicalPriceUsd(row.symbol),
      priceUpdatedAt: row.priceUpdatedAt ?? price?.updatedAt,
      suppliedUsd: row.suppliedUsd,
      borrowedUsd: row.borrowedUsd,
      availableUsd: row.availableUsd,
      utilizationPct: row.utilizationPct,
      supplyApyPct: row.supplyApyPct,
      // The part of it borrowers' collateral risk premiums pay: the row's green "+X%" (only where the row states it).
      ...(typeof (row as { riskPremiumApyPct?: unknown }).riskPremiumApyPct === "number"
        ? { riskPremiumApyPct: (row as { riskPremiumApyPct: number }).riskPremiumApyPct }
        : {}),
      // The rate a test network's supply APY is computed from: without it the list read 2.97% and the page 3.23%.
      borrowAprPct: row.borrowAprPct,
    }
  })
}

/** Each Lend market's supply APY (percent) for the last 24 hours, hourly, by slug. Empty when unreachable. */
export async function fetchLendSparklines(slugs: readonly string[]): Promise<Record<string, { points: number[]; timestamps?: number[] }>> {
  const client = convexClient()
  if (!client || slugs.length === 0) return {}
  try {
    return await readLendSparklines(client, slugs)
  } catch (error) {
    reportServerFetchFailure("fetchLendSparklines", error)
    return {}
  }
}

/** The same sparklines through a given reader; throws when unreachable, so a cache never keeps a failed read. */
export async function readLendSparklines(
  client: PublicReadClient,
  slugs: readonly string[],
): Promise<Record<string, { points: number[]; timestamps?: number[] }>> {
  if (slugs.length === 0) return {}
  const rows = await client.query(api.markets.getLendSparklines, { slugs: [...slugs] })
  return Object.fromEntries(rows.map(({ slug, points, timestamps }) => [slug, { points, timestamps }]))
}

/** Latest-day reference snapshot for one lend market (slug-scoped). */
export async function fetchLendMarketSnapshot(slug: string): Promise<LendMarketSnapshot | null> {
  const client = convexClient()
  if (!client) return null
  try {
    const match = await client.query(api.markets.getMarketSnapshot, { scope: "lend", slug })
    if (!match) return null
    return {
      slug: match.slug,
      suppliedUsd: match.suppliedUsd,
      borrowedUsd: match.borrowedUsd,
      availableUsd: match.availableUsd,
      utilizationPct: match.utilizationPct,
      supplyApyPct: match.supplyApyPct,
      borrowAprPct: match.borrowAprPct,
    }
  } catch (error) {
    reportServerFetchFailure("fetchLendMarketSnapshot", error)
    return null
  }
}

/** Supply/borrow/utilization series for lend hero secondary tabs. */
export async function fetchLendSupplyBorrow(slug: string) {
  const client = convexClient()
  if (!client) return null
  try {
    return await client.query(api.markets.getLendSupplyBorrow, { slug })
  } catch (error) {
    reportServerFetchFailure("fetchLendSupplyBorrow", error)
    return null
  }
}

/** Recent market transactions (app transactions first, then chain events). */
export async function fetchLendRecentTransactions(slug: string) {
  const client = convexClient()
  if (!client) return null
  try {
    const rows = await client.query(api.markets.getRecentTransactions, { scope: "lend", slug })
    return rows.length > 0 ? rows : null
  } catch (error) {
    reportServerFetchFailure("fetchLendRecentTransactions", error)
    return null
  }
}

/** Latest risk assessment (Risk Premium card) from product-siloed `lendRiskAssessments`. */
export async function fetchLendRisk(slug: string) {
  const client = convexClient()
  if (!client) return null
  try {
    return await client.query(api.lend.riskAssessment.getRisk, { slug })
  } catch (error) {
    reportServerFetchFailure("fetchLendRisk", error)
    return null
  }
}

/** Editorial content (About description/stats/history + FAQs) for a lend market. */
export async function fetchLendContent(slug: string) {
  const client = convexClient()
  if (!client) return null
  try {
    return await client.query(api.lend.content.getContent, { slug })
  } catch (error) {
    reportServerFetchFailure("fetchLendContent", error)
    return null
  }
}

/** Lend-market contract-address rows for detail.about.stats. */
export async function fetchLendContractAddresses(marketSlug: string) {
  const client = convexClient()
  if (!client) return []
  try {
    const rows = await client.query(api.contractAddresses.listLendAddresses, { marketSlug })
    return rows ?? []
  } catch (error) {
    reportServerFetchFailure("fetchLendContractAddresses", error)
    return []
  }
}

/** Lend product — Risk Parameters for About / Risk Parameters grid. */
export async function fetchLendRiskParameters(slug: string) {
  const client = convexClient()
  if (!client) return null
  try {
    return await client.query(api.lend.riskParameters.getRiskParameters, { slug })
  } catch (error) {
    reportServerFetchFailure("fetchLendRiskParameters", error)
    return null
  }
}

/** Lend product — Interest Rate Model curve params + live util/APR. */
export async function fetchLendInterestRateModel(slug: string) {
  const client = convexClient()
  if (!client) return null
  try {
    return await client.query(api.lend.interestRateModel.getInterestRateModel, { slug })
  } catch (error) {
    reportServerFetchFailure("fetchLendInterestRateModel", error)
    return null
  }
}

/** Lend product — siloed market identity. */
export async function fetchLendMarket(slug: string) {
  const client = convexClient()
  if (!client) return null
  try {
    return await client.query(api.lend.markets.getMarket, { slug })
  } catch (error) {
    reportServerFetchFailure("fetchLendMarket", error)
    return null
  }
}
