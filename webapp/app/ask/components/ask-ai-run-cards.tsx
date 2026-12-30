"use client"

import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { fixedDigits, formatDate, formatPercent } from "@/app/lib/format"
import { formatHealthFactor } from "@/app/lib/data/borrow-domain"
import { TokenIcon } from "@/app/components/token-icon"
import type { ActionMetricTone } from "@/app/lib/action-system/contracts"
import { RISKY_HEALTH_FACTOR } from "@/app/lib/health/health-factor-bands"
import type { AskAiRun } from "@/convex/lib/askAI/modeRun"
import type { AskAiAction, AskAiWidget } from "@/convex/lib/askAI/widgets"
import type { RiskLevel } from "@/convex/lib/askAI/positionContext"
import { isPriceChartWidget, LazyAskAIPriceChart } from "./ask-ai-price-chart-lazy"
import { AskAIFigureTable, AskAIFitTable } from "./ask-ai-fit-table"

const COPY = {
  positionRisk: "Position risk",
  borrowCapacity: "Borrow capacity",
  collateralBreakdown: "Collateral breakdown",
  liquidationBoundary: "Liquidation boundary",
  netCarry: "Net carry",
  feesVsInterest: "Fees vs interest per day",
  priceShockScenarios: "Price-shock scenarios",
  comparableLps: "Comparable LPs",
  suggestedActions: "Suggested actions",
  assumptions: "Assumptions",
  healthFactor: "Health factor",
  liquidationBuffer: "Liquidation buffer",
  currentLtv: "Current LTV",
  liqThreshold: "Liq. threshold",
  availableNow: "Available now",
  maxBorrow: "Max borrow",
  borrowableAtHf: "Borrowable @ HF",
  perDay: "Per day",
  sevenDay: "7-day",
  thirtyDay: "30-day",
  lpFees: "LP fees",
  interest: "Interest",
  asset: "Asset",
  weight: "Weight",
  value: "Value",
  feeApr: "7d fee APY",
  range: "Range",
  inRange: "in range",
  outOfRange: "out of range",
  pool: "Pool",
  borrow: "Borrow",
  netApy: "Net APY",
  safe: "Safe",
  nearLiquidation: "Near liq.",
  liquidated: "Liquidated",
  noLiquidationRisk: "No liquidation risk",
  liquidatesAt: "Liquidates at",
  rankedByNetApy: "ranked by net APY",
  source: "Source",
  feeWindow: "fee window",
  asOf: "as of",
  status: "Status",
} as const

/** The cards' labels, each translated in every locale. */
export const RUN_CARD_LABELS: readonly string[] = Object.values(COPY)

function toneFromRisk(level: RiskLevel): ActionMetricTone {
  return level === "critical" ? "danger" : level === "elevated" ? "warning" : "default"
}

export function AskAiRunCards({ run }: { run: AskAiRun }) {
  const { t } = useTranslation()
  const cur = useCurrency()

  const money = (value: number | null | undefined) => (value == null ? "—" : cur.exact(value))
  // Values already expressed as percentages (e.g. 65 → "65.00%").
  const pct = (value: number | null | undefined) => (value == null ? "—" : formatPercent(value))
  // Ratios (e.g. 0.4) shown as percentages.
  const ratioPct = (value: number | null | undefined) => (value == null ? "—" : formatPercent(value * 100))
  const hf = (value: number | null) => (value === null ? "∞" : formatHealthFactor(value))

  return (
    <div className="flex w-full min-w-0 flex-col gap-5" data-testid="ask-ai-run-cards" data-mode={run.mode}>
      {run.narrative ? <p className="text-sm text-foreground">{run.narrative}</p> : null}
      {run.widgets.map((widget, index) => {
        const body = <Widget widget={widget} t={t} money={money} pct={pct} ratioPct={ratioPct} hf={hf} />
        // The price chart has its own frame and the footnote none; a widget with nothing to show leaves no empty one.
        return (
          <div key={`${widget.type}-${index}`} className={widget.type === "price_chart" || widget.type === "assumptions" ? "contents" : FRAME}>
            {body}
          </div>
        )
      })}
      {run.actions.length > 0 ? (
        <div className={FRAME}>
          <ActionsCard actions={run.actions} t={t} hf={hf} />
        </div>
      ) : null}
    </div>
  )
}

type Fmt = {
  t: (key: string) => string
  money: (v: number | null | undefined) => string
  pct: (v: number | null | undefined) => string
  ratioPct: (v: number | null | undefined) => string
  hf: (v: number | null) => string
}

