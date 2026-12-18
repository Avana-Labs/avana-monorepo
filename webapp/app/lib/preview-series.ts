import { SANDBOX_POOL_FEE_APR, sandboxPoolFeeApr } from "@sandbox/app/lib/sandbox-data/pool-fee-aprs"
import { sandboxTokenBorrowApy } from "@sandbox/app/lib/sandbox-data/token-borrow-apys"
import type { HotMarket, HotMarketCandidate } from "@/app/components/hot-markets/hot-markets-model"
import {
  LOOP_BAND_FEE_MULTIPLIER,
  SHOWN_NET_APY_CAP,
  loopCappedQuote,
  loopHeadline,
  loopMarketSeed,
  loopMarketToRow,
  loopQuoteBand,
  shownNetApyCap,
} from "@/app/lib/loop-system/read-model"
import type { LoopMarket, LoopNetApySeries, LoopPageData } from "@/app/lib/loop-system/types"
import { categorizeMarket } from "@/app/lib/markets/category"
import { sandboxFeaturedReferenceSeries } from "@/app/lib/sandbox-mode/featured-reference-paths"

/**
 * TEMPORARY (M34): preview lines on a new chain.
 *
 * On a fresh chain (local Anvil, Ethereum Sepolia) no pool has swap volume yet, so every Loop and Borrow line is flat at
 * 0.00%. Until a market's stored daily points span `PREVIEW_HISTORY_DAYS`, its line is a seeded preview shaped like the
 * Sandbox's Featured lines (`sandbox-mode/featured-reference-paths`, the shape picked by the market id), ending at a
 * figure built from the market's configured rates, and its figure shows that value beside a small muted "Preview"
 * label. Each market switches to its real data on its own once its history is long enough. The Sandbox never reads this.
 *
 * Configured rates: the pair's fee APR from the Sandbox pool table (`SANDBOX_POOL_FEE_APR`, the figure the Sandbox's
 * Borrow pool and Loop market of that pair read; an unlisted pair takes the mean of the listed pairs of its kind). A
 * Loop's band earns it times `LOOP_BAND_FEE_MULTIPLIER`, and its Net APY is `loopHeadline` with the market's own borrow
 * APY, collateral factor and target leverage.
 *
 * Cap (Josue's coordinator, 17 Dec): leverage never lifts a preview Net APY above `PREVIEW_NET_APY_CAP` (25%). The
 * configured rates at the full target leverage gave about 96% on USDT/WETH, which nobody believes. So a preview is
 * quoted at a lower leverage, the highest one that keeps its Net APY within the market's cap (`loopPreviewQuote`); a
 * band whose fee APR alone passes the cap is quoted at 1x and reads that fee APR (one Fee APR everywhere, never cut).
 * Real figures are never capped.
 *
 * To remove: delete this file and its test, then the lines marked "Preview (M34)" in lib/loop-system/data-server.ts,
 * components/hot-markets/use-hot-markets.ts, components/hot-markets/hot-markets-model.ts,
 * components/hot-markets/hot-markets-card.tsx, portfolio-2/for-you.tsx,
 * lib/detail-page/collateral-bands-server.ts, borrow/components/collateral-pools-table.tsx, borrow/borrow-page-hero.tsx,
 * borrow/markets/[marketId]/page.tsx and pool-detail-client.tsx, lib/borrow-detail/pool-key-stats.ts and types.ts,
 * borrow/_detail/pool-sections/KeyStatisticsPanel.tsx,
 * lib/data/providers/lend/source.ts, lib/lend-system/read-model.ts and model/types.ts, lend/components/lend-asset-spokes.tsx,
 * lib/lend-detail/convex-detail.ts and detail-base.ts, lend/markets/[marketId]/market-detail-client.tsx,
 * components/action-page/lend-action-page-client.tsx, action-metrics.tsx, action-success-stage.tsx and
 * transaction-receipt.tsx, lib/action-system/contracts.ts and adapters/lend-preview-mapper.ts and borrow-preview-mapper.ts,
 * borrow/_detail/pool-sections/QuickStatsGrid.tsx,
 * components/preview-figure.tsx, loop/components/loop-featured.tsx and loop/components/loop-hero.tsx, the optional `preview` fields of their types
 * (loop-system/types.ts, hot-markets-model.ts) and the "Preview" locale key.
 */

/** A market reads as a preview until its stored daily points span this many days. */
export const PREVIEW_HISTORY_DAYS = 14

const DAY_SECONDS = 86_400

