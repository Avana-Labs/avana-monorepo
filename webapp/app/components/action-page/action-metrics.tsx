"use client"

import { compactBeforeAfter } from "@/app/lib/action-system/compact-before-after"
import { useId, useState, type ComponentPropsWithoutRef, type ReactNode } from "react"
import { ChevronDown, FuelStation, Heart } from "@/app/components/icons"
import { cn } from "@/lib/utils"
import {
  ACTION_INSET_CLASS,
  ACTION_FIELD_RADIUS_CLASS,
  ACTION_SECONDARY_SURFACE_CLASS,
} from "@/app/components/action-page/action-surface-tokens"
import { ActionHealthFactorCard } from "@/app/components/action-page/action-health-factor-bar"
import { summaryVisibility } from "@/app/lib/action-system/summary-visibility"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { ActionTokenIcon } from "@/app/components/action-page/action-token-icon"
import { AnimatedTextValue } from "@/app/components/action-page/action-live-value"
import { LiveInterestEarnedUsd } from "@/app/dashboard/live-accrual"
import type { ActionMetricRow, ActionMetricTone, ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { PreviewMark } from "@/app/components/preview-figure"
import { NETWORK_COST_UNAVAILABLE } from "@/app/lib/action-system/network-cost"
import { ACTION_INFO_TOOLTIPS, resolveMetricTooltip } from "@/app/lib/action-system/metric-tooltips"
import { CLAIM_FEES_TOTAL_LABEL } from "@/app/lib/action-system/adapters/claim-fees-preview-mapper"
import {
  isHealthFactorMetric,
  parseHealthFactorValue,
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
  preview,
}: {
  label: string
  value: ReactNode
  tooltip?: string
  className?: string
  /** Preview (M34): the value is a preview figure; the label says so. */
  preview?: boolean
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
        <PreviewMark preview={preview} />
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
  tone = "default",
  id,
  tokenSymbols,
  liveUsd,
}: {
  label: string
  value: string
  before?: string
  after?: string
  tone?: ActionMetricTone
  id?: string
  tokenSymbols?: string[]
  liveUsd?: ActionMetricRow["liveUsd"]
}) {
  if (tokenSymbols && tokenSymbols.length > 0) {
    return <TokenSymbolRow symbols={tokenSymbols} />
  }

  const resolvedTone = resolveMetricTone(label, tone, after, id)
  const showHeart = isHealthFactorMetric(label, id)
  // A figure the action leaves unchanged reads once ("$1,000"), not "$1,000 → $1,000".
  const unchanged = Boolean(before && after && before === after && !liveUsd)

  if (before && after && !unchanged) {
    // One line at any width: compact figures, a token's symbol once at the end (compactBeforeAfter).
    if (!liveUsd) ({ before, after } = compactBeforeAfter(before, after))
    return (
      <div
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
  tone = "default",
  tooltip,
  id,
  tokenSymbols,
  liveUsd,
  preview,
}: ActionMetricRow) {
  const { t } = useTranslation()
  const tip = resolveMetricTooltip(id, label, tooltip)
  return (
    <div data-testid={`metric-${label.toLowerCase().replace(/\s+/g, "-")}`}>
      <div className="flex items-center justify-between gap-4 px-4 py-3.5 text-[14px] max-[360px]:flex-col max-[360px]:items-start max-[360px]:gap-1.5">
        <div className="flex items-center gap-1.5 text-[14px] text-muted-foreground">
          <span>{t(label)}</span>
          <PreviewMark preview={preview} />
          {tip ? <ActionMetricHelp text={tip} topic={label} /> : null}
        </div>
        <div className="min-w-0 max-[360px]:w-full">
          <MetricValue
            label={label}
            value={value}
            before={before}
            after={after}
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
function SummaryRow({ label, value, before, after, tone = "default", tooltip, id, tokenSymbols, liveUsd, preview }: ActionMetricRow) {
  const { t } = useTranslation()
  const tip = resolveMetricTooltip(id, label, tooltip)
  return (
    <div
      className="flex items-center justify-between gap-4 py-1.5 text-[13px] leading-5 max-[360px]:flex-col max-[360px]:items-start max-[360px]:gap-1"
      data-testid={`metric-${label.toLowerCase().replace(/\s+/g, "-")}`}
    >
      <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
        <span>{t(label)}</span>
        <PreviewMark preview={preview} />
        {tip ? <ActionMetricHelp text={tip} topic={label} /> : null}
      </div>
      <div className="min-w-0 text-right max-[360px]:w-full max-[360px]:text-left">
        <MetricValue
          label={label}
          value={value}
          before={before}
          after={after}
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
 */
export function ActionSummary({
  rows,
  more,
  className,
  hasAmount = true,
}: {
  rows: ActionMetricRow[]
  more?: ReactNode
  /** For a summary inside a panel that pads its own content (Borrow's Increase form). */
  className?: string
  /** False while the card's amount is empty: the summary then shows its first key lines only, with no toggle. */
  hasAmount?: boolean
}) {
  const { t } = useTranslation()
  const [moreOpen, setMoreOpen] = useState(false)
  const moreId = useId()
  if (rows.length === 0 && !more) return null

  const hfRow = rows.find((row) => isHealthFactorMetric(row.label, row.id))
  const hfValue = parseHealthFactorValue(hfRow?.after ?? hfRow?.value)
  const listedRows = rows.filter((row) => !isHealthFactorMetric(row.label, row.id))
  const visibility = summaryVisibility(listedRows, { hasAmount, extraHidden: more ? 1 : 0 })
  const shownRows = visibility.shown
  const moreRows = visibility.hidden
  const hasMore = visibility.toggle
  // Content beside the rows shows flat when there is no toggle to put it under (and only once there is an amount).
  const flatMore = !hasMore && hasAmount ? more : null
  if (!hfRow && shownRows.length === 0 && !hasMore && !flatMore) return null

  return (
    <div className="space-y-3" data-testid="action-summary">
      {/* The health factor in its own bordered card, full width as the cards above it (A16). */}
      {hfRow ? <ActionHealthFactorCard value={hfValue} label={hfRow.label} /> : null}
      {/* The rows line up with the input card's text (its padding at each density). */}
      <div className={cn("space-y-2 empty:hidden", ACTION_INSET_CLASS, className)} data-testid="action-summary-body">
      {shownRows.length > 0 ? (
        <div data-testid="action-summary-rows">
          {shownRows.map((row) => (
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
 * A swap's quote on its configure step, as Uniswap's collapsed row (C23): closed, the rate and the network cost on one
 * line ("1 ETH = 1,581.84 USDC · $0.29"); opened, the price impact, max slippage, Avana fee and provider, in the
 * summary's plain rows. Its figures are the ones the review states (the same `ActionPreviewUi`), so the two agree.
 * The /swap page, the home Swap card and every Swap tab render it once their quote is in.
 */
export function SwapQuoteSummary({ preview }: { preview: ActionPreviewUi }) {
  const [open, setOpen] = useState(false)
  const detailsId = useId()
  const metric = (id: string) => preview.metrics.find((row) => row.id === id)
  const fee: ActionMetricRow | undefined = preview.platformFeeLabel
    ? { id: "summary-fee", label: "Avana Platform Fee", value: preview.platformFeeLabel, tooltip: ACTION_INFO_TOOLTIPS.fee }
    : undefined
  const rows = [metric("price-impact"), metric("max-slippage"), fee, metric("provider")].filter(
    (row): row is ActionMetricRow => row !== undefined,
  )
  // A cost the quote does not state ("—") is left off the closed line rather than shown as a dash after the rate.
  const cost = preview.networkCostLabel && preview.networkCostLabel !== "—" ? preview.networkCostLabel : null
  const closedText = [preview.rateValue, cost].filter(Boolean).join(" · ")
  if (!closedText && rows.length === 0) return null
  // Uniswap's line: the rate, then a gas pump before the network cost, so it reads at a glance (#13).
  const closedLine = closedText ? (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1.5">
      {preview.rateValue ? <span>{preview.rateValue}</span> : null}
      {cost ? (
        <span className="inline-flex items-center gap-1 text-muted-foreground" title="Network cost">
          <FuelStation aria-hidden className="size-3.5" />
          {cost}
        </span>
      ) : null}
    </span>
  ) : null
  // A14: the toggle only when it hides three lines or more; fewer show flat under the closed line.
  // The closed line is what shows, so every row would go under the toggle.
  // The quote row is Uniswap's collapsed row (C23), not a "Show more": it folds from three rows.
  if (rows.length < 3) {
    return (
      <div className={ACTION_INSET_CLASS} data-testid="swap-quote-summary">
        {closedLine ? <div className="py-1.5 text-[13px] leading-5 tabular-nums text-foreground">{closedLine}</div> : null}
        <div data-testid="swap-quote-summary-details">
          {rows.map((row) => (
            <SummaryRow key={row.id ?? row.label} {...row} />
          ))}
        </div>
      </div>
    )
  }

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
        <span className="min-w-0 tabular-nums">{closedLine}</span>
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
  rows.push({ id: "summary-fee", label: "Avana Platform Fee", value: preview.platformFeeLabel, tooltip: ACTION_INFO_TOOLTIPS.fee })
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
 * fact the action changes, the health factor with its bar. `rest` is the summary without those rows and without the
 * before → after facts the action leaves as they were.
 */
export function splitBeforeAfterRows(metrics: ActionMetricRow[]): { lead: ActionMetricRow[]; rest: ActionMetricRow[] } {
  const lead: ActionMetricRow[] = []
  const rest: ActionMetricRow[] = []
  for (const row of metrics) {
    if (!row.before || !row.after) rest.push(row)
    else if (row.before !== row.after || row.liveUsd) lead.push({ ...row, priority: undefined })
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
      ...(preview.ratePreview ? { preview: true } : {}), // Preview (M34)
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
      label: "Avana Platform Fee",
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
  return [...rows, ...rate, ...market, ...more]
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
          preview={row.preview}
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
  const hfValue = parseHealthFactorValue(hfRow?.after ?? hfRow?.value)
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

/** The row the closed details line leads with: the rate or APY, else a claim total, else the first key figure. */
const DETAILS_COST_IDS = new Set([
  "summary-fee",
  "summary-network-cost",
  "execution-cost",
  "wallet-sends",
  "wallet-receives",
])

/** The names the closed line shortens to stay on one line on a phone, never cut (S7-127). */
const CLOSED_LINE_LABELS: Readonly<Record<string, string>> = { "Collateral factor": "CF" }

function detailsHeadline(rows: ActionMetricRow[]): ActionMetricRow | undefined {
  const listed = rows.filter((row) => !isHealthFactorMetric(row.label, row.id) && !row.tokenSymbols?.length)
  return (
    listed.find((row) => row.id === "summary-rate") ??
    listed.find((row) => row.id === "summary-claim-total") ??
    listed.find((row) => row.priority !== "detail" && !DETAILS_COST_IDS.has(row.id ?? "")) ??
    listed.find((row) => !DETAILS_COST_IDS.has(row.id ?? ""))
  )
}

/**
 * Everything read-only on an action's configure step, as ONE line under its button, like Swap's quote row
 * (`SwapQuoteSummary`): closed, the headline figure, the health factor and a gas pump before the network cost
 * ("6.40% · HF 1.85 · ⛽ $0.29"); the chevron opens the health-factor bar and every row, product content last. It sits
 * under the button, so nothing above the button changes height while an amount is typed.
 */
export function ActionDetailsLine({ rows, more }: { rows: ActionMetricRow[]; more?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const detailsId = useId()
  if (rows.length === 0 && !more) return null

  const headline = detailsHeadline(rows)
  const hfRow = rows.find((row) => isHealthFactorMetric(row.label, row.id))
  const hfText = hfRow ? (hfRow.after ?? hfRow.value) : undefined
  const hfTone = hfRow ? resolveMetricTone(hfRow.label, hfRow.tone ?? "default", hfRow.after, hfRow.id) : "default"
  const costRow = rows.find((row) => row.id === "summary-network-cost")
  const cost = costRow && costRow.value && costRow.value !== "—" ? costRow.value : null
  const headlineText = headline ? (headline.after ?? headline.value) : undefined
  const openRows = rows.filter((row) => row !== headline && row !== hfRow)
  const hasDetails = openRows.length > 0 || Boolean(hfRow) || Boolean(more)
  const parts: ReactNode[] = []
  if (headline && headlineText) {
    parts.push(
      // The figure carries its own name ("Max LTV 76.50%"), as Swap's "1 ETH = 2,950 USDC" does; a bare number reads as nothing.
      <span key="headline">
        <span className="text-muted-foreground">
          {CLOSED_LINE_LABELS[headline.label] ?? headline.label} <PreviewMark preview={headline.preview} />
        </span>{" "}
        {headlineText}
      </span>,
    )
  }
  if (hfRow && hfText) {
    parts.push(
      <span key="hf" className={cn("shrink-0", toneClassName(hfTone))} title={hfRow.label}>
        HF {hfText}
      </span>,
    )
  }
  if (cost) {
    parts.push(
      <span key="cost" className="inline-flex shrink-0 items-center gap-1 text-muted-foreground" title="Network cost">
        <FuelStation aria-hidden className="size-3.5" />
        {cost}
      </span>,
    )
  }
  if (parts.length === 0 && !hasDetails) return null
  const closedLine = (
    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5" data-testid="action-details-closed">
      {parts.map((part, index) => (
        <span key={index} className="inline-flex items-center gap-x-1.5 whitespace-nowrap">
          {index > 0 ? <span aria-hidden className="text-muted-foreground">·</span> : null}
          {part}
        </span>
      ))}
    </span>
  )

  return (
    <div className={ACTION_INSET_CLASS} data-testid="action-details-line">
      {hasDetails ? (
        <button
          type="button"
          className="flex w-full items-center justify-between gap-3 py-1.5 text-start text-[13px] leading-5 text-foreground transition-colors hover:text-foreground/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-expanded={open}
          aria-controls={detailsId}
          aria-label={["Details", headline && headlineText ? `${headline.label} ${headlineText}` : null, hfText ? `HF ${hfText}` : null, cost]
            .filter(Boolean)
            .join(", ")}
          onClick={() => setOpen((current) => !current)}
          data-testid="action-details-toggle"
        >
          <span className="min-w-0 tabular-nums">{closedLine}</span>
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
              <ActionHealthFactorCard value={parseHealthFactorValue(hfText)} label={hfRow.label} />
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