function Widget({ widget, ...fmt }: { widget: AskAiWidget } & Fmt) {
  const { t, money, pct, ratioPct, hf } = fmt
  if (isPriceChartWidget(widget)) return <LazyAskAIPriceChart widget={widget} />
  switch (widget.type) {
    case "risk_summary":
      return (
        <AskAIFigureTable
          title={t(COPY.positionRisk)}
          contentKey={JSON.stringify(["risk", widget.healthFactor, widget.bufferPct, widget.currentLtv, widget.riskLevel])}
          rows={[
            { id: "health-factor", label: t(COPY.healthFactor), values: [hf(widget.healthFactor)] },
            {
              id: "liquidation-buffer",
              label: t(COPY.liquidationBuffer),
              values: [<span className={TONE_TEXT[toneFromRisk(widget.riskLevel)]}>{pct(widget.bufferPct)}</span>],
            },
            { id: "current-ltv", label: t(COPY.currentLtv), values: [ratioPct(widget.currentLtv)] },
          ]}
        />
      )
    case "borrow_capacity": {
      const c = widget.capacity
      return (
        <AskAIFigureTable
          title={t(COPY.borrowCapacity)}
          contentKey={JSON.stringify(["capacity", c])}
          rows={[
            { id: "available-now", label: t(COPY.availableNow), values: [money(c.availableUsd)] },
            { id: "max-borrow", label: t(COPY.maxBorrow), values: [money(c.maxDebtUsd)] },
            ...c.atHfTargets.map((target) => ({
              id: `hf-target-${target.healthFactor}`,
              label: `${t(COPY.borrowableAtHf)} ${fixedDigits(target.healthFactor, 2)}`,
              values: [money(target.borrowableUsd)],
            })),
          ]}
        />
      )
    }
    case "collateral_breakdown":
      if (widget.legs.length === 0) return null
      return (
        <AskAIFitTable
          variant="prose"
          rightFigures={[0, 1, 2]}
          columns={[t(COPY.collateralBreakdown), t(COPY.weight), t(COPY.value), t(COPY.feeApr), t(COPY.range)]}
          contentKey={JSON.stringify(
            widget.legs.map((leg) => [leg.symbol, ratioPct(leg.weight), money(leg.valueUsd), pct(leg.feeApr7dPct), leg.inRange]),
          )}
          defaultFigure={1}
          rows={widget.legs.map((leg) => ({
            id: leg.symbol,
            name: (
              <span className="flex min-w-0 items-center gap-2">
                <TokenIcon symbol={leg.symbol} size="sm" />
                <span className="min-w-0 truncate" title={leg.symbol}>
                  {leg.symbol}
                </span>
              </span>
            ),
            figures: [
              ratioPct(leg.weight),
              money(leg.valueUsd),
              pct(leg.feeApr7dPct),
              leg.inRange == null ? "—" : (
                <span className={leg.inRange ? "text-success" : "text-danger"}>{leg.inRange ? t(COPY.inRange) : t(COPY.outOfRange)}</span>
              ),
            ],
          }))}
        />
      )
    case "liquidation_boundary": {
      const liq = widget.boundary.liquidationPriceShockPct
      return (
        <section aria-label={t(COPY.liquidationBoundary)} className="flex min-w-0 flex-col gap-2 text-sm">
          <div className="flex items-baseline justify-between gap-3 border-b border-border pb-2">
            <span className="min-w-0 truncate font-medium text-foreground">{t(COPY.liquidationBoundary)}</span>
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
              {liq == null ? t(COPY.noLiquidationRisk) : `${t(COPY.liquidatesAt)} ${formatPercent(liq)}`}
            </span>
          </div>
          <BoundaryChart points={widget.boundary.points} liquidationShockPct={liq} />
        </section>
      )
    }
    case "carry_summary": {
      const c = widget.carry
      if (c.netCarryPerDayUsd == null && c.projected7dUsd == null && c.projected30dUsd == null) return null
      const tone = c.netCarryPerDayUsd == null ? "default" : c.netCarryPerDayUsd >= 0 ? "default" : "danger"
      return (
        <AskAIFigureTable
          title={t(COPY.netCarry)}
          contentKey={JSON.stringify(["carry", c])}
          rows={[
            { id: "net-per-day", label: t(COPY.perDay), values: [<span className={TONE_TEXT[tone]}>{money(c.netCarryPerDayUsd)}</span>] },
            { id: "net-7-day", label: t(COPY.sevenDay), values: [money(c.projected7dUsd)] },
            { id: "net-30-day", label: t(COPY.thirtyDay), values: [money(c.projected30dUsd)] },
          ]}
        />
      )
    }
    case "fee_vs_interest":
      if (widget.feePerDayUsd == null && widget.interestPerDayUsd == null) return null
      return (
        <AskAIFigureTable
          title={t(COPY.feesVsInterest)}
          contentKey={JSON.stringify(["fees", widget.feePerDayUsd, widget.interestPerDayUsd])}
          rows={[
            { id: "lp-fees", label: t(COPY.lpFees), values: [money(widget.feePerDayUsd)] },
            { id: "interest", label: t(COPY.interest), values: [money(widget.interestPerDayUsd)] },
          ]}
        />
      )
    case "stress_tiles":
      return (
        <AskAIFigureTable
          title={t(COPY.priceShockScenarios)}
          columns={[t(COPY.healthFactor), t(COPY.status)]}
          contentKey={JSON.stringify(["stress", widget.presets])}
          rows={widget.presets.map((preset) => {
            const state = preset.liquidated ? "bad" : preset.healthFactor != null && preset.healthFactor < RISKY_HEALTH_FACTOR ? "warn" : "ok"
            return {
              id: String(preset.priceShockPct),
              testId: "ask-ai-stress-row",
              label: <span className="tabular-nums">{formatPercent(preset.priceShockPct)}</span>,
              values: [hf(preset.healthFactor), <StressState state={state} t={t} />],
            }
          })}
        />
      )
    case "comparable_lp":
      return (
        <AskAIFitTable
          variant="prose"
          numbered
          rightFigures={[0, 1, 2]}
          columns={[t(COPY.comparableLps), t(COPY.feeApr), t(COPY.borrow), t(COPY.netApy)]}
          contentKey={JSON.stringify(
            widget.rows.map((row) => [row.id, row.label, pct(row.feeApr7dPct), pct(row.borrowApyPct ?? 0), pct(row.netApyPct)]),
          )}
          defaultFigure={2}
          rows={widget.rows.map((row) => ({
            id: row.id,
            name: (
              <span className="block truncate" title={row.label}>
                {row.label}
              </span>
            ),
            figures: [pct(row.feeApr7dPct), pct(row.borrowApyPct ?? 0), pct(row.netApyPct)],
          }))}
        />
      )
    case "assumptions":
      return (
        <p className="min-w-0 break-words text-xs text-muted-foreground">
          {t(COPY.assumptions)} · {t(COPY.asOf)}{" "}
          {formatDate(new Date(widget.asOf), { dateStyle: "medium", timeStyle: "short" })} · {t(COPY.liqThreshold)}{" "}
          {formatPercent(widget.liquidationThresholdPct)} · {t(COPY.feeWindow)} {widget.feeWindowDays}d · {t(COPY.source)}:{" "}
          {widget.provenance}
        </p>
      )
    default:
      return null
  }
}

