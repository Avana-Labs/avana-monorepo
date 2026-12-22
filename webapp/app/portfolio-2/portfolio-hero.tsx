"use client"

import { useMemo, useState } from "react"
import { useConvexAuth } from "convex/react"
import { formatChartValue } from "@/app/components/charts/format"
import { MarketHeroChart } from "@/app/components/charts/market-hero-chart"
import type { ChartValueFormat } from "@/app/components/charts/types"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { useAvanaIdentity } from "@/app/lib/avana-session/avana-sessions-provider"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { useTransactAccess } from "@/app/lib/transact-access"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { FitText } from "@/app/lib/ui/fit-text"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { api } from "@/convex/_generated/api"
import { useTabRead } from "@/app/lib/convex/tab-state"
import { Skeleton, SkeletonText } from "@/components/ui/skeleton"
import { formatChartPointLabel } from "@/app/components/charts/format"
import type { ChartRangeOption } from "@/app/components/charts/types"
import { chartStart, fundedPoints, rangeLine, valueAt, type ComboLineId } from "./chart/combo-chart-model"
import { COMBO_LINE_COLORS, PortfolioComboChart } from "./chart/portfolio-combo-chart"
import { cn } from "@/lib/utils"
import { useHydrated } from "@/app/lib/siwe/use-siwe-auth"
import { heroGreeting, shortGreeting } from "./chart/hero-greeting"
import { portfolioChartFeed } from "./chart/portfolio-feed"
import type { PortfolioSeries } from "./chart/portfolio-history"

/** Live figures for the headline and readout; the chart's history comes in `history`. */
export type PortfolioFigures = {
  netValueUsd: number
  netApyPct: number | null
  suppliedUsd: number
  suppliedApyPct: number | null
  borrowedUsd: number
  /** "GHO · 5.31% APR". */
  borrowedCaption: string | null
  lowestHealthFactor: number | null
  /** Where the lowest health factor is ("Aerodrome Slipstream", "Stable Loop · USDC/USDT"). */
  lowestHealthWhere: string | null
  availableToBorrowUsd: number
  spokeCount: number
  /** The LPs pledged on Borrow, the Umbrella stake, and what the wallet's unpledged LPs could borrow (S7-89). */
  pledgedUsd?: number
  stakedUsd?: number
  lpBorrowUsd?: number
}

/** The wallet's chosen name, and whether it is still being read (the greeting waits for it, never adds it later). */
type DisplayName = { name: string | null; loading: boolean }
const NO_NAME: DisplayName = { name: null, loading: false }

function useDisplayName(): DisplayName {
  if (!hasConvexClient) return NO_NAME
  return useDisplayNameWithConvex()
}

function useDisplayNameWithConvex(): DisplayName {
  const { isAuthenticated, isLoading } = useConvexAuth()
  const { walletId } = useAvanaIdentity()
  const asked = isAuthenticated && Boolean(walletId)
  const profile = useTabRead(api.wallet.profiles.getMine, asked ? {} : "skip") as
    | { preferences?: { name?: string } }
    | null
    | undefined
  return { name: profile?.preferences?.name ?? null, loading: isLoading || (asked && profile === undefined) }
}

/**
 * The line tabs: Net value, Supplied and Borrowed, and Health while the dashed health factor line draws (21 Dec, Josue:
 * four lines, three tabs). Each tab carries its line's mark, so the legend reads without hovering.
 */
const METRICS: readonly ComboLineId[] = ["netValue", "supplied", "borrowed", "healthFactor"]

/** A tab's legend mark: its line's coloured dot, or for the dashed health factor line a short dash. */
function LineMark({ id }: { id: ComboLineId }) {
  if (id === "healthFactor") {
    return (
      <span
        aria-hidden
        data-line-mark={id}
        className="w-3.5 shrink-0 border-t-2 border-dashed"
        style={{ borderColor: COMBO_LINE_COLORS[id] }}
      />
    )
  }
  return (
    <span aria-hidden data-line-mark={id} className="size-2 shrink-0 rounded-full" style={{ background: COMBO_LINE_COLORS[id] }} />
  )
}