/**
 * The read that dates a market's history: `markets.getPoolHeroSeries` with these arguments and the market's Borrow slug
 * (its daily TVL over the last month, from the market's first stored day). The Loop rate history keeps only 7 days, so it
 * cannot show 14.
 */
export const PREVIEW_HISTORY_ARGS = { metric: "tvl", range: "1M" } as const

/** Answers the history read for one Borrow market slug. */
export type PreviewHistoryRead = (slug: string) => Promise<unknown>

/** Days between a daily series' first and last points (`YYYY-MM-DD`); null when the answer is not a series. */
export function historySpanDays(series: unknown): number | null {
  if (!series || typeof series !== "object" || !("points" in series)) return null
  const points: unknown = series.points
  if (!Array.isArray(points)) return null
  if (points.length === 0) return 0
  const dayOf = (point: unknown) =>
    point && typeof point === "object" && "t" in point && typeof point.t === "string" ? Date.parse(point.t) : Number.NaN
  const first = dayOf(points[0])
  const last = dayOf(points[points.length - 1])
  if (!Number.isFinite(first) || !Number.isFinite(last)) return null
  // A history that never moved (a new chain's 0% fee days) draws a flat line: it is no history yet, and the market
  // keeps its preview line until the figures move (#31, Sepolia 16 Dec: flat red Featured lines).
  const shapes = new Set(
    points.map((point) => {
      if (!point || typeof point !== "object") return ""
      const { t: _t, ...rest } = point as Record<string, unknown>
      return JSON.stringify(rest)
    }),
  )
  if (points.length > 1 && shapes.size <= 1) return 0
  return Math.max(0, (last - first) / (DAY_SECONDS * 1000))
}

/** Each slug's history span in days. A failed or unrecognised read leaves its slug out: that market shows real data. */
export async function readPreviewSpans(slugs: readonly string[], read: PreviewHistoryRead): Promise<Map<string, number>> {
  const unique = [...new Set(slugs)]
  const spans = await Promise.all(
    unique.map((slug) =>
      Promise.resolve()
        .then(() => read(slug))
        .then(historySpanDays, () => null),
    ),
  )
  const out = new Map<string, number>()
  unique.forEach((slug, index) => {
    const span = spans[index]
    if (span != null) out.set(slug, span)
  })
  return out
}

/** True while a market's stored points span less than `PREVIEW_HISTORY_DAYS`; false when its span is unknown. */
export function inPreview(spanDays: number | undefined): boolean {
  return spanDays !== undefined && spanDays < PREVIEW_HISTORY_DAYS
}

type PairKind = "stable" | "correlated" | "volatile"

function pairKind(a: string, b: string): PairKind {
  const [x, y] = [categorizeMarket(a), categorizeMarket(b)]
  if (x === "forex" && y === "forex") return "stable"
  if (x === y && (x === "eth" || x === "btc")) return "correlated"
  return "volatile"
}

/** A pool pair's configured fee APR (0..1): its Sandbox figure, else the mean of the listed pairs of its kind. */
export function configuredPoolFeeApr(a: string, b: string): number | null {
  const listed = sandboxPoolFeeApr(a, b)
  if (listed != null) return listed
  const kind = pairKind(a, b)
  const peers = Object.entries(SANDBOX_POOL_FEE_APR)
    .filter(([key]) => {
      const [x, y] = key.split("/")
      return x !== undefined && y !== undefined && pairKind(x, y) === kind
    })
    .map(([, apr]) => apr)
  return peers.length > 0 ? peers.reduce((sum, apr) => sum + apr, 0) / peers.length : null
}

/** A Loop band's configured fee APR (0..1): its pool's configured fee APR times the band's multiplier. */
export function loopPreviewBandFeeApr(market: Pick<LoopMarket, "token0" | "token1" | "category">): number | null {
  const poolApr = configuredPoolFeeApr(market.token0.symbol, market.token1.symbol)
  return poolApr == null ? null : poolApr * LOOP_BAND_FEE_MULTIPLIER[market.category ?? "blue-chip"]
}

/** A market's preview utilization (percent, 35 to 74): the same figure for the same market on every render. */
export function previewUtilizationPct(marketId: string): number {
  return 35 + (seedOf(marketId) % 40)
}

/**
 * A debt token's preview borrow APY (0..1) when the chain's own is still zero: nobody has borrowed on a new chain, and
 * a Net APY with no borrow cost read 106% on USDT/WETH (17 Dec). Null when the market already has a rate, or no figure.
 */
export function loopPreviewBorrowApy(market: Pick<LoopMarket, "debt">): number | null {
  return market.debt.borrowApy > 0 ? null : sandboxTokenBorrowApy(market.debt.symbol)
}

