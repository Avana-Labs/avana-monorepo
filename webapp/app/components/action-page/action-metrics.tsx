"use client"

import { compactBeforeAfter } from "@/app/lib/action-system/compact-before-after"
import { useId, useState, type ComponentPropsWithoutRef, type ReactNode } from "react"
import { ChevronDown, Heart } from "@/app/components/icons"
import { ActionCostLine } from "@/app/components/action-page/action-cost-line"
import { cn } from "@/lib/utils"
import {
  ACTION_INSET_CLASS,
  ACTION_FIELD_RADIUS_CLASS,
  ACTION_SECONDARY_SURFACE_CLASS,
} from "@/app/components/action-page/action-surface-tokens"
import { ActionHealthFactorCard } from "@/app/components/action-page/action-health-factor-bar"
import { fitMaxLevel, fitVisibility, summaryVisibility } from "@/app/lib/action-system/summary-visibility"
import { useFitsScreen } from "@/app/components/action-page/use-fits-screen"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { ActionTokenIcon } from "@/app/components/action-page/action-token-icon"
import { AnimatedTextValue } from "@/app/components/action-page/action-live-value"
import { LiveInterestEarnedUsd } from "@/app/dashboard/live-accrual"
import type { ActionMetricRow, ActionMetricTone, ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { NETWORK_COST_UNAVAILABLE } from "@/app/lib/action-system/network-cost"
import { ACTION_INFO_TOOLTIPS, resolveMetricTooltip } from "@/app/lib/action-system/metric-tooltips"
import { CLAIM_FEES_TOTAL_LABEL } from "@/app/lib/action-system/adapters/claim-fees-preview-mapper"
import {
  healthFactorOfRow,
  isHealthFactorMetric,
  resolveMetricTone,
} from "@/app/lib/action-system/health-factor-ui"

export function ActionCard({
  children,
  className,
  ...props
}: {
  children: ReactNode
  className?: string
} & ComponentPropsWithoutRef<"div">) {
  return (
    <div
      // A secondary box: the shared neutral fill with no border or shadow, as Uniswap's swap summary.
      className={cn(ACTION_FIELD_RADIUS_CLASS, ACTION_SECONDARY_SURFACE_CLASS, "text-card-foreground", className)}
      {...props}
    >
      {children}
    </div>
  )
}

export function ActionInfoRow({
  label,
  value,
  tooltip,
  className,
}: {
  label: string
  value: ReactNode
  tooltip?: string
  className?: string
}) {
  const { t } = useTranslation()
  const tip = tooltip ? (ACTION_INFO_TOOLTIPS[tooltip] ?? tooltip) : undefined
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-4 px-4 py-3.5 text-[14px] max-[360px]:flex-col max-[360px]:items-start max-[360px]:gap-1.5",
        className,
      )}
    >
      <div className="flex items-center gap-1.5 text-[14px] text-muted-foreground">
        <span>{t(label)}</span>
        {tip ? <ActionMetricHelp text={tip} topic={label} /> : null}
      </div>
      <div className="font-medium tabular-nums text-foreground max-[360px]:w-full">
        {typeof value === "string" || typeof value === "number" ? (
          <AnimatedTextValue text={String(value)} animateOnMount={false} />
        ) : (
          value
        )}
      </div>
    </div>
  )
}

function toneClassName(tone: ActionMetricTone) {
  return cn(
    tone === "default" && "text-foreground",
    tone === "positive" && "text-emerald-500",
    tone === "warning" && "text-amber-500",
    tone === "danger" && "text-rose-500",
  )
}

function TokenSymbolRow({ symbols }: { symbols: string[] }) {
  return (
    // Small 20px icons on one line with the row's text (never 48px icons over two lines).
    <div className="flex flex-nowrap items-center justify-end gap-1" data-testid="borrowable-asset-icons">
      {symbols.map((symbol) => (
        <ActionTokenIcon key={symbol} symbol={symbol} size="pill" className="size-5" />
      ))}
    </div>
  )
}

