"use client"

import { useId, useState, type ComponentPropsWithoutRef, type ReactNode } from "react"
import { ChevronDown, Heart } from "@/app/components/icons"
import { cn } from "@/lib/utils"
import {
  ACTION_FIELD_RADIUS_CLASS,
  ACTION_SECONDARY_SURFACE_CLASS,
} from "@/app/components/action-page/action-surface-tokens"
import { ActionHealthFactorBar } from "@/app/components/action-page/action-health-factor-bar"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { ActionTokenIcon } from "@/app/components/action-page/action-token-icon"
import { AnimatedTextValue } from "@/app/components/action-page/action-live-value"
import { LiveInterestEarnedUsd } from "@/app/dashboard/live-accrual"
import type { ActionMetricRow, ActionMetricTone, ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { ACTION_INFO_TOOLTIPS, resolveMetricTooltip } from "@/app/lib/action-system/metric-tooltips"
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
        "flex items-center justify-between gap-4 px-4 py-3.5 text-[15px] max-[360px]:flex-col max-[360px]:items-start max-[360px]:gap-1.5",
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
    <div className="flex items-center gap-1.5" data-testid="borrowable-asset-icons">
      {symbols.map((symbol) => (
        <ActionTokenIcon key={symbol} symbol={symbol} />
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
    return (
      <div className={cn("inline-flex items-center gap-1.5 font-medium tabular-nums", toneClassName(resolvedTone))}>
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
}: ActionMetricRow) {
  const { t } = useTranslation()
  const tip = resolveMetricTooltip(id, label, tooltip)
  return (
    <div data-testid={`metric-${label.toLowerCase().replace(/\s+/g, "-")}`}>
      <div className="flex items-center justify-between gap-4 px-4 py-3.5 text-[15px] max-[360px]:flex-col max-[360px]:items-start max-[360px]:gap-1.5">
        <div className="flex items-center gap-1.5 text-[14px] text-muted-foreground">
          <span>{t(label)}</span>
          {tip ? <ActionMetricHelp text={tip} topic={label} /> : null}
        </div>
        <div className="max-[360px]:w-full">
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

/** True when the rows carry a "Costs" row, which includes the platform fee: the stages then drop their fee card. */
export function hasCostsRow(rows: ActionMetricRow[] | undefined) {
  return rows?.some((row) => row.id === "costs") ?? false
}

/**
 * One summary card for an action instead of a stack of boxes: the rate (unless it repeats the amount, as Repay's
 * "Repay amount" does), the market's APYs, the preview's metrics, then the front-end fee, which every action states
 * and which stays visible. The market name is context the panel already shows, so it sits behind "Details".
 */
export function actionSummaryRows(
  preview: ActionPreviewUi,
  options: { showMetrics?: boolean; showFee?: boolean } = {},
): ActionMetricRow[] {
  const showMetrics = options.showMetrics ?? true
  const showFee = options.showFee ?? true
  const rows: ActionMetricRow[] = []
  // A rate row that only repeats a figure shown elsewhere (the amount, or a metric's result such as Withdraw's
  // "Remaining supply") is left out.
  const rateValue = preview.rateValue?.trim()
  const rateRepeats =
    rateValue === preview.amountLabel?.trim() ||
    (showMetrics && preview.metrics.some((row) => (row.after ?? row.value)?.trim() === rateValue))
  if (preview.rateLabel && preview.rateValue && !rateRepeats) {
    rows.push({
      id: "summary-rate",
      label: preview.rateLabel,
      value: preview.rateValue,
      tooltip:
        /rate/i.test(preview.rateLabel) && /=/.test(preview.rateValue)
          ? ACTION_INFO_TOOLTIPS.fxRate
          : ACTION_INFO_TOOLTIPS.rate,
    })
  }
  if (preview.marketBreakdown) {
    rows.push(
      {
        id: "summary-collateral-apy",
        label: "Collateral APY",
        value: `${preview.marketBreakdown.collateral.symbol} · ${preview.marketBreakdown.collateral.apy}`,
        tooltip: ACTION_INFO_TOOLTIPS.collateralApy,
      },
      {
        id: "summary-borrow-apy",
        label: "Borrow APY",
        value: `${preview.marketBreakdown.borrow.symbol} · ${preview.marketBreakdown.borrow.apy}`,
        tooltip: ACTION_INFO_TOOLTIPS.borrowApy,
      },
    )
  }
  if (showMetrics) rows.push(...preview.metrics)
  // A "Costs" metric row already states the platform fee in its breakdown.
  if (showFee && !(showMetrics && hasCostsRow(preview.metrics)) && preview.platformFeeLabel) {
    rows.push({
      id: "summary-fee",
      label: "Avana Platform Fee",
      value: preview.platformFeeLabel,
      tooltip: ACTION_INFO_TOOLTIPS.fee,
    })
  }
  if (!preview.marketBreakdown && preview.marketValue) {
    rows.push({
      id: "summary-market",
      label: "Market",
      value: preview.marketValue,
      tooltip: ACTION_INFO_TOOLTIPS.market,
      priority: "detail",
    })
  }
  return rows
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
 * The summary rows of an action: the health-factor bar, the primary rows (the few facts the user decides on), then a
 * closed "Details" toggle holding the rows marked `priority: "detail"`.
 */
export function ActionMetricsBlock({ rows }: { rows: ActionMetricRow[] }) {
  const { t } = useTranslation()
  const [detailsOpen, setDetailsOpen] = useState(false)
  const detailsId = useId()
  if (rows.length === 0) return null

  const hfRow = rows.find((row) => isHealthFactorMetric(row.label, row.id))
  const hfValue = parseHealthFactorValue(hfRow?.after ?? hfRow?.value)
  const listedRows = rows.filter((row) => !isHealthFactorMetric(row.label, row.id))
  const primaryRows = listedRows.filter((row) => row.priority !== "detail")
  const detailRows = listedRows.filter((row) => row.priority === "detail")

  return (
    <div className="space-y-3" data-testid="action-metrics-block">
      {hfRow ? (
        <ActionCard className="p-4" data-testid="action-health-factor-card">
          <ActionHealthFactorBar value={hfValue} label={hfRow.label} />
        </ActionCard>
      ) : null}

      {listedRows.length > 0 ? (
        <ActionCard className="overflow-hidden">
          {primaryRows.length > 0 ? <MetricRows rows={primaryRows} /> : null}
          {detailRows.length > 0 ? (
            <div className={cn(primaryRows.length > 0 && "border-t border-background")}>
              <button
                type="button"
                className="flex w-full items-center justify-between gap-4 px-4 py-3 text-[14px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                aria-expanded={detailsOpen}
                aria-controls={detailsId}
                aria-label={detailsOpen ? t("Hide details") : t("Show details")}
                onClick={() => setDetailsOpen((open) => !open)}
                data-testid="action-metrics-details-toggle"
              >
                <span>{t("Details")}</span>
                <ChevronDown
                  className={cn("size-4 transition-transform duration-200", detailsOpen && "rotate-180")}
                  aria-hidden
                />
              </button>
              <div id={detailsId} hidden={!detailsOpen} className="border-t border-background">
                {detailsOpen ? <MetricRows rows={detailRows} /> : null}
              </div>
            </div>
          ) : null}
        </ActionCard>
      ) : null}
    </div>
  )
}