/** The combined chart's lines; the health factor draws only where there is one (with debt). */
const ALL_LINES: readonly ComboLineId[] = ["netValue", "healthFactor", "supplied", "borrowed"]

/** Every detail hero's chart height (PoolHero, AssetHero, LendHero and Loop's MarketHero: `height={310}`). */
export const DETAIL_HERO_CHART_HEIGHT = 310

/**
 * The Portfolio chart's height: shorter than the detail heroes' 310px. It has no value axis or dates, so at their height
 * its line and fill took the whole box under the balance and read far larger than theirs. It keeps the same 58px under
 * its top edge for the balance (HeroAreaChart), so the line stays clear of it.
 */
/**
 * UX13 (Josue, 5 Dec), after Aave Pro's home: the chart sits on the right of the main column, never past the rail, and
 * a little taller than V33's 160px; the balance and a summary of the position fill the column on its left. Its empty top
 * is cropped (no balance over it): the line keeps its height and the chart starts level with Hot markets. From md the
 * line tabs and ranges add their 42px row over its foot.
 */
export const PORTFOLIO_HERO_CHART_HEIGHT = 184

/** Where every detail hero draws its figure: over the chart's top-left corner, 2px up (PoolHero's balanceClassName). */
export const DETAIL_HERO_BALANCE_CLASS = "absolute left-0 top-0 z-10 -translate-y-0.5"