function MetricValue({
  label,
  value,
  before,
  after,
  rawAfter,
  tone = "default",
  id,
  tokenSymbols,
  liveUsd,
}: {
  label: string
  value: string
  before?: string
  after?: string
  rawAfter?: number | null
  tone?: ActionMetricTone
  id?: string
  tokenSymbols?: string[]
  liveUsd?: ActionMetricRow["liveUsd"]
}) {
  if (tokenSymbols && tokenSymbols.length > 0) {
    return <TokenSymbolRow symbols={tokenSymbols} />
  }

  const resolvedTone = resolveMetricTone(label, tone, after, id, rawAfter)
  const showHeart = isHealthFactorMetric(label, id)
  // A figure the action leaves unchanged reads once ("$1,000"), not "$1,000 → $1,000".
  const unchanged = Boolean(before && after && before === after && !liveUsd)

  // A live figure the action leaves as it is (a withdrawal's interest earned so far) reads once, counting up.
  if (liveUsd && !(before && after)) {
    return (
      <div className={cn("inline-flex items-center gap-1 font-medium tabular-nums", toneClassName(resolvedTone))}>
        <LiveInterestEarnedUsd
          anchorMs={liveUsd.anchorMs}
          ratePerYearUsd={liveUsd.before.ratePerYearUsd}
          baseUsd={liveUsd.before.baseUsd}
          fractionDigits={liveUsd.fractionDigits}
        />
      </div>
    )
  }

  if (before && after && !unchanged) {
    // One line at any width: compact figures, a token's symbol once at the end (compactBeforeAfter).
    if (!liveUsd) ({ before, after } = compactBeforeAfter(before, after))
    return (
      <div
        // "before → after" reads left to right in Arabic too.
        dir="ltr"
        className={cn("inline-flex items-center gap-1.5 whitespace-nowrap font-medium tabular-nums", toneClassName(resolvedTone))}
      >
        <span className="text-muted-foreground">
          {liveUsd ? (
            <LiveInterestEarnedUsd
              anchorMs={liveUsd.anchorMs}
              ratePerYearUsd={liveUsd.before.ratePerYearUsd}
              baseUsd={liveUsd.before.baseUsd}
              fractionDigits={liveUsd.fractionDigits}
            />
          ) : (
            before
          )}
        </span>
        <span className="text-muted-foreground/70">→</span>
        <span className={cn("inline-flex items-center gap-1", toneClassName(resolvedTone))}>
          {showHeart ? (
            <Heart className={cn("size-3.5", resolvedTone === "positive" && "fill-emerald-500")} aria-hidden />
          ) : null}
          {liveUsd ? (
            <LiveInterestEarnedUsd
              anchorMs={liveUsd.anchorMs}
              ratePerYearUsd={liveUsd.after.ratePerYearUsd}
              baseUsd={liveUsd.after.baseUsd}
              fractionDigits={liveUsd.fractionDigits}
            />
          ) : (
            <AnimatedTextValue text={after} animateOnMount />
          )}
        </span>
      </div>
    )
  }

  return (
    <div className={cn("inline-flex items-center gap-1 font-medium tabular-nums", toneClassName(resolvedTone))}>
      {showHeart ? (
        <Heart className={cn("size-3.5", resolvedTone === "positive" && "fill-emerald-500")} aria-hidden />
      ) : null}
      <AnimatedTextValue text={unchanged && after ? after : value} animateOnMount />
    </div>
  )
}

export function ActionMetricRow({
  label,
  value,
  before,
  after,
  rawAfter,
  tone = "default",
  tooltip,
  id,
  tokenSymbols,
  liveUsd,
}: ActionMetricRow) {
  const { t } = useTranslation()
  const tip = resolveMetricTooltip(id, label, tooltip)
  return (
    <div data-testid={`metric-${label.toLowerCase().replace(/\s+/g, "-")}`}>
      <div className="flex items-center justify-between gap-4 px-4 py-3.5 text-[14px] max-[360px]:flex-col max-[360px]:items-start max-[360px]:gap-1.5">
        <div className="flex items-center gap-1.5 text-[14px] text-muted-foreground">
          <span>{t(label)}</span>
          {tip ? <ActionMetricHelp text={tip} topic={label} /> : null}
        </div>
        <div className="min-w-0 max-[360px]:w-full">
          <MetricValue
            label={label}
            value={value}
            before={before}
            after={after}
            rawAfter={rawAfter}
            tone={tone}
            id={id}
            tokenSymbols={tokenSymbols}
            liveUsd={liveUsd}
          />
        </div>
      </div>
    </div>
  )
}

