import "server-only"

import { buildHeroFeedFromConvexSeries } from "@/app/lib/chart-feeds"
import { parseLoopMarketSlug } from "@/app/lib/loop-system/data"
import { visual, type LoopMarketDetail } from "@/app/lib/loop-system/detail"
import { loopMarketToRow } from "@/app/lib/loop-system/read-model"
import { sandboxServerQuery } from "./server-reads"
import { sandboxLoopMarkets, type SandboxMultiplySnapshotRow } from "./loop-markets"

type Series = { points?: ReadonlyArray<{ t: string; v: number }> } | null

/**
 * A Sandbox Loop market's detail page: the Sandbox Multiply market read as a Loop market, its
 * supply and utilization history from the Sandbox snapshot, and its rates as the cash flow. The
 * Sandbox has no LP pool, collateral bands or on-chain executions behind a market, so those
 * sections stay empty.
 */
export async function fetchSandboxLoopMarketDetail(slug: string): Promise<LoopMarketDetail | null> {
  const parsed = parseLoopMarketSlug(slug)
  if (!parsed) return null
  const rows = ((await sandboxServerQuery("markets:listMultiplyMarketSnapshots", {})) ?? []) as SandboxMultiplySnapshotRow[]
  const market = sandboxLoopMarkets(rows).find(
    (entry) =>
      entry.poolSlug === parsed.poolSlug && entry.debt.symbol.toLowerCase() === parsed.debtSymbol.toLowerCase(),
  )
  if (!market) return null
  const series = async (metric: string) =>
    (await sandboxServerQuery("markets:getMultiplyHeroSeries", { slug: market.poolSlug, metric, range: "ALL" }).catch(
      () => null,
    )) as Series
  const [supply, utilization] = await Promise.all([series("supply"), series("utilization")])
  const heroFeed = buildHeroFeedFromConvexSeries(supply?.points ?? [], "usdCompact") ?? undefined
  const heroUtilizationFeed = buildHeroFeedFromConvexSeries(utilization?.points ?? [], "percent") ?? undefined
  return {
    id: market.id,
    market,
    hero: {
      visuals: [visual(market.token0.symbol), visual(market.token1.symbol)],
      name: market.pairLabel,
      chain: "Sandbox",
      contract: null,
    },
    ...(heroFeed ? { heroFeed } : {}),
    ...(heroUtilizationFeed ? { heroUtilizationFeed } : {}),
    cashflow: {
      swapFeeApr: market.swapFeeApr,
      borrowApr: market.debt.borrowApy,
      donationsUsd30d: 0,
      swapFeesUsd30d: null,
      donationsUnverified30d: 0,
    },
    transactions: [],
    swapFeeApr30d: market.swapFeeApr,
    feeConfig: null,
    row: loopMarketToRow(market),
    pool: null,
    asset: null,
    bands: [],
  }
}
