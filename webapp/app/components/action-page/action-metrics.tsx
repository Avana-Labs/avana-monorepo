"use client"

import { compactBeforeAfter } from "@/app/lib/action-system/compact-before-after"
import { useId, useState, type ComponentPropsWithoutRef, type ReactNode } from "react"
import { ChevronDown, Eye, Heart } from "@/app/components/icons"
import { ActionCostLine } from "@/app/components/action-page/action-cost-line"
import { cn } from "@/lib/utils"
import {
  ACTION_INSET_CLASS,
  ACTION_FIELD_RADIUS_CLASS,
  ACTION_SECONDARY_SURFACE_CLASS,
} from "@/app/components/action-page/action-surface-tokens"
import { ActionHealthFactorCard } from "@/app/components/action-page/action-health-factor-bar"
import { summaryVisibility } from "@/app/lib/action-system/summary-visibility"
import { orderPreviewRows } from "@/app/lib/action-system/preview-rows"
import { LongRows } from "@/app/components/action-page/long-rows"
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
      className={cn(ACTION_FIELD_RADIUS_CLASS, ACTION_SECONDARY_SURFACE_CLASS, "text-card-foreground", className)}
      {...props}
    >
      {children}
    </div>
  )
}

const ROW_CLASS =
  "flex items-center justify-between gap-4 px-4 py-2 text-[13px] leading-5 max-[360px]:flex-col max-[360px]:items-start max-[360px]:gap-1"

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
        ROW_CLASS,
        className,
      )}
    >
      <div className="flex items-center gap-1.5 text-muted-foreground">
        <span>{t(label)}</span>
        {tip ? <ActionMetricHelp text={tip} topic={label} /> : null}
      </div>
      <div className="tabular-nums text-foreground max-[360px]:w-full">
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
  const unchanged = Boolean(before && after && before === after && !liveUsd)

  if (liveUsd && !(before && after)) {
    return (
      <div className={cn("inline-flex items-center gap-1 tabular-nums", toneClassName(resolvedTone))}>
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
    if (!liveUsd) ({ before, after } = compactBeforeAfter(before, after))
    return (
      <div
        dir="ltr"
        className={cn("inline-flex items-center gap-1.5 whitespace-nowrap tabular-nums", toneClassName(resolvedTone))}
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
    <div className={cn("inline-flex items-center gap-1 tabular-nums", toneClassName(resolvedTone))}>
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
      <div className={ROW_CLASS}>
        <div className="flex items-center gap-1.5 text-muted-foreground">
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

function PreviewDivider() {
  const { t } = useTranslation()
  return (
    <div className="mb-3 flex items-center gap-3" data-testid="position-preview-title">
      <span aria-hidden className="h-px flex-1 bg-border" />
      <h3 className="mb-0 flex items-center gap-1.5 text-[12px] font-normal leading-4 text-muted-foreground">
        <Eye aria-hidden className="eye-blink size-4 text-brand" strokeWidth={1.5} />
        {t("Position preview")}
      </h3>
      <span aria-hidden className="h-px flex-1 bg-border" />
    </div>
  )
}

/** A review's rows that stay longest, the first named last to go: the health factor and what the action costs. */
const KEPT_ROW_IDS: readonly string[] = ["hf", "health-factor", "summary-claim-total", "summary-fee", "summary-network-cost"]

/** A review's facts as pro.aave.com shows them: a "Position preview" line, then one bordered card of before → after rows in its names and order (`orderPreviewRows`), the health factor a row among them and the fees last. */
export function PositionPreview({ rows }: { rows: ActionMetricRow[] }) {
  if (rows.length === 0) return null
  return (
    <section data-testid="action-summary">
      <PreviewDivider />
      <div className={cn(ACTION_FIELD_RADIUS_CLASS, "border border-border")} data-testid="action-summary-rows">
        <LongRows keep={KEPT_ROW_IDS}>
          {orderPreviewRows(rows).map((row) => (
            <ActionMetricRow key={row.id ?? row.label} {...row} />
          ))}
        </LongRows>
      </div>
    </section>
  )
}

/** A swap's quote on its configure step, as Uniswap's collapsed row: closed, one line with the conversion, the Avana fee and the gas ("1 ETH = 1,581.84 USDC · Avana fee $1.84 · ⛽ $0.29"); opened, the price impact, max slippage and provider, in the summary's plain rows. */
export function SwapQuoteSummary({ preview }: { preview: ActionPreviewUi }) {
  const [open, setOpen] = useState(false)
  const detailsId = useId()
  const metric = (id: string) => preview.metrics.find((row) => row.id === id)
  // The line states the conversion, the Avana fee and the gas; the details never repeat them.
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

export function claimSummaryRows(preview: ActionPreviewUi): ActionMetricRow[] {
  const rows: ActionMetricRow[] = []
  if (preview.rateLabel && preview.rateValue) {
    const tooltip =
      preview.rateLabel === CLAIM_FEES_TOTAL_LABEL ? ACTION_INFO_TOOLTIPS.feesTotal : ACTION_INFO_TOOLTIPS.claimTotal
    rows.push({ id: "summary-claim-total", label: preview.rateLabel, value: preview.rateValue, tooltip })
  }
  rows.push(...preview.metrics.filter((row) => row.priority !== "detail"))
  rows.push(...walletRows(preview))
  rows.push({ id: "summary-fee", label: "Avana fee", value: preview.platformFeeLabel, tooltip: ACTION_INFO_TOOLTIPS.fee })
  // The row waits for its estimate: no bare "—" while the gas price loads (coordinator), and none at all where no estimate ever comes.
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

function walletRows(preview: ActionPreviewUi): ActionMetricRow[] {
  return [
    ...(preview.walletSends ? [{ id: "wallet-sends", label: "You send", value: preview.walletSends }] : []),
    ...(preview.walletReceives ? [{ id: "wallet-receives", label: "You receive", value: preview.walletReceives }] : []),
  ]
}

/** A Lend or Borrow review's lead rows, as Loop's (pro.aave.com's position preview): one before → after row per fact the action changes, the health factor with its bar (always, changed or not). */
export function splitBeforeAfterRows(metrics: ActionMetricRow[]): { lead: ActionMetricRow[]; rest: ActionMetricRow[] } {
  const lead: ActionMetricRow[] = []
  const rest: ActionMetricRow[] = []
  for (const row of metrics) {
    if (!row.before || !row.after) rest.push(row)
    // The health factor stays even when the action leaves it as it was (a pledge with no debt, "∞ → ∞"): the configure screen showed it, so Review keeps it.
    else if (row.before !== row.after || row.liveUsd || isHealthFactorMetric(row.label, row.id))
      lead.push({ ...row, priority: undefined })
  }
  return { lead, rest }
}

/** The summary of an action card and of its review. The health factor keeps its own bar above the rows. */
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
            label: preview.marketLabel || "Market",
            value: preview.marketValue,
            tooltip: ACTION_INFO_TOOLTIPS.market,
            priority: "detail",
          },
        ]
      : []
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

export function ActionMetricsBlock({ rows, more }: { rows: ActionMetricRow[]; more?: ReactNode }) {
  const { t } = useTranslation()
  const [moreOpen, setMoreOpen] = useState(false)
  const moreId = useId()
  if (rows.length === 0 && !more) return null

  const hfRow = rows.find((row) => isHealthFactorMetric(row.label, row.id))
  const hfValue = healthFactorOfRow(hfRow)
  const listedRows = rows.filter((row) => !isHealthFactorMetric(row.label, row.id))
  const visibility = summaryVisibility(listedRows, { extraHidden: more ? 1 : 0 })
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

/** The cost rows the closed line states; the open rows never repeat them (no second Avana fee). */
const LINE_COST_IDS = new Set(["summary-fee", "summary-network-cost"])

export { ActionCostLine }

function conversionOf(rows: ActionMetricRow[]): ActionMetricRow | undefined {
  return rows.find((row) => row.id === "summary-rate" && /=/.test(row.after ?? row.value ?? ""))
}

export function ActionDetailsLine({ rows, more }: { rows: ActionMetricRow[]; more?: ReactNode }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const detailsId = useId()
  if (rows.length === 0 && !more) return null

  const hfRow = rows.find((row) => isHealthFactorMetric(row.label, row.id))
  const conversion = conversionOf(rows)
  const feeRow = rows.find((row) => row.id === "summary-fee")
  const costRow = rows.find((row) => row.id === "summary-network-cost")
  const openRows = orderPreviewRows(
    rows.filter((row) => row !== hfRow && row !== conversion && !LINE_COST_IDS.has(row.id ?? "")),
  )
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