/** One row of an action's summary: the label muted on the left, the value on the right, in small text, no fill. */
function SummaryRow({ label, value, before, after, rawAfter, tone = "default", tooltip, id, tokenSymbols, liveUsd }: ActionMetricRow) {
  const { t } = useTranslation()
  const tip = resolveMetricTooltip(id, label, tooltip)
  return (
    <div
      className="flex items-center justify-between gap-4 py-1.5 text-[13px] leading-5 max-[360px]:flex-col max-[360px]:items-start max-[360px]:gap-1"
      data-testid={`metric-${label.toLowerCase().replace(/\s+/g, "-")}`}
    >
      <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
        <span>{t(label)}</span>
        {tip ? <ActionMetricHelp text={tip} topic={label} /> : null}
      </div>
      <div className="min-w-0 text-right max-[360px]:w-full max-[360px]:text-left">
        <MetricValue
          label={label}
          value={value}
          before={before}
          after={after}
          rawAfter={rawAfter}
          tone={tone}
          id={id}
          tokenSymbols={tokenSymbols}
          liveUsd={liveUsd}
        />
      </div>
    </div>
  )
}

/**
 * An action's summary under its input, in Uniswap's "You're swapping" pattern (Josue, 3 Dec 2026): plain rows on the
 * card's own background, with no fill and no band per row, the label muted on the left and the value on the right in
 * small text. The health factor's bar comes first, then the rows `summaryVisibility` shows (A14): before an amount the
 * first key lines only; with one the key rows, and a centered "Show more" between two thin lines only when three or
 * more longer rows (`priority: "detail"`, and any `more` content) would go under it. Fewer show flat.
 *
 * With `fitScreen` (a review, Josue 23 Dec) the toggle follows the room on screen instead: every row shows when the
 * whole stage around it (its `[data-action-fit]` ancestor, title to buttons) fits above the screen's usable bottom; when
 * it does not, its detail rows fold under "Show more", then its other key rows from the bottom up, one at a time, until
 * it fits; the wallet and cost rows never fold (`fitVisibility`, measured by `useFitsScreen`).
 */
export function ActionSummary({
  rows,
  more,
  className,
  hasAmount = true,
  fitScreen = false,
}: {
  rows: ActionMetricRow[]
  more?: ReactNode
  /** For a summary inside a panel that pads its own content (Borrow's Increase form). */
  className?: string
  /** False while the card's amount is empty: the summary then shows its first key lines only, with no toggle. */
  hasAmount?: boolean
  /** Fold by the room on screen (the stage marked `data-action-fit` must fit), not by a row count. */
  fitScreen?: boolean
}) {
  const { t } = useTranslation()
  const [moreOpen, setMoreOpen] = useState(false)
  const moreId = useId()
  const listedRows = rows.filter((row) => !isHealthFactorMetric(row.label, row.id))
  const hfRow = rows.find((row) => isHealthFactorMetric(row.label, row.id))
  const { ref: fitRef, level } = useFitsScreen<HTMLDivElement>(
    fitScreen,
    `${rows.map((row) => row.id ?? row.label).join("|")}|${more ? 1 : 0}`,
    { maxLevel: fitMaxLevel(listedRows, { healthCard: Boolean(hfRow) }), paused: moreOpen },
  )
  if (rows.length === 0 && !more) return null

  const hfValue = healthFactorOfRow(hfRow)
  const visibility = fitScreen
    ? fitVisibility(listedRows, { level, healthCard: Boolean(hfRow) })
    : { ...summaryVisibility(listedRows, { hasAmount, extraHidden: more ? 1 : 0 }), healthAsRow: false }
  // On a short screen a review draws the health factor as its plain row, figure and colour kept (`fitVisibility`).
  const hfAsRow = visibility.healthAsRow
  const shownRows = visibility.shown
  const moreRows = visibility.hidden
  const hasMore = visibility.toggle
  // Content beside the rows shows flat when there is no toggle to put it under (and only once there is an amount).
  const flatMore = !hasMore && hasAmount ? more : null
  if (!hfRow && shownRows.length === 0 && !hasMore && !flatMore) return null

  return (
    <div ref={fitRef} className="space-y-3" data-testid="action-summary">
      {/* The health factor in its own bordered card, full width as the cards above it (A16). */}
      {hfRow && !hfAsRow ? <ActionHealthFactorCard value={hfValue} label={hfRow.label} /> : null}
      {/* The rows line up with the input card's text (its padding at each density). */}
      <div className={cn("space-y-2 empty:hidden", ACTION_INSET_CLASS, className)} data-testid="action-summary-body">
      {shownRows.length > 0 || hfAsRow ? (
        <div data-testid="action-summary-rows">
          {(hfAsRow && hfRow ? [hfRow, ...shownRows] : shownRows).map((row) => (
            <SummaryRow key={row.id ?? row.label} {...row} />
          ))}
        </div>
      ) : null}
      {flatMore ? <div>{flatMore}</div> : null}
      {hasMore ? (
        <div>
          <button
            type="button"
            className="flex w-full items-center gap-3 py-1.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-expanded={moreOpen}
            aria-controls={moreId}
            onClick={() => setMoreOpen((open) => !open)}
            data-testid="action-summary-more-toggle"
          >
            <span aria-hidden className="h-px flex-1 bg-border" />
            <span className="inline-flex items-center gap-1">
              {moreOpen ? t("Show less") : t("Show more")}
              <ChevronDown
                className={cn("size-3.5 transition-transform duration-200", moreOpen && "rotate-180")}
                aria-hidden
              />
            </span>
            <span aria-hidden className="h-px flex-1 bg-border" />
          </button>
          <div id={moreId} hidden={!moreOpen} data-testid="action-summary-more">
            {moreOpen ? (
              <>
                {moreRows.map((row) => (
                  <SummaryRow key={row.id ?? row.label} {...row} />
                ))}
                {more ? <div className="pt-2">{more}</div> : null}
              </>
            ) : null}
          </div>
        </div>
      ) : null}
      </div>
    </div>
  )
}