export function PortfolioHero({
  figures,
  history,
  historyPending = false,
  figuresPending = false,
}: {
  figures: PortfolioFigures
  /** The drawn lines, and pledged and staked point by point for the summary on hover (not drawn). */
  history: PortfolioSeries
  /** Some part of the figures is still being read and this device has no copy: gray pills, never a partial sum. */
  figuresPending?: boolean
  /** The history is still loading; the chart draws today's figures meanwhile and fills in once it arrives. */
  historyPending?: boolean
}) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const guest = useTransactAccess() === "guest"
  const displayName = useDisplayName()
  // One ready signal for the whole hero (21 Dec, Josue: no $0.00, no fake wave, then a swap): until the wallet's figures
  // and its chart's history are both in, the greeting, balance, summary and chart are skeletons of their own size.
  const pending = figuresPending || historyPending
  const [greetingNow] = useState(() => new Date())
  // A guest has no wallet, so the greeting never carries a name.
  // The greeting follows the visitor's clock, which the server does not know (check 118: the server's "Good afternoon"
  // against the browser's "Good evening" threw React #418 on every load). It is drawn once the page has hydrated.
  const hydrated = useHydrated()
  const greeting = useMemo(
    () => (hydrated ? heroGreeting(guest ? null : displayName.name, greetingNow, t) : "\u00a0"),
    [displayName.name, greetingNow, guest, hydrated, t],
  )
  const greetingPending = pending || (!guest && displayName.loading)
  // Every line shows until a tab picks one; tapping that tab again shows them all.
  const [pickedLine, setPicked] = useState<ComboLineId | null>(null)
  const [nowMs] = useState(() => Date.now())
  // The summary under the balance follows the hovered point; null (live figures) on leave.
  const [hoverSummary, setHoverSummary] = useState<SummaryFigures | null>(null)

  const labels: Record<ComboLineId, string> = {
    netValue: t("Net value"),
    supplied: t("Supplied"),
    borrowed: t("Borrowed"),
    healthFactor: t("Health"),
  }
  // Health only while there is a health factor to draw (with debt, now or in the history).
  const hasHealth = figures.lowestHealthFactor != null || history.healthFactor.length > 0
  const metrics = hasHealth ? METRICS : METRICS.filter((id) => id !== "healthFactor")
  const picked = pickedLine && metrics.includes(pickedLine) ? pickedLine : null
  const marks = Object.fromEntries(metrics.map((id) => [labels[id], <LineMark key={id} id={id} />]))

  // The detail pages' hero chart, one line at a time (its metric tabs): every range ends on today's figure, and a line
  // with nothing recorded yet runs flat at it, so the chart always draws.
  const today = useMemo<Record<ComboLineId, number | null>>(
    () => ({
      netValue: figures.netValueUsd,
      supplied: figures.suppliedUsd,
      borrowed: figures.borrowedUsd,
      healthFactor: figures.lowestHealthFactor,
    }),
    [figures],
  )
  // The balance always follows the net value; the plot draws every line.
  const feed = useMemo(() => {
    const valueFormat: ChartValueFormat = "usd"
    // UX26 (Josue, 5 Dec): no Net APY tag beside the change.
    return portfolioChartFeed({ history: history.netValue, today: today.netValue, valueFormat, nowMs })
  }, [history, nowMs, today])
  const seriesFor = (range: ChartRangeOption): { series: PortfolioSeries; domain: { min: number; max: number } } => {
    const net = fundedPoints(history.netValue, today.netValue)
    const start = chartStart(range, nowMs, net, [history.supplied, history.borrowed, history.healthFactor])
    const label = (time: number) => formatChartPointLabel(new Date(time).toISOString(), range)
    const series = {} as PortfolioSeries
    for (const id of ALL_LINES) {
      series[id] = rangeLine(id === "netValue" ? net : history[id], today[id], start, nowMs, label)
    }
    // Not drawn (the chart reads only its own lines): the summary's Pledged and Staked at the hovered time, ending on
    // today's sums. With nothing recorded yet (points kept before they were), each runs flat at today's.
    series.pledged = rangeLine(history.pledged ?? [], figures.pledgedUsd ?? null, start, nowMs, label)
    series.staked = rangeLine(history.staked ?? [], figures.stakedUsd ?? null, start, nowMs, label)
    return { series, domain: { min: start, max: nowMs } }
  }
  const shown: readonly ComboLineId[] = picked ? [picked] : ALL_LINES

  return (
    <section>
      <div
        aria-busy={pending || undefined}
        data-testid="portfolio2-hero-chart"
      >
        <MarketHeroChart
          feed={feed}
          defaultRange="1D"
          showEmptyRanges
          // C43: a loading frame until the history is in, never a flat line at today's figure; calm skeleton bars, not
          // the detail pages' wave (21 Dec).
          loading={pending}
          loadingLook="skeleton"
          valuePending={pending}
          hideValue={!showDollarAmounts}
          gradientId="portfolio2HeroFill"
          // The balance one notch over the tab figures' 20px (24px, C30), not a page-sized figure.
          balanceVariant="stat"
          // UX13: the balance and the position summary on the left, the chart with its ranges and tabs on the right.
          height={PORTFOLIO_HERO_CHART_HEIGHT}
          aside={<PortfolioHeroSummary figures={figures} hovered={hoverSummary} hidden={!showDollarAmounts} pending={pending} />}
          // UX22 (Josue, 5 Dec): the greeting is titled as For you is. At the top of the left column, level with Hot
          // markets; the summary ends level with the metric tabs.
          // The line tabs and ranges sit on the chart's foot, its fill fading out under them.
          controlsOverChart
          asideTitle={
            <h1 className={`mb-1.5 ${SECTION_TITLE_CLASS}`} data-testid="portfolio2-greeting">
              {/* The greeting's own words laid out under the bar, so it takes their exact size. */}
              {greetingPending ? (
                <SkeletonText>{t("Good afternoon")}</SkeletonText>
              ) : (
                <FitText text={greeting} short={(guest ? null : shortGreeting(displayName.name, t)) ?? greeting} />
              )}
            </h1>
          }
          // P24: no value axis, no dates and no value pill on this chart; the ranges, tabs and hover readout stay.
          showAxes={false}
          metricTabs={metrics.map((id) => labels[id])}
          metricTabMarks={marks}
          // No tab is active while every line shows.
          activeMetricTab={picked ? labels[picked] : ""}
          onMetricTabChange={(label) => {
            const id = metrics.find((line) => labels[line] === label) ?? null
            setPicked(picked === id ? null : id)
          }}
          renderPlot={({ range, height, footerInset, onScrub }) => {
            const { series, domain } = seriesFor(range)
            return (
              <PortfolioComboChart
                series={series}
                shown={shown}
                domain={domain}
                hidden={!showDollarAmounts}
                formatUsd={(value) => formatChartValue("usd", value)}
                onHover={onScrub}
                onHoverTime={(time) => setHoverSummary(time == null ? null : summaryAtTime(series, time, figures))}
                height={height}
                footerInset={footerInset}
              />
            )
          }}
        />
      </div>

    </section>
  )
}