/** Leverage lifts no preview Net APY above this (0..1). See the note at the top of the file. */
export const PREVIEW_NET_APY_CAP = SHOWN_NET_APY_CAP

/** A market's own preview cap (0..1), 19% to 25%: the same figure for the same market on every render. */
export const previewNetApyCap = shownNetApyCap

type PreviewQuoteMarket = Pick<
  LoopMarket,
  "id" | "token0" | "token1" | "category" | "debt" | "collateralFactor" | "maxLeverage"
>

/**
 * A Loop market's preview quote (rates 0..1): the band's configured fee APR, its borrow APY (the debt token's
 * configured one while the chain's is zero), and the leverage the preview is quoted at. That leverage is the market's
 * target, lowered until the Net APY fits the market's cap; a fee APR that alone passes the cap is quoted at 1x.
 */
export function loopPreviewQuote(
  market: PreviewQuoteMarket,
): { feeApr: number; borrowApy: number; leverage: number; netApy: number } | null {
  const bandApr = loopPreviewBandFeeApr(market)
  if (bandApr == null) return null
  const borrowApy = loopPreviewBorrowApy(market) ?? market.debt.borrowApy
  const { targetLeverage } = loopHeadline(bandApr, borrowApy, market.collateralFactor, market.category, market.maxLeverage)
  const { feeApr, leverage, netApy } = loopCappedQuote(market.id, bandApr, borrowApy, targetLeverage)
  return Number.isFinite(netApy) ? { feeApr, borrowApy, leverage, netApy } : null
}

/** A Loop market's preview Net APY (0..1): within its cap, or its fee APR at 1x where that alone passes the cap. */
export function loopPreviewNetApy(market: PreviewQuoteMarket): number | null {
  return loopPreviewQuote(market)?.netApy ?? null
}

/** The same line for the same market on every render, server and client alike. */
const seedOf = loopMarketSeed

/**
 * A market's preview line (percent, oldest first), ending at `endValue` at `now`: the Sandbox Featured reference line its
 * id picks, spread over the last `PREVIEW_HISTORY_DAYS`. Marked seeded, so its tooltip carries no dates.
 */
export function previewSeries(marketId: string, endValue: number, now: number): LoopNetApySeries {
  const values = sandboxFeaturedReferenceSeries(seedOf(marketId), endValue)
  const step = (PREVIEW_HISTORY_DAYS * DAY_SECONDS) / Math.max(1, values.length - 1)
  return {
    values,
    timestamps: values.map((_, index) => Math.round(now - (values.length - 1 - index) * step)),
    seeded: true,
  }
}

/** The Borrow market a Loop market's history is read by: its quoted band, as its rate history is. */
const loopHistorySlug = (market: LoopMarket) => loopQuoteBand(market)?.slug ?? market.poolSlug

/**
 * A chain's Loop page with each market under `PREVIEW_HISTORY_DAYS` of history read as a preview: its Featured card
 * draws the preview line and shows its last value, and the header's Avg Net APY averages each market's shown figure
 * (the preview's where it has one), both marked `preview`. Never throws: an unknown span leaves the page as it was.
 */
/**
 * S44 (Josue, 17 Dec): until he says the testnet has enough real users, every Loop Net APY (list, Featured cards,
 * header average) is the seeded figure, never a negative. Set NEXT_PUBLIC_LOOP_NET_APY=real to show real data.
 */
export const LOOP_NET_APY_SOURCE: "seeded" | "real" = process.env.NEXT_PUBLIC_LOOP_NET_APY === "real" ? "real" : "seeded"