/**
 * A swap's quote on its configure step, as Uniswap's collapsed row (C23): closed, one line with the conversion, the
 * Avana fee and the gas ("1 ETH = 1,581.84 USDC · Avana fee $1.84 · ⛽ $0.29"); opened, the price impact, max slippage
 * and provider, in the summary's plain rows. Its figures are the ones the review states (the same `ActionPreviewUi`), so the two agree.
 * The /swap page, the home Swap card and every Swap tab render it once their quote is in.
 */
export function SwapQuoteSummary({ preview }: { preview: ActionPreviewUi }) {
  const [open, setOpen] = useState(false)
  const detailsId = useId()
  const metric = (id: string) => preview.metrics.find((row) => row.id === id)
  // The line states the conversion, the Avana fee and the gas (Josue, 22 Dec); the details never repeat them.
  const rows = [metric("price-impact"), metric("max-slippage"), metric("provider")].filter(
    (row): row is ActionMetricRow => row !== undefined,
  )
  const closedLine = (
    <ActionCostLine conversion={preview.rateValue || null} fee={preview.platformFeeLabel} cost={preview.networkCostLabel} />
  )
  if (!preview.rateValue && !preview.platformFeeLabel && !preview.networkCostLabel && rows.length === 0) return null
  return (
    <div className={ACTION_INSET_CLASS} data-testid="swap-quote-summary">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 py-1.5 text-start text-[13px] leading-5 text-foreground transition-colors hover:text-foreground/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-expanded={open}
        aria-controls={detailsId}
        onClick={() => setOpen((current) => !current)}
        data-testid="swap-quote-summary-toggle"
      >
        <span className="min-w-0 flex-1 tabular-nums">{closedLine}</span>
        <ChevronDown
          className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform duration-200", open && "rotate-180")}
          aria-hidden
        />
      </button>
      <div id={detailsId} hidden={!open} data-testid="swap-quote-summary-details">
        {open ? rows.map((row) => <SummaryRow key={row.id ?? row.label} {...row} />) : null}
      </div>
    </div>
  )
}

/**
 * A claim's summary (Borrow's Collect fees, a rewards claim): the claim total and the tokens claimed, the platform fee
 * and the network cost always show; the market and any further tokens open under "Show more".
 */
