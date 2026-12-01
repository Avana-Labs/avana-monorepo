import "server-only"

import { buildHeroFeedFromConvexSeries } from "@/app/lib/chart-feeds"
import { buildPoolDetail } from "@/app/lib/borrow-detail/detail-base"
import type { PoolDetail, QuickStat, RiskAssessment } from "@/app/lib/borrow-detail/types"
import type { BorrowPoolRow } from "@/app/lib/borrow-market-rows"
import { applyDetailContentOverlay } from "@/app/lib/detail-page/live-detail-helpers"
import { EMPTY_RISK_ASSESSMENT } from "@/app/lib/detail-page/empty-risk-assessment"
import { parseLoopMarketSlug } from "@/app/lib/loop-system/data"
import { visual, type LoopMarketDetail } from "@/app/lib/loop-system/detail"
import { loopMarketToRow } from "@/app/lib/loop-system/read-model"
import type { LoopMarket, LoopTxHistoryRow } from "@/app/lib/loop-system/types"
import type { CollateralBand } from "@/app/lib/detail-page/collateral-bands"
import type { LoopCategory } from "@/app/lib/loop-system/categories"
import { sandboxServerQuery } from "./server-reads"
import { sandboxLoopMarkets, type SandboxMultiplySnapshotRow } from "./loop-markets"

type Points = ReadonlyArray<{ t: string; v: number }>
type Series = { points?: Points } | null

// The Sandbox snapshot's reads of one Multiply market (`snapshot/multiply/<slug>.json`).
type Parameter = { id: string; label: string; value: string; description?: string }
type Changelog = NonNullable<PoolDetail["about"]["governanceParameters"]>["changelog"]
type SnapshotContent = NonNullable<Parameters<typeof applyDetailContentOverlay>[1]>
type SnapshotTransaction = {
  id: string
  at: string
  kind: string
  amountLabel: string
  tokenAmountLabel?: string
  tokenSymbol?: string
  walletLabel?: string
  txHashShort?: string
}
type SnapshotQuickStat = { id: string; label: string; value: string; delta?: QuickStat["delta"] }

/** The Loop kind of a Sandbox Multiply transaction: opening and adding raise leverage, reducing lowers it. */
const LOOP_KIND: Record<string, LoopTxHistoryRow["kind"]> = {
  open: "loop",
  add: "loop",
  reduce: "deleverage",
  close: "close",
}

/** A deterministic short hash from a seed (FNV-1a), for the simulated transactions the snapshot labels "sim-…". */
function seededHash(seed: string) {
  let hash = 0x811c9dc5
  let out = ""
  for (let round = 0; out.length < 12; round += 1) {
    for (const char of `${seed}:${round}`) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0
    out += hash.toString(16).padStart(8, "0")
  }
  return `0x${out.slice(0, 4)}…${out.slice(-4)}`
}

/** The snapshot's recent Multiply activity as Loop rows, amounts in USD (the Sandbox prices every action in USD). */
function loopTransactions(rows: readonly SnapshotTransaction[], market: LoopMarket): LoopTxHistoryRow[] {
  return rows.flatMap((row) => {
    const kind = LOOP_KIND[row.kind]
    if (!kind) return []
    return [
      {
        id: row.id,
        at: row.at,
        kind,
        amountLabel: row.amountLabel,
        ...(row.tokenAmountLabel ? { tokenAmountLabel: row.tokenAmountLabel } : {}),
        tokenSymbol: row.tokenSymbol ?? market.token0.symbol,
        ...(row.walletLabel ? { walletLabel: row.walletLabel } : {}),
        txHashShort: !row.txHashShort || row.txHashShort.startsWith("sim-") ? seededHash(row.id) : row.txHashShort,
      },
    ]
  })
}

/** The Loop row's collateral factor and liquidation threshold, by risk-parameter id. */
function listedParameters(market: LoopMarket, digits: number): Record<string, string> {
  const pct = (fraction: number) => `${(fraction * 100).toFixed(digits)}%`
  return {
    collateralFactor: pct(market.collateralFactor),
    ...(market.liquidationThreshold != null ? { liquidationThreshold: pct(market.liquidationThreshold) } : {}),
  }
}

