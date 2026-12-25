import "server-only"
import { api } from "@/convex/_generated/api"
import { publicConvexClient, type PublicReadClient } from "@/app/lib/convex/server-client"
import { fetchBorrowPage } from "@/app/lib/data/providers/borrow"
import type { BorrowPoolRow } from "@/app/lib/borrow-market-rows"
import { bandFiguresFromRows, groupBorrowPoolRows, pairKeyOf } from "@/app/lib/borrow-system/pool-groups"
import { isSandboxRequest } from "@/app/lib/network-mode/server"
import { fixtureLine } from "@/app/lib/market-fixtures"
import {
  buildCollateralBands,
  type CollateralBand,
  type CollateralBandFigures,
  type CollateralMarketDoc,
  type PoolBandsReport,
} from "./collateral-bands"

export async function fetchCollateralMarketDocs(client: PublicReadClient | null = publicConvexClient()): Promise<CollateralMarketDoc[]> {
  if (!client) return []
  try {
    return (await client.query(api.collateralMarkets.list, {})) as unknown as CollateralMarketDoc[]
  } catch {
    return []
  }
}

async function fetchLoopPoolKeys(client: PublicReadClient | null = publicConvexClient()): Promise<Set<string>> {
  if (!client) return new Set()
  try {
    const rows = (await client.query(api.loop.markets, {})) as ReadonlyArray<{ chainId: number; poolId: string }>
    return new Set(rows.map((row) => `${row.chainId}:${row.poolId.toLowerCase()}`))
  } catch {
    return new Set()
  }
}

export async function groupBorrowRowsByPool(
  rows: readonly BorrowPoolRow[],
  /** A reader with its network mode resolved, for a cross-request cache; the request's own by default. */
  client: PublicReadClient | null = publicConvexClient(),
  preloadedDocs?: readonly CollateralMarketDoc[],
): Promise<BorrowPoolRow[]> {
  const [docs, loopPools] = await Promise.all([
    preloadedDocs ? [...preloadedDocs] : fetchCollateralMarketDocs(client),
    fetchLoopPoolKeys(client),
  ])
  const grouped = groupBorrowPoolRows(rows, docs).map((row) =>
    row.fixture ? { ...row, trendValues: fixtureLine(row.id, row.aprMax, 0).values, trendUp: true } : row,
  )
  if (loopPools.size === 0) return grouped
  return grouped.map((row) => {
    const doc = docs.find((entry) => entry.slug === row.id)
    return doc && loopPools.has(`${doc.chainId}:${doc.pool.toLowerCase()}`) ? { ...row, loopPool: true } : row
  })
}

const feeOrder = (bands: readonly CollateralBand[]) => {
  const fee = Number.parseFloat(bands[0]?.feeTier ?? "")
  return Number.isFinite(fee) ? fee : Number.POSITIVE_INFINITY
}

function pairPools(slug: string, docs: readonly CollateralMarketDoc[]): { chainId: number; pools: Map<string, string> } | null {
  const market = docs.find((doc) => doc.slug === slug)
  if (!market) return null
  const key = pairKeyOf(market)
  const pools = new Map<string, string>([[market.pool.toLowerCase(), slug]])
  for (const doc of docs) {
    const pool = doc.pool.toLowerCase()
    if (doc.chainId === market.chainId && pairKeyOf(doc) === key && !pools.has(pool)) pools.set(pool, doc.slug)
  }
  return { chainId: market.chainId, pools }
}

export function pairCollateralBands(
  slug: string,
  docs: readonly CollateralMarketDoc[],
  figures: (slug: string) => CollateralBandFigures | null,
  reportFor: (pool: string) => PoolBandsReport | null = () => null,
): CollateralBand[] {
  const pair = pairPools(slug, docs)
  if (!pair) return []
  return [...pair.pools.keys()]
    .map((pool) => buildCollateralBands(docs, { chainId: pair.chainId, pool, report: reportFor(pool), figures }))
    .sort((a, b) => feeOrder(a) - feeOrder(b))
    .flat()
}

/** Search names the pair with all its tiers, so one range's figure under them read as a fraction of what the page adds up to ("$45.91K" beside four ranges of $332.08K). */
export function pairAvailableToBorrowUsd(
  slug: string,
  docs: readonly CollateralMarketDoc[],
  figures: (slug: string) => CollateralBandFigures | null,
): number | null {
  const remaining = pairCollateralBands(slug, docs, figures)
    .map((band) => band.capacityRemainingUsd)
    .filter((value): value is number => value != null && Number.isFinite(value))
  return remaining.length > 0 ? remaining.reduce((sum, value) => sum + value, 0) : null
}

export function collateralBandFigures(
  rows: readonly BorrowPoolRow[],
  docs: readonly CollateralMarketDoc[],
  sandbox: boolean,
): (slug: string) => CollateralBandFigures | null {
  return bandFiguresFromRows(rows, docs, { poolRowFallback: sandbox })
}

export async function fetchCollateralBands(
  slug: string,
  preloaded?: { docs?: CollateralMarketDoc[]; borrow?: Awaited<ReturnType<typeof fetchBorrowPage>> | null },
): Promise<CollateralBand[]> {
  try {
    const client = publicConvexClient()
    const [docs, borrow, sandbox] = await Promise.all([
      preloaded?.docs ?? fetchCollateralMarketDocs(),
      preloaded?.borrow !== undefined ? preloaded.borrow : fetchBorrowPage().catch(() => null),
      isSandboxRequest(),
    ])
    const pair = pairPools(slug, docs)
    if (!pair) return []
    const figures = collateralBandFigures(borrow?.poolCatalog ?? [], docs, sandbox)
    const reports = new Map(
      await Promise.all(
        [...pair.pools].map(async ([pool, poolSlug]) => {
          const report = client
            ? await client
                .query(api.detailHydration.getBorrowPoolDetail, { slug: poolSlug })
                .then((detail) => (detail as { bands?: PoolBandsReport | null } | null)?.bands ?? null)
                .catch(() => null)
            : null
          return [pool, report] as const
        }),
      ),
    )
    return pairCollateralBands(slug, docs, figures, (pool) => reports.get(pool) ?? null)
  } catch {
    return []
  }
}