type SummaryFigures = Pick<PortfolioFigures, "suppliedUsd" | "borrowedUsd" | "availableToBorrowUsd" | "pledgedUsd" | "stakedUsd">

/**
 * The summary at a hovered time: Supplied, Borrowed, Pledged and Staked read their lines' points (the same step value
 * the chart's dots show). Pledged and Staked are kept point by point but not drawn; at a time before their first kept
 * point (a chain wallet's older points have none) they hold that first point's value, and with no point at all today's
 * sum. The history keeps no borrow capacity, so Available to borrow is derived: today's capacity share of the supply
 * ((borrowed + available) / supplied) applied to the hovered supply, less the hovered debt, never below 0.
 */
export function summaryAtTime(series: PortfolioSeries, time: number | null, live: SummaryFigures): SummaryFigures {
  if (time == null) return live
  const suppliedUsd = valueAt(series.supplied, time) ?? live.suppliedUsd
  const borrowedUsd = valueAt(series.borrowed, time) ?? live.borrowedUsd
  const pledgedUsd = valueAt(series.pledged ?? [], time) ?? live.pledgedUsd ?? 0
  const stakedUsd = valueAt(series.staked ?? [], time) ?? live.stakedUsd ?? 0
  const share = live.suppliedUsd > 0 ? (live.borrowedUsd + live.availableToBorrowUsd) / live.suppliedUsd : 0
  return {
    suppliedUsd,
    borrowedUsd,
    availableToBorrowUsd: Math.max(0, suppliedUsd * share - borrowedUsd),
    pledgedUsd,
    stakedUsd,
  }
}

type SummaryRowId = keyof SummaryFigures | "lpBorrowUsd"

/**
 * The summary's rows (S7-89): every place the wallet has money, in one order, at least three. A row at zero gives way
 * to one that is not, so a wallet with only LPs and a stake reads its stake and what its LPs can borrow, never three
 * lines of $0.00.
 */
export function summaryRows(figures: PortfolioFigures): { id: SummaryRowId; label: string; usd: number }[] {
  const lpBorrowUsd = figures.lpBorrowUsd ?? 0
  const rows: { id: SummaryRowId; label: string; usd: number }[] = [
    { id: "suppliedUsd", label: "Supplied", usd: figures.suppliedUsd },
    { id: "pledgedUsd", label: "Pledged", usd: figures.pledgedUsd ?? 0 },
    { id: "stakedUsd", label: "Staked", usd: figures.stakedUsd ?? 0 },
    { id: "borrowedUsd", label: "Borrowed", usd: figures.borrowedUsd },
    // One "available" line: the accounts' own room, or, with nothing pledged, what the wallet's LPs would open.
    figures.availableToBorrowUsd > 0 || lpBorrowUsd <= 0
      ? { id: "availableToBorrowUsd", label: "Available to borrow", usd: figures.availableToBorrowUsd }
      : { id: "lpBorrowUsd", label: "Your LPs can borrow", usd: lpBorrowUsd },
  ]
  const kept = new Set(rows.filter((row) => row.usd > 0).map((row) => row.id))
  for (const id of ["suppliedUsd", "borrowedUsd", "availableToBorrowUsd"] as const) {
    if (kept.size < 3 && rows.some((row) => row.id === id)) kept.add(id)
  }
  return rows.filter((row) => kept.has(row.id))
}

