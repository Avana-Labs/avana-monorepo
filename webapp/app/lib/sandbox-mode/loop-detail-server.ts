import "server-only"

import { buildHeroFeedFromConvexSeries } from "@/app/lib/chart-feeds"
import { buildPoolDetail } from "@/app/lib/borrow-detail/detail-base"
import type { PoolDetail, QuickStat, RiskAssessment } from "@/app/lib/borrow-detail/types"
import type { BorrowPoolRow } from "@/app/lib/borrow-market-rows"
import { heroContractFromRows } from "@/app/lib/detail-page/hero-contract"
import { applyDetailContentOverlay } from "@/app/lib/detail-page/live-detail-helpers"
import { parseLoopMarketSlug } from "@/app/lib/loop-system/data"
import { visual, type LoopMarketDetail } from "@/app/lib/loop-system/detail"
import { loopMarketToRow } from "@/app/lib/loop-system/read-model"
import type { LoopFeeMode, LoopMarket } from "@/app/lib/loop-system/types"
import { sandboxServerQuery } from "./server-reads"
import { sandboxLoopMarkets, type SandboxMultiplySnapshotRow } from "./loop-markets"
import {
  maxLiquidationBonus,
  sandboxLoopActivity,
  sandboxLoopChangelog,
  sandboxLoopCollateralBands,
  sandboxLoopParameters,
  sandboxLoopRisk,
  type SandboxParameter,
  type SandboxSnapshotTransaction,
} from "./loop-detail-data"

type Points = ReadonlyArray<{ t: string; v: number }>
type Series = { points?: Points } | null
type ContractRows = Parameters<typeof heroContractFromRows>[0]
type SandboxDebtSpoke = {
  name: string
  loopBorrowedUsd: number
  borrowedUsd: number
  drawCapUsd: number
  utilizationPct: number
  loopMarkets: string[]
}

type SnapshotContent = NonNullable<Parameters<typeof applyDetailContentOverlay>[1]>
/** Stored snapshots still carry the old label; the app says "Deposit", never "Supply". */
const depositWording = <T extends { label: string }>(stat: T): T =>
  stat.label === "Total Supplied" ? { ...stat, label: "Total Deposited" } : stat

type SnapshotQuickStat = { id: string; label: string; value: string; delta?: QuickStat["delta"] }

async function sandboxLoopPool(market: LoopMarket): Promise<{ pool: PoolDetail; parameters: SandboxParameter[] }> {
  const slug = market.poolSlug
  const read = (name: string, args: Record<string, unknown> = { slug }) =>
    sandboxServerQuery(name, args).catch(() => null)
  const [content, riskParameters, risk, quickStats, snapshot] = await Promise.all([
    read("multiply/content:getContent") as Promise<SnapshotContent | null>,
    read("multiply/riskParameters:getRiskParameters") as Promise<{ parameters: SandboxParameter[] } | null>,
    read("multiply/riskAssessment:getRisk") as Promise<RiskAssessment | null>,
    read("markets:getQuickStats", { scope: "multiply", slug }) as Promise<SnapshotQuickStat[] | null>,
    read("markets:getMarketSnapshot", { scope: "multiply", slug }) as Promise<Record<string, unknown> | null>,
  ])
  const parameters = sandboxLoopParameters(riskParameters?.parameters, market)
  const [collateral, debt] = [visual(market.token0.symbol), visual(market.token1.symbol)]
  const row: BorrowPoolRow = {
    id: slug,
    name: market.pairLabel,
    venue: "Sandbox Leverage",
    feeTier: "",
    tvlUsd: market.tvlUsd,
    spoke: slug,
    spokeLabel: "Sandbox Leverage",
    dexId: "sandbox",
    dexLabel: "Sandbox",
    chain: "Sandbox",
    ltv: market.collateralFactor * 100,
    dexes: [],
    borrowableTokens: [debt],
    aprMin: market.swapFeeApr * 100,
    aprMax: market.swapFeeApr * 100,
    availableUsd: market.availableLiquidityUsd ?? 0,
    riskPremiumBps: risk?.premiumBps ?? 0,
    visuals: [collateral, debt],
    constituents: [{ symbol: market.token0.symbol, weight: 1 }],
    collateralExampleUsd: 10_000,
    trendUp: true,
  }
  const base = buildPoolDetail(row)
  const stats: QuickStat[] = [...base.quickStats.filter((stat) => stat.id === "price"), ...(quickStats ?? []).map(depositWording)]
  const withContent = applyDetailContentOverlay(
    { ...base, quickStats: stats, risk: sandboxLoopRisk(risk, market, snapshot, parameters) },
    content,
    { clearWhenMissing: true },
  )
  return {
    parameters,
    pool: {
      ...withContent,
      about: {
        ...withContent.about,
        governanceParameters: {
          parameters,
          changelog: sandboxLoopChangelog(withContent.about.governanceParameters?.changelog, parameters, market),
        },
      },
    },
  }
}