export function claimSummaryRows(preview: ActionPreviewUi): ActionMetricRow[] {
  const rows: ActionMetricRow[] = []
  if (preview.rateLabel && preview.rateValue) {
    // A fee claim's "Total fees" is the LP fees it collects, not rewards: it gets its own tooltip.
    const tooltip =
      preview.rateLabel === CLAIM_FEES_TOTAL_LABEL ? ACTION_INFO_TOOLTIPS.feesTotal : ACTION_INFO_TOOLTIPS.claimTotal
    rows.push({ id: "summary-claim-total", label: preview.rateLabel, value: preview.rateValue, tooltip })
  }
  rows.push(...preview.metrics.filter((row) => row.priority !== "detail"))
  rows.push(...walletRows(preview))
  rows.push({ id: "summary-fee", label: "Avana fee", value: preview.platformFeeLabel, tooltip: ACTION_INFO_TOOLTIPS.fee })
  // The row waits for its estimate: no bare "—" while the gas price loads (coordinator, 17 Dec), and none at all
  // where no estimate ever comes.
  if (preview.networkCostLabel !== undefined && preview.networkCostLabel !== NETWORK_COST_UNAVAILABLE) {
    rows.push({
      id: "summary-network-cost",
      label: "Network cost",
      value: preview.networkCostLabel,
      tooltip: ACTION_INFO_TOOLTIPS.networkCost,
    })
  }
  if (preview.marketValue) {
    rows.push({
      id: "summary-market",
      label: preview.marketLabel || "Market",
      value: preview.marketValue,
      tooltip: ACTION_INFO_TOOLTIPS.market,
      priority: "detail",
    })
  }
  rows.push(...preview.metrics.filter((row) => row.priority === "detail"))
  return rows
}

/** What leaves and what reaches the wallet, fees counted, as the wallet's own preview lists them (S7-33). */
function walletRows(preview: ActionPreviewUi): ActionMetricRow[] {
  return [
    ...(preview.walletSends ? [{ id: "wallet-sends", label: "You send", value: preview.walletSends }] : []),
    ...(preview.walletReceives ? [{ id: "wallet-receives", label: "You receive", value: preview.walletReceives }] : []),
  ]
}

/**
 * A Lend or Borrow review's lead rows, as Loop's (pro.aave.com's position preview, 18 Dec): one before → after row per
 * fact the action changes, the health factor with its bar (always, changed or not). `rest` is the summary without those
 * rows and without the before → after facts the action leaves as they were.
 */
export function splitBeforeAfterRows(metrics: ActionMetricRow[]): { lead: ActionMetricRow[]; rest: ActionMetricRow[] } {
  const lead: ActionMetricRow[] = []
  const rest: ActionMetricRow[] = []
  for (const row of metrics) {
    if (!row.before || !row.after) rest.push(row)
    // The health factor stays even when the action leaves it as it was (a pledge with no debt, "∞ → ∞"): the configure
    // screen showed it, so Review keeps it (R2#20).
    else if (row.before !== row.after || row.liveUsd || isHealthFactorMetric(row.label, row.id))
      lead.push({ ...row, priority: undefined })
  }
  return { lead, rest }
}

/**
 * The summary of an action card and of its review. First what the action changes (the product's key rows), then what the
 * wallet sends and receives, every fee and the network cost, always shown; then the rate or APY (unless it repeats a
 * figure shown, as Repay's "Repay amount" does), the market and the product's detail rows in its order. The health
 * factor keeps its own bar above the rows.
 */