const SUMMARY_LABELS: Record<Exclude<SummaryRowId, "lpBorrowUsd">, string> = {
  suppliedUsd: "Supplied",
  pledgedUsd: "Pledged",
  stakedUsd: "Staked",
  borrowedUsd: "Borrowed",
  availableToBorrowUsd: "Available to borrow",
}

/**
 * The summary's frame while the figures load. Its rows are not known yet, so it holds the ones the wallet will most
 * likely fill: all five in the Sandbox (every first visit opens the starter wallet, which fills them), and the three
 * every wallet shows on a network. The frame used to follow the half-loaded figures: it grew from three rows to five
 * as they arrived and pushed the chart, For you and the tabs down a phone (a layout shift on every first visit).
 */
export function pendingSummaryRows(sandbox: boolean): { id: SummaryRowId; label: string; usd: number }[] {
  const ids = sandbox
    ? (["suppliedUsd", "pledgedUsd", "stakedUsd", "borrowedUsd", "availableToBorrowUsd"] as const)
    : (["suppliedUsd", "borrowedUsd", "availableToBorrowUsd"] as const)
  return ids.map((id) => ({ id, label: SUMMARY_LABELS[id], usd: 0 }))
}

/** One figure of the summary: its label on the left, its value on the right, as Aave Pro's home lists them. */
function SummaryRow({ label, value, pending = false }: { label: string; value: string; pending?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-[13px] leading-5">
      {/* The label is never cut: a long amount shrinks beside it (S7-98). */}
      <dt className="shrink-0 whitespace-nowrap text-muted-foreground">{label}</dt>
      <dd className="mb-0 min-w-0 text-right text-foreground">
        {/* These follow the chart's pointer, so they swap at once as the detail page's hero figure does; rolling digits
            scrambled mid-hover (Josue, 22 Dec). */}
        {pending ? <Skeleton data-testid="portfolio2-summary-pending" className="h-3.5 w-16" /> : <FitFigure value={value} />}
      </dd>
    </div>
  )
}

/**
 * UX13: the position under the balance, after Aave Pro's home: what is supplied, owed and still to borrow. UX23 (Josue,
 * 5 Dec): no health factor row here. Amounts mask with the page's hidden amounts.
 */
function PortfolioHeroSummary({
  figures,
  hovered,
  hidden,
  pending = false,
}: {
  figures: PortfolioFigures
  /** The figures at the chart's hovered time; null for today's. */
  hovered: SummaryFigures | null
  hidden: boolean
  pending?: boolean
}) {
  const { t } = useTranslation()
  const usd = (value: number) => (hidden ? "••••" : formatChartValue("usd", value))
  const sandbox = useIsSandbox()
  const rows = pending ? pendingSummaryRows(sandbox) : summaryRows(figures)
  return (
    <div className="mt-5" data-testid="portfolio2-hero-summary">
      <dl className={cn("mb-0 border-t border-border pt-4", rows.length > 4 ? "space-y-1" : "space-y-2.5")}>
        {rows.map((row) => (
          <SummaryRow
            key={row.id}
            label={t(row.label)}
            // Supplied, Pledged, Staked, Borrowed and Available follow the hovered time. The history keeps no record of
            // what unpledged LPs could borrow, so at a past time that row alone shows a dash, not today's sum.
            value={hovered ? (row.id === "lpBorrowUsd" ? "—" : usd(hovered[row.id] ?? 0)) : usd(row.usd)}
            pending={pending}
          />
        ))}
      </dl>
    </div>
  )
}