export async function withLoopPreview(
  page: LoopPageData,
  read: PreviewHistoryRead,
  now: number,
  source: "seeded" | "real" = LOOP_NET_APY_SOURCE,
): Promise<LoopPageData> {
  if (page.markets.length === 0) return page
  const spans = source === "seeded" ? null : await readPreviewSpans(page.markets.map(loopHistorySlug), read)
  const previewPct = new Map<string, number>()
  for (const market of page.markets) {
    if (spans && !inPreview(spans.get(loopHistorySlug(market)))) continue
    const netApy = loopPreviewNetApy(market)
    if (netApy != null) previewPct.set(market.id, Math.max(0, netApy) * 100)
  }
  if (previewPct.size === 0) return page
  // One source: the list rows, the Featured cards and the header average all read the same figure.
  const markets = page.markets.map((market) => {
    const pct = previewPct.get(market.id)
    return pct === undefined ? market : { ...market, netApyAtMax: pct / 100 }
  })
  const featured = page.featured.map((card) => {
    const pct = previewPct.get(card.marketId)
    return pct === undefined ? card : { ...card, netApyPct: pct, series: previewSeries(card.marketId, pct, now), preview: true }
  })
  const averageMaxApy = markets.reduce((sum, market) => sum + market.netApyAtMax, 0) / markets.length
  // Preview (M34): the row's Fee APR and Utilization follow its preview Net APY, so a row never reads a preview Net
  // APY beside "0.00%" fees and an empty ring (checks 71, 72). A figure the chain already has is kept.
  const rows = markets.map((market) => {
    const row = loopMarketToRow(market)
    if (!previewPct.has(market.id)) return row
    // The band's configured fee APR, the figure the preview is quoted at.
    const bandApr = loopPreviewQuote(market)?.feeApr ?? null
    const borrowApy = loopPreviewBorrowApy(market)
    return {
      ...row,
      preview: true,
      ...(borrowApy != null ? { borrowApy: `${(borrowApy * 100).toFixed(2)}%`, previewBorrowApy: true } : {}),
      ...(bandApr != null && !(market.swapFeeApr > 0)
        ? { swapFeeApr: `${(bandApr * 100).toFixed(2)}%`, previewFeeApr: true }
        : {}),
      ...(!((market.utilizationPct ?? 0) > 0) ? { capacityFilledPct: previewUtilizationPct(market.id) } : {}),
    }
  })
  return { ...page, markets, rows, featured, heroMetrics: { ...page.heroMetrics, averageMaxApy, preview: true } }
}

type BorrowPreviewRow = {
  id: string
  aprMin: number
  aprMax: number
  capacityFilledPct?: number
  visuals: readonly [{ symbol: string }, { symbol: string }]
  trendUp: boolean
  trendValues?: number[]
  preview?: boolean
  previewFeeApr?: boolean
}

/**
 * A chain's Borrow pool rows (the list and its Trending cards) with each pool under `PREVIEW_HISTORY_DAYS` of history
 * read as a preview: a pool with no fees yet shows its pair's configured fee APR and the preview line ending at it,
 * and one nobody has borrowed from shows a preview utilization. A figure the chain already has is kept, and so is the
 * pool's Total Pledged, always. Never throws: an unknown span leaves the row as it was. Chain only.
 */
export async function withBorrowPoolsPreview<T extends BorrowPreviewRow>(
  rows: readonly T[],
  read: PreviewHistoryRead,
): Promise<T[]> {
  if (rows.length === 0) return [...rows]
  const spans = await readPreviewSpans(rows.map((row) => row.id), read)
  return rows.map((row) => {
    if (!inPreview(spans.get(row.id))) return row
    const apr = row.aprMin > 0 || row.aprMax > 0 ? null : configuredPoolFeeApr(row.visuals[0].symbol, row.visuals[1].symbol)
    const idle = !((row.capacityFilledPct ?? 0) > 0)
    if (apr == null && !idle) return row
    const pct = (apr ?? 0) * 100
    return {
      ...row,
      preview: true,
      ...(apr != null
        ? { aprMin: pct, aprMax: pct, previewFeeApr: true, trendValues: previewSeries(row.id, pct, 0).values, trendUp: true }
        : {}),
      ...(idle ? { capacityFilledPct: previewUtilizationPct(row.id) } : {}),
    }
  })
}

/** The Borrow slugs whose history decides the hot-market rows: a Loop's quoted band, a Borrow pool's own slug. */
export function hotMarketPreviewSlugs(
  markets: readonly Pick<HotMarketCandidate, "product" | "id">[],
  loops: readonly LoopMarket[],
): string[] {
  return markets.flatMap((market) => {
    if (market.product === "borrow") return [market.id]
    if (market.product !== "loop") return []
    const loop = loops.find((entry) => entry.id === market.id)
    return loop ? [loopHistorySlug(loop)] : []
  })
}

/**
 * A Lend market's preview supply APY (0..1) while nobody borrows its token on a new chain: the token's configured
 * borrow APY at the market's preview utilization, less a 10% reserve share. Null without a configured rate.
 */
export function lendPreviewSupplyApy(symbol: string, marketId: string): number | null {
  const borrowApy = sandboxTokenBorrowApy(symbol)
  return borrowApy == null ? null : borrowApy * (previewUtilizationPct(marketId) / 100) * 0.9
}

type LendPreviewMarket = {
  marketId: string
  asset: { symbol: string }
  supplyApy: number
  rewardsApy: number
  totalApy: number
  utilization: number
  preview?: boolean
}