export function actionSummaryRows(
  preview: ActionPreviewUi,
  options: { showMetrics?: boolean; showFee?: boolean } = {},
): ActionMetricRow[] {
  const showMetrics = options.showMetrics ?? true
  const showFee = options.showFee ?? true
  const metrics = showMetrics ? preview.metrics : []
  const shown = metrics.filter((row) => row.priority !== "detail")
  const more = metrics.filter((row) => row.priority === "detail")
  const rows: ActionMetricRow[] = []
  // A rate row that only repeats a figure shown with it (the amount, or a primary row's result such as Withdraw's
  // "Remaining supply") is left out.
  const rateValue = preview.rateValue?.trim()
  const rateRepeats =
    rateValue === preview.amountLabel?.trim() || shown.some((row) => (row.after ?? row.value)?.trim() === rateValue)
  const rate: ActionMetricRow[] = []
  if (preview.rateLabel && preview.rateValue && !rateRepeats) {
    rate.push({
      id: "summary-rate",
      label: preview.rateLabel,
      value: preview.rateValue,
      tooltip:
        /rate/i.test(preview.rateLabel) && /=/.test(preview.rateValue)
          ? ACTION_INFO_TOOLTIPS.fxRate
          : ACTION_INFO_TOOLTIPS.rate,
      priority: "detail",
    })
  }
  rows.push(...shown, ...(showFee ? walletRows(preview) : []))
  if (showFee && preview.platformFeeLabel) {
    rows.push({
      id: "summary-fee",
      label: "Avana fee",
      value: preview.platformFeeLabel,
      tooltip: ACTION_INFO_TOOLTIPS.fee,
    })
  }
  if (showFee && preview.networkCostLabel && preview.networkCostLabel !== NETWORK_COST_UNAVAILABLE) {
    rows.push({
      id: "summary-network-cost",
      label: "Network cost",
      value: preview.networkCostLabel,
      tooltip: ACTION_INFO_TOOLTIPS.networkCost,
    })
  }
  const market: ActionMetricRow[] = preview.marketBreakdown
    ? [
        {
          id: "summary-collateral-apy",
          label: "Collateral APY",
          value: `${preview.marketBreakdown.collateral.symbol} · ${preview.marketBreakdown.collateral.apy}`,
          tooltip: ACTION_INFO_TOOLTIPS.collateralApy,
          priority: "detail",
        },
        {
          id: "summary-borrow-apy",
          label: "Borrow APY",
          value: `${preview.marketBreakdown.borrow.symbol} · ${preview.marketBreakdown.borrow.apy}`,
          tooltip: ACTION_INFO_TOOLTIPS.borrowApy,
          priority: "detail",
        },
      ]
    : preview.marketValue
      ? [
          {
            id: "summary-market",
            // The product's own name for it ("Market", a swap's "Buy", Umbrella's "Covered reserve").
            label: preview.marketLabel || "Market",
            value: preview.marketValue,
            tooltip: ACTION_INFO_TOOLTIPS.market,
            priority: "detail",
          },
        ]
      : []
  // A rate's "Risk premium" row (the green "+X%" it adds) sits right under the rate.
  const premium = more.filter((row) => row.id === "risk-premium")
  return [...rows, ...rate, ...premium, ...market, ...more.filter((row) => row.id !== "risk-premium")]
}

function MetricRows({ rows }: { rows: ActionMetricRow[] }) {
  return (
    <div className="divide-y divide-background">
      {rows.map((row) => (
        <ActionMetricRow
          key={row.id ?? row.label}
          id={row.id}
          label={row.label}
          value={row.value}
          before={row.before}
          after={row.after}
          tone={row.tone}
          tokenSymbols={row.tokenSymbols}
          tooltip={row.tooltip}
          liveUsd={row.liveUsd}
        />
      ))}
    </div>
  )
}

/**
 * The summary card of an action (Uniswap's swap summary): the health-factor bar, the rows that always show, then a
 * closed "Show more" toggle under them; the rows marked `priority: "detail"` and any `more` content open below it.
 */
export function ActionMetricsBlock({ rows, more }: { rows: ActionMetricRow[]; more?: ReactNode }) {
  const { t } = useTranslation()
  const [moreOpen, setMoreOpen] = useState(false)
  const moreId = useId()
  if (rows.length === 0 && !more) return null

  const hfRow = rows.find((row) => isHealthFactorMetric(row.label, row.id))
  const hfValue = healthFactorOfRow(hfRow)
  const listedRows = rows.filter((row) => !isHealthFactorMetric(row.label, row.id))
  // The same rule as the action summary (A14): "Show more" only over three hidden lines or more.
  const visibility = summaryVisibility(listedRows, { hasAmount: true, extraHidden: more ? 1 : 0 })
  const shownRows = visibility.shown
  const moreRows = visibility.hidden
  const hasMore = visibility.toggle

  return (
    <div className="space-y-3" data-testid="action-metrics-block">
      {hfRow ? (
        <ActionHealthFactorCard value={hfValue} label={hfRow.label} />
      ) : null}

      {shownRows.length > 0 || hasMore || more ? (
        <ActionCard className="overflow-hidden">
          {shownRows.length > 0 ? <MetricRows rows={shownRows} /> : null}
          {!hasMore && more ? <div className="px-4 pb-4 pt-1">{more}</div> : null}
          {hasMore ? (
            <div className={cn(shownRows.length > 0 && "border-t border-background")}>
              <button
                type="button"
                className="flex w-full items-center justify-between gap-4 px-4 py-3 text-[14px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                aria-expanded={moreOpen}
                aria-controls={moreId}
                onClick={() => setMoreOpen((open) => !open)}
                data-testid="action-metrics-more-toggle"
              >
                <span>{moreOpen ? t("Show less") : t("Show more")}</span>
                <ChevronDown
                  className={cn("size-4 transition-transform duration-200", moreOpen && "rotate-180")}
                  aria-hidden
                />
              </button>
              <div id={moreId} hidden={!moreOpen} className="border-t border-background">
                {moreOpen ? (
                  <>
                    {moreRows.length > 0 ? <MetricRows rows={moreRows} /> : null}
                    {more ? <div className="px-4 pb-4 pt-1">{more}</div> : null}
                  </>
                ) : null}
              </div>
            </div>
          ) : null}
        </ActionCard>
      ) : null}
    </div>
  )
}