/**
 * The risk parameters with the Loop row's collateral factor and liquidation threshold (the snapshot's
 * parameters were captured before the Sandbox catalog set the listed LTV), so the page shows one
 * figure for each.
 */
function alignedParameters(parameters: readonly Parameter[], market: LoopMarket): Parameter[] {
  const listed = listedParameters(market, 2)
  return parameters.map((parameter) => {
    const value = listed[parameter.id]
    return value ? { ...parameter, value } : parameter
  })
}

/** The newest changelog entry of each aligned parameter ends at the value the page shows. */
function alignedChangelog(changelog: Changelog, parameters: readonly Parameter[], market: LoopMarket): Changelog {
  const listed = listedParameters(market, 2)
  const byLabel = new Map(
    parameters.filter((parameter) => listed[parameter.id]).map((p) => [p.label.toLowerCase(), p.value] as const),
  )
  const seen = new Set<string>()
  // Entries are newest first.
  return changelog.map((entry) => {
    const key = entry.parameter.toLowerCase()
    const current = byLabel.get(key)
    if (current === undefined || seen.has(key)) return entry
    seen.add(key)
    return { ...entry, current }
  })
}

/** The risk card's metrics with the Loop row's max leverage, collateral factor and threshold. */
function alignedRisk(risk: RiskAssessment, market: LoopMarket): RiskAssessment {
  const listed = listedParameters(market, 0)
  const byMetric: Record<string, string | undefined> = {
    leverage: `${market.maxLeverage.toFixed(2)}x`,
    collateralFactor: listed.collateralFactor,
    lt: listed.liquidationThreshold,
  }
  return {
    ...risk,
    metrics: risk.metrics.map((metric) => {
      const value = byMetric[metric.id]
      return value ? { ...metric, value } : metric
    }),
  }
}

/**
 * The collateral market behind a Sandbox Loop market, as a Borrow pool detail: the collateral /
 * debt pair with the snapshot's market stats, risk assessment, About content, risk parameters and
 * parameter changelog.
 */