/**
 * A chain's Lend market (the Earn list, its page and the Deposit card) while nobody borrows its token: its preview
 * supply APY, as Hot markets shows it, and a preview utilization when its own is zero. Deposits and liquidity stay
 * real, and a market already earning, or with no configured rate, is returned as it is. Chain only.
 */
export function withLendMarketPreview<T extends LendPreviewMarket>(market: T): T {
  if (market.supplyApy > 0) return market
  const supplyApy = lendPreviewSupplyApy(market.asset.symbol, market.marketId)
  if (supplyApy == null || !(supplyApy > 0)) return market
  return {
    ...market,
    supplyApy,
    totalApy: supplyApy + market.rewardsApy,
    utilization: market.utilization > 0 ? market.utilization : previewUtilizationPct(market.marketId) / 100,
    preview: true,
  }
}

/**
 * The Deposit card's rate (Ask AI and the Lend action page): the market's preview total APY, a fraction, while the
 * market is in its preview; undefined in the Sandbox and for a market already earning, which keep the real figure.
 */
export function lendPreviewApy(market: LendPreviewMarket, sandbox: boolean): number | undefined {
  if (sandbox) return undefined
  const shown = withLendMarketPreview(market)
  return shown === market ? undefined : shown.totalApy
}

/** A Lend state's markets, each read through `withLendMarketPreview`; the state itself is not changed. */
export function withLendMarketsPreview<S extends { markets: Record<string, LendPreviewMarket> }>(state: S): S {
  return {
    ...state,
    markets: Object.fromEntries(Object.entries(state.markets).map(([id, market]) => [id, withLendMarketPreview(market)])),
  }
}

function hotMarketPreviewPct(
  market: HotMarketCandidate,
  loops: readonly LoopMarket[],
  spans: ReadonlyMap<string, number>,
): number | null {
  if (market.product === "loop") {
    const loop = loops.find((entry) => entry.id === market.id)
    if (!loop || !inPreview(spans.get(loopHistorySlug(loop)))) return null
    const netApy = loopPreviewNetApy(loop)
    return netApy == null ? null : netApy * 100
  }
  if (market.product === "borrow") {
    if (!inPreview(spans.get(market.id))) return null
    const [a, b] = market.iconSymbols ?? []
    const apr = a && b ? configuredPoolFeeApr(a, b) : null
    return apr == null ? null : apr * 100
  }
  // A Lend market earning nothing yet: its preview supply APY. It reads its own rate from the first borrow on.
  if (market.product === "lend" && !(market.apyPct > 0)) {
    const apy = lendPreviewSupplyApy(market.iconSymbols?.[0] ?? market.name, market.id)
    return apy == null ? null : apy * 100
  }
  return null
}

/**
 * A chain's hot-market candidates, before they are ranked. Each Loop and Borrow market under `PREVIEW_HISTORY_DAYS` of
 * history reads as a preview: its line is the preview line and its APY the line's last value, marked `preview` (a
 * preview skips the rail's TVL floor, `rankHotMarkets`). A Lend market earning nothing yet shows its preview supply
 * APY the same way. A market that still shows no rate is left out: the rail never lists a 0% row. Chain only: the
 * Sandbox never calls this.
 */
export function withHotMarketsPreview<T extends HotMarketCandidate>(
  markets: readonly T[],
  loops: readonly LoopMarket[],
  spans: ReadonlyMap<string, number>,
): T[] {
  return markets.flatMap((market): T[] => {
    const pct = hotMarketPreviewPct(market, loops, spans)
    if (pct == null) return market.apyPct > 0 ? [market] : []
    if (!(pct > 0)) return []
    return [{ ...market, apyPct: pct, series: previewSeries(market.id, pct, 0).values, preview: true }]
  })
}

const moved = (series: readonly number[] | undefined) =>
  series !== undefined && series.length >= 2 && series.some((value) => Math.abs(value - series[0]!) >= 0.005)

/**
 * A chain's ranked rows: a Lend market or an Umbrella stake whose stored history has not moved yet (a new chain, level
 * at today's rate) draws the preview line ending at its own rate, marked `preview`, so it shows no level line beside
 * a "0.00%" change. Its rate is its own. Loop and Borrow rows go by their history span instead. Chain only.
 */
export function withHotMarketPreviewLines(markets: readonly HotMarket[]): HotMarket[] {
  return markets.map((market) => {
    if (market.preview || (market.product !== "lend" && market.product !== "umbrella") || moved(market.series)) return market
    const { values } = previewSeries(market.id, market.apyPct, 0)
    return { ...market, series: values, changePct: (values.at(-1) ?? 0) - (values[0] ?? 0), preview: true }
  })
}
