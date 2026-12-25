import "server-only"
import { publicConvexClient as convexClient, isNoDeploymentError, type PublicReadClient } from "@/app/lib/convex/server-client"
import { api } from "@/convex/_generated/api"
import type { LendConvexSnapshot } from "@/app/lib/lend-system/market-hydration"
import { reportServerFetchFailure } from "@/app/lib/detail-page/report-server-fetch-failure"
import { isUsableConvexPrice } from "@/app/lib/prices/validated-convex-price"
import { shareMarketRead } from "@/app/lib/detail-page/shared-market-read"
import { readScopeKey } from "@/app/lib/convex/server-client"
import { canonicalPriceUsd } from "@/app/lib/prices/canonical"

export type { ConvexSeriesPoint } from "@/app/lib/borrow-system/market-hydration-server"
export { fetchTokenPrices } from "@/app/lib/borrow-system/market-hydration-server"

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
  try {
    const result = await shareMarketRead(["live-lend", await readScopeKey(), slug], () =>
      client.query(api.detailHydration.getLendDetail, { slug }),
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
      ...(typeof (row as { riskPremiumApyPct?: unknown }).riskPremiumApyPct === "number"
        ? { riskPremiumApyPct: (row as { riskPremiumApyPct: number }).riskPremiumApyPct }
        : {}),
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