/** The frame every Ask AI card has. */
const FRAME = "w-full min-w-0 overflow-hidden rounded-radius-xl border border-border bg-background px-4 py-3 empty:hidden"

const TONE_TEXT: Record<ActionMetricTone, string> = {
  default: "",
  positive: "text-success",
  warning: "text-warning",
  danger: "text-danger",
}

function StressState({ state, t }: { state: "ok" | "warn" | "bad"; t: (k: string) => string }) {
  const label = state === "bad" ? COPY.liquidated : state === "warn" ? COPY.nearLiquidation : COPY.safe
  return <span className={state === "bad" ? "text-danger" : state === "warn" ? "text-warning" : "text-muted-foreground"}>{t(label)}</span>
}

function BoundaryChart({
  points,
  liquidationShockPct,
}: {
  points: { priceShockPct: number; healthFactor: number | null }[]
  liquidationShockPct: number | null
}) {
  const finite = points.filter((p): p is { priceShockPct: number; healthFactor: number } => p.healthFactor !== null)
  if (finite.length < 2) return <p className="text-xs text-muted-foreground">—</p>
  const W = 320
  const H = 84
  const shocks = finite.map((p) => p.priceShockPct)
  const hfs = finite.map((p) => p.healthFactor)
  const minShock = Math.min(...shocks)
  const maxShock = Math.max(...shocks)
  const minHf = Math.min(...hfs, 1)
  const maxHf = Math.max(...hfs, 1)
  const x = (s: number) => (maxShock === minShock ? 0 : ((s - maxShock) / (minShock - maxShock)) * W)
  const y = (h: number) => (maxHf === minHf ? H / 2 : H - ((h - minHf) / (maxHf - minHf)) * (H - 8) - 4)
  const line = finite.map((p) => `${x(p.priceShockPct).toFixed(1)},${y(p.healthFactor).toFixed(1)}`).join(" ")
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      height={H}
      role="img"
      aria-label="Health factor versus collateral price change"
    >
      <line x1={0} y1={y(1)} x2={W} y2={y(1)} className="stroke-danger" strokeDasharray="3 3" strokeWidth={1} />
      <polyline points={line} fill="none" className="stroke-accent-foreground" strokeWidth={1.25} />
      {liquidationShockPct != null && liquidationShockPct >= minShock && liquidationShockPct <= maxShock ? (
        <circle cx={x(liquidationShockPct)} cy={y(1)} r={3.5} className="fill-danger" />
      ) : null}
    </svg>
  )
}

function ActionsCard({
  actions,
  t,
  hf,
}: {
  actions: AskAiAction[]
  t: (k: string) => string
  hf: (v: number | null) => string
}) {
  return (
    <AskAIFitTable
      variant="prose"
      rightFigures={[0]}
      columns={[t(COPY.suggestedActions), t(COPY.healthFactor)]}
      contentKey={JSON.stringify(actions.map((action) => [action.id, action.label, action.resultingHealthFactor]))}
      rows={actions.map((action) => ({
        id: action.id,
        name: (
          <span className="flex min-w-0 flex-col">
            <span className="min-w-0 whitespace-normal">{action.label}</span>
            {action.rationale ? (
              <span className="min-w-0 whitespace-normal text-xs text-muted-foreground">
                {action.rationale}
              </span>
            ) : null}
          </span>
        ),
        figures: [action.resultingHealthFactor != null ? hf(action.resultingHealthFactor) : "—"],
      }))}
    />
  )
}