async function sandboxLoopPool(market: LoopMarket): Promise<PoolDetail> {
  const slug = market.poolSlug
  const read = (name: string, args: Record<string, unknown> = { slug }) =>
    sandboxServerQuery(name, args).catch(() => null)
  const [content, riskParameters, risk, quickStats] = await Promise.all([
    read("multiply/content:getContent") as Promise<SnapshotContent | null>,
    read("multiply/riskParameters:getRiskParameters") as Promise<{ parameters: Parameter[] } | null>,
    read("multiply/riskAssessment:getRisk") as Promise<RiskAssessment | null>,
    read("markets:getQuickStats", { scope: "multiply", slug }) as Promise<SnapshotQuickStat[] | null>,
  ])
  const [collateral, debt] = [visual(market.token0.symbol), visual(market.token1.symbol)]
  const row: BorrowPoolRow = {
    id: slug,
    name: market.pairLabel,
    venue: "Sandbox Multiply",
    feeTier: "",
    tvlUsd: market.tvlUsd,
    spoke: slug,
    spokeLabel: "Sandbox Multiply",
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
  // The pair price (filled live on the page), then the snapshot's market stats (the same supply APY,
  // TVL and liquidity the Loop row reads from the market list).
  const stats: QuickStat[] = [...base.quickStats.filter((stat) => stat.id === "price"), ...(quickStats ?? [])]
  const withContent = applyDetailContentOverlay(
    { ...base, quickStats: stats, risk: risk ? alignedRisk(risk, market) : EMPTY_RISK_ASSESSMENT },
    content,
    { clearWhenMissing: true },
  )
  const parameters = alignedParameters(riskParameters?.parameters ?? [], market)
  if (parameters.length === 0) return withContent
  return {
    ...withContent,
    about: {
      ...withContent.about,
      governanceParameters: {
        parameters,
        changelog: alignedChangelog(withContent.about.governanceParameters?.changelog ?? [], parameters, market),
      },
    },
  }
}

/**
 * A Sandbox Loop market's detail page: the Sandbox Multiply market read as a Loop market, with its
 * supply, borrowed and utilization history, collateral market (stats, risk, risk parameters,
 * changelog), recent activity from the Sandbox snapshot, and its two collateral bands.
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
  const [supply, utilization, supplyBorrow, pool, activity] = await Promise.all([
    series("supply"),
    series("utilization"),
    sandboxServerQuery("markets:getMultiplySupplyBorrow", { slug: market.poolSlug }).catch(() => null) as Promise<{
      borrowed?: { points?: Points }
    } | null>,
    sandboxLoopPool(market),
    sandboxServerQuery("markets:getRecentTransactions", { scope: "multiply", slug: market.poolSlug }).catch(
      () => [],
    ) as Promise<SnapshotTransaction[] | null>,
  ])
  const heroFeed = buildHeroFeedFromConvexSeries(supply?.points ?? [], "usdCompact") ?? undefined
  const heroBorrowedFeed = buildHeroFeedFromConvexSeries(supplyBorrow?.borrowed?.points ?? [], "usdCompact") ?? undefined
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
    ...(heroBorrowedFeed ? { heroBorrowedFeed } : {}),
    ...(heroUtilizationFeed ? { heroUtilizationFeed } : {}),
    cashflow: {
      swapFeeApr: market.swapFeeApr,
      borrowApr: market.debt.borrowApy,
      donationsUsd30d: 0,
      swapFeesUsd30d: null,
      donationsUnverified30d: 0,
    },
    transactions: loopTransactions(activity ?? [], market),
    swapFeeApr30d: market.swapFeeApr,
    feeConfig: null,
    row: loopMarketToRow(market),
    pool,
    asset: null,
    bands: sandboxCollateralBands(market),
  }
}

/** Custom range width per risk tier, as the band markets are listed: a share of the listing price. */
const CUSTOM_RANGE: Record<LoopCategory, { lower: number; upper: number }> = {
  stable: { lower: 0.99, upper: 1.01 },
  smart: { lower: 0.95, upper: 1.05 },
  "blue-chip": { lower: 0.345, upper: 2.898 },
}

const TICK_BASE = Math.log(1.0001)

/**
 * The Sandbox pool's two band markets, as a chain lists them: Full range and a Custom range around
 * the listing price. The market's figures split between them; the Custom range carries the larger
 * share of positions, as concentrated liquidity does.
 */
function sandboxCollateralBands(market: LoopMarket): CollateralBand[] {
  const p0 = market.token0.priceUsd ?? 0
  const p1 = market.token1.priceUsd ?? 0
  const price = p0 > 0 && p1 > 0 ? p0 / p1 : null
  const range = CUSTOM_RANGE[market.category ?? "blue-chip"]
  const full = market.bands[0]
  const tvl = market.tvlUsd ?? 0
  const borrowed = Math.max(0, tvl - (market.availableLiquidityUsd ?? tvl))
  const band = (
    kind: "full" | "custom",
    share: number,
    ltvStep: number,
    positions: number,
  ): CollateralBand => {
    const ltv = Math.max(0, market.collateralFactor - ltvStep)
    const bandTvl = tvl * share
    const used = Math.min(bandTvl * ltv, borrowed * share)
    const lower = kind === "custom" && price != null ? price * range.lower : null
    const upper = kind === "custom" && price != null ? price * range.upper : null
    return {
      slug: `${market.poolSlug}${kind === "custom" ? "-custom" : ""}`,
      marketId: `${market.marketId}${kind === "custom" ? "-c" : ""}`,
      kind,
      tickLower: lower != null ? Math.floor(Math.log(lower) / TICK_BASE) : (full?.tickLower ?? 0),
      tickUpper: upper != null ? Math.ceil(Math.log(upper) / TICK_BASE) : (full?.tickUpper ?? 0),
      priceLower: lower,
      priceUpper: upper,
      tvlUsd: bandTvl,
      ltv,
      liquidationThreshold: Math.max(ltv, (market.liquidationThreshold ?? market.collateralFactor) - ltvStep),
      liquidationBonus: 0.05,
      capacityUsedUsd: used,
      capacityRemainingUsd: Math.max(0, bandTvl * ltv - used),
      priceInside: true,
      positions,
      status: "active",
      venueHref: null,
    }
  }
  const seed = [...market.poolSlug].reduce((sum, ch) => sum + ch.charCodeAt(0), 0)
  return [band("full", 0.38, 0, 6 + (seed % 9)), band("custom", 0.62, 0.03, 14 + (seed % 17))]
}