/** The hook's fee settings as Avana deploys them (`contracts/script/deploy/config`): StablePair 0.0007%, VolatilePair 0.04% a side. */
const SANDBOX_HOOK_FEES: Readonly<Record<LoopFeeMode, Readonly<Record<string, string>>>> = {
  stable: { optimalFeeE6: "7" },
  volatile: { restingSpreadE6: "800" },
}

/**
 * A Sandbox Loop market's detail page: the Sandbox Multiply market read as a Loop market, with its
 * supply, borrowed and utilization history, collateral market (stats, risk, risk parameters,
 * changelog), recent activity from the Sandbox snapshot, and its two collateral bands. The hero's
 * contract chip shows the market's vault, the simulated address its About section lists.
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
  const [supply, utilization, supplyBorrow, { pool, parameters }, activity, contractRows, spoke] = await Promise.all([
    series("supply"),
    series("utilization"),
    sandboxServerQuery("markets:getMultiplySupplyBorrow", { slug: market.poolSlug }).catch(() => null) as Promise<{
      borrowed?: { points?: Points }
    } | null>,
    sandboxLoopPool(market),
    sandboxServerQuery("markets:getRecentTransactions", { scope: "multiply", slug: market.poolSlug }).catch(
      () => [],
    ) as Promise<SandboxSnapshotTransaction[] | null>,
    sandboxServerQuery("contractAddresses:listMultiplyAddresses", { marketSlug: market.poolSlug }).catch(
      () => null,
    ) as Promise<ContractRows>,
    sandboxServerQuery("loop/debtSpokeBySlug", { slug: market.poolSlug }).catch(() => null) as Promise<SandboxDebtSpoke | null>,
  ])
  const heroFeed = buildHeroFeedFromConvexSeries(supply?.points ?? [], "usdCompact") ?? undefined
  const heroBorrowedFeed = buildHeroFeedFromConvexSeries(supplyBorrow?.borrowed?.points ?? [], "usdCompact") ?? undefined
  const heroUtilizationFeed = buildHeroFeedFromConvexSeries(utilization?.points ?? [], "percent") ?? undefined
  // The debt side: its Loop Spoke's draw cap and utilization. The market's own supply and utilization history, each scaled so it ends on the Spoke's figure today.
  const endOn = (points: Points, target: number) => {
    const last = points.at(-1)?.v
    return last && last > 0 ? points.map((point) => ({ t: point.t, v: (point.v * target) / last })) : []
  }
  // A utilization share stays within 0-100%: points under today's map onto 0..target and points over it onto
  // target..100, so the line keeps its shape and ends on the Spoke's figure without passing 100%.
  const endOnPercent = (points: Points, target: number) => {
    const last = points.at(-1)?.v
    if (!last || last <= 0) return []
    const end = Math.min(Math.max(target, 0), 100)
    return points.map((point) => {
      const v = Math.min(Math.max(point.v, 0), 100)
      const scaled = v <= last || last >= 100 ? (v * end) / last : end + ((v - last) * (100 - end)) / (100 - last)
      return { t: point.t, v: Math.min(scaled, 100) }
    })
  }
  const heroDrawCapFeed = spoke
    ? (buildHeroFeedFromConvexSeries(endOn(supply?.points ?? [], spoke.drawCapUsd), "usdCompact") ?? undefined)
    : undefined
  const heroSpokeUtilizationFeed = spoke
    ? (buildHeroFeedFromConvexSeries(endOnPercent(utilization?.points ?? [], spoke.utilizationPct), "percent") ?? undefined)
    : undefined
  return {
    id: market.id,
    market,
    hero: {
      visuals: [visual(market.token0.symbol), visual(market.token1.symbol)],
      name: market.pairLabel,
      chain: "Sandbox",
      contract: heroContractFromRows(contractRows, "Pool"),
    },
    ...(heroFeed ? { heroFeed } : {}),
    ...(heroBorrowedFeed ? { heroBorrowedFeed } : {}),
    ...(heroUtilizationFeed ? { heroUtilizationFeed } : {}),
    ...(heroDrawCapFeed ? { heroDrawCapFeed } : {}),
    ...(heroSpokeUtilizationFeed ? { heroSpokeUtilizationFeed } : {}),
    debtSpoke: spoke
      ? {
          name: spoke.name,
          marketBorrowedUsd: spoke.loopBorrowedUsd,
          borrowedUsd: spoke.borrowedUsd,
          drawCapUsd: spoke.drawCapUsd,
          utilizationPct: spoke.utilizationPct,
          loopMarkets: spoke.loopMarkets,
        }
      : null,
    cashflow: {
      swapFeeApr: market.swapFeeApr,
      borrowApr: market.debt.borrowApy,
      donationsUsd30d: 0,
      swapFeesUsd30d: null,
      donationsUnverified30d: 0,
    },
    transactions: sandboxLoopActivity(activity, market, Date.now()),
    swapFeeApr30d: market.swapFeeApr,
    feeConfig: SANDBOX_HOOK_FEES[market.feeMode],
    row: loopMarketToRow(market),
    pool,
    asset: null,
    bands: sandboxLoopCollateralBands(market, maxLiquidationBonus(parameters, market)),
  }
}