/** The cost rows the closed line states; the open rows never repeat them (Josue, 22 Dec: no second Avana fee). */
const LINE_COST_IDS = new Set(["summary-fee", "summary-network-cost"])

// The line lives in its own module, so a waiting form can draw it without this one (RestingCostLine).
export { ActionCostLine }

/** An exchange rate ("1 ETH = 1,464.26 USDC"), the only figure besides the costs the closed line may state. */
function conversionOf(rows: ActionMetricRow[]): ActionMetricRow | undefined {
  return rows.find((row) => row.id === "summary-rate" && /=/.test(row.after ?? row.value ?? ""))
}

/**
 * Everything read-only on an action's configure step, under its button: the cost line (`ActionCostLine`), and behind
 * its chevron what the action changes (the health-factor bar and the product's rows). It sits under the button, so
 * nothing above the button changes height while an amount is typed.
 */
export function ActionDetailsLine({ rows, more }: { rows: ActionMetricRow[]; more?: ReactNode }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const detailsId = useId()
  if (rows.length === 0 && !more) return null

  const hfRow = rows.find((row) => isHealthFactorMetric(row.label, row.id))
  const conversion = conversionOf(rows)
  const feeRow = rows.find((row) => row.id === "summary-fee")
  const costRow = rows.find((row) => row.id === "summary-network-cost")
  const openRows = rows.filter((row) => row !== hfRow && row !== conversion && !LINE_COST_IDS.has(row.id ?? ""))
  const hasDetails = openRows.length > 0 || Boolean(hfRow) || Boolean(more)
  const closedLine = (
    <ActionCostLine
      conversion={conversion ? (conversion.after ?? conversion.value) : null}
      fee={feeRow?.value}
      cost={costRow?.value}
    />
  )
  if (!feeRow && !costRow && !conversion && !hasDetails) return null

  return (
    <div className={ACTION_INSET_CLASS} data-testid="action-details-line">
      {hasDetails ? (
        <button
          type="button"
          className="flex w-full items-center justify-between gap-3 py-1.5 text-start text-[13px] leading-5 text-foreground transition-colors hover:text-foreground/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-expanded={open}
          aria-controls={detailsId}
          aria-label={[t("Details"), conversion?.value, feeRow?.value, costRow?.value].filter(Boolean).join(", ")}
          onClick={() => setOpen((current) => !current)}
          data-testid="action-details-toggle"
        >
          <span className="min-w-0 flex-1 tabular-nums">{closedLine}</span>
          <ChevronDown
            className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform duration-200", open && "rotate-180")}
            aria-hidden
          />
        </button>
      ) : (
        <div className="py-1.5 text-[13px] leading-5 tabular-nums text-foreground">{closedLine}</div>
      )}
      <div id={detailsId} hidden={!open} data-testid="action-details-rows">
        {open ? (
          <div className="space-y-2 pb-1">
            {hfRow ? (
              <ActionHealthFactorCard value={healthFactorOfRow(hfRow)} label={hfRow.label} />
            ) : null}
            {openRows.length > 0 ? (
              <div>
                {openRows.map((row) => (
                  <SummaryRow key={row.id ?? row.label} {...row} />
                ))}
              </div>
            ) : null}
            {more ? <div>{more}</div> : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}
