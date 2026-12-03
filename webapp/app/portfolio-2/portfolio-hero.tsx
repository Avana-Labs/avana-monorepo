"use client"

import Link from "next/link"
import { useCallback, useMemo, useState, type ReactNode } from "react"
import { useConvexAuth, useQuery } from "convex/react"
import { ChartRangeSelector } from "@/app/components/charts/chart-range-selector"
import { formatChartPointLabel } from "@/app/components/charts/format"
import type { ChartPoint, ChartRangeOption } from "@/app/components/charts/types"
import { HealthFactorPositionBar } from "@/app/components/action-page/action-health-factor-bar"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { CircleArrowOutDownRight, EnteringGeoFence, Repeat2 } from "@/app/components/icons"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { useAvanaIdentity } from "@/app/lib/avana-session/avana-sessions-provider"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatHealthFactor } from "@/app/lib/data/borrow-domain"
import { formatApy, formatPercent } from "@/app/lib/format"
import { healthFactorBand } from "@/app/lib/health/health-factor-bands"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useTransactAccess } from "@/app/lib/transact-access"
import { STAT_VALUE_CLASS, statValueSizeClass } from "@/app/lib/ui/stat-value-size"
import { api } from "@/convex/_generated/api"
import { cn } from "@/lib/utils"
import { COMBO_LINE_COLOR, PortfolioComboChart } from "./chart/portfolio-combo-chart"
import {
  rangeLine,
  rangeStart,
  todayNetValueChange,
  valueAt,
  type ComboLineId,
  type ComboSeries,
  type NetValueChange,
} from "./chart/combo-chart-model"
import { heroGreeting } from "./chart/hero-greeting"

const RETURN_HREF = "/portfolio-2"
const MASK = "••••"

function withReturn(href: string) {
  return `${href}${href.includes("?") ? "&" : "?"}return=${encodeURIComponent(RETURN_HREF)}`
}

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
}

function useDisplayName(): string | null {
  if (!hasConvexClient) return null
  return useDisplayNameWithConvex()
}

function useDisplayNameWithConvex(): string | null {
  const { isAuthenticated } = useConvexAuth()
  const { walletId } = useAvanaIdentity()
  const profile = useQuery(api.wallet.profiles.getMine, isAuthenticated && walletId ? {} : "skip") as
    | { preferences?: { name?: string } }
    | null
    | undefined
  return profile?.preferences?.name ?? null
}

/** "$462,552" with its cents muted, as on the mockup. */
function SplitAmount({ text }: { text: string }) {
  const match = /^(.*?)([.,]\d{2})$/.exec(text)
  if (!match) return <>{text}</>
  return (
    <>
      {match[1]}
      <span className="text-muted-foreground/60">{match[2]}</span>
    </>
  )
}

/** A readout figure in the old Portfolio's stat-card number style, stepping down as the text grows. */
function statValueClass(value: string, className?: string) {
  return cn("mt-2 truncate text-foreground", STAT_VALUE_CLASS, statValueSizeClass(value), className)
}

export function PortfolioHero({
  figures,
  history,
  historyPending = false,
}: {
  figures: PortfolioFigures
  history: ComboSeries
  /** The history is still loading; the chart draws today's figures meanwhile and fills in once it arrives. */
  historyPending?: boolean
}) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact } = useCurrency()
  const guest = useTransactAccess() === "guest"
  const displayName = useDisplayName()
  const [greetingNow] = useState(() => new Date())
  // A guest has no wallet, so the greeting never carries a name.
  const greeting = useMemo(() => heroGreeting(guest ? null : displayName, greetingNow, t), [displayName, greetingNow, guest, t])
  const [range, setRange] = useState<ChartRangeOption>("1M")
  const [visible, setVisible] = useState<Set<ComboLineId>>(
    () => new Set<ComboLineId>(["netValue", "supplied", "borrowed", "healthFactor"]),
  )
  const [scrubTime, setScrubTime] = useState<number | null>(null)
  const [nowMs] = useState(() => Date.now())

  // Every line runs across the chosen range and ends on today's live figure; a line with nothing recorded yet is
  // drawn flat at that figure, so the chart always draws (a new wallet on a chain has only Borrowed's daily debt).
  const series = useMemo<ComboSeries>(() => {
    const label = (time: number) => formatChartPointLabel(new Date(time).toISOString(), range)
    const start = rangeStart(range, nowMs, [history.netValue, history.supplied, history.borrowed, history.healthFactor])
    const line = (points: ChartPoint[], value: number | null) => rangeLine(points, value, range, start, nowMs, label)
    return {
      netValue: line(history.netValue, figures.netValueUsd),
      supplied: line(history.supplied, figures.suppliedUsd),
      borrowed: line(history.borrowed, figures.borrowedUsd),
      healthFactor: line(history.healthFactor, figures.lowestHealthFactor),
    }
  }, [figures, history, nowMs, range])

  const change = useMemo(
    () => todayNetValueChange(history.netValue, figures.netValueUsd, nowMs),
    [figures.netValueUsd, history.netValue, nowMs],
  )

  const toggle = useCallback((id: ComboLineId) => {
    setVisible((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const at = (id: ComboLineId, live: number | null) =>
    scrubTime != null && series[id].length >= 2 ? valueAt(series[id], scrubTime) : live
  const netValue = at("netValue", figures.netValueUsd) ?? 0
  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const netValueText = m(exact(netValue))

  const actions = [
    { id: "deposit", label: t("Deposit"), icon: EnteringGeoFence, href: withReturn(actionPagePath("lend", "deposit")) },
    {
      id: "borrow",
      label: t("Borrow"),
      icon: CircleArrowOutDownRight,
      href: withReturn(actionPagePath("borrow", "borrow")),
    },
    { id: "swap", label: t("Swap"), icon: Repeat2, href: withReturn("/swap") },
  ]

  const hfBand = healthFactorBand(at("healthFactor", figures.lowestHealthFactor))
  const hfValue = at("healthFactor", figures.lowestHealthFactor)
  const supplied = m(exact(at("supplied", figures.suppliedUsd) ?? 0))
  const borrowed = m(exact(at("borrowed", figures.borrowedUsd) ?? 0))
  const healthFactor = formatHealthFactor(hfValue)
  const available = m(exact(figures.availableToBorrowUsd))

  return (
    <section>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-[22px] font-medium leading-none tracking-[-0.01em] text-foreground md:text-[24px]">
            {greeting}
          </h1>
          <div
            className={cn("mt-3.5 truncate text-foreground", STAT_VALUE_CLASS, statValueSizeClass(netValueText))}
            data-testid="portfolio2-net-value"
          >
            {showDollarAmounts ? <SplitAmount text={netValueText} /> : MASK}
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-muted-foreground" data-testid="portfolio2-hero-change">
            {scrubTime != null ? (
              <span>{new Date(scrubTime).toLocaleDateString()}</span>
            ) : (
              <>
                {change ? <TodayChange change={change} amount={m(exact(Math.abs(change.amountUsd)))} label={t("Today")} /> : null}
                {change && figures.netApyPct != null ? (
                  <span aria-hidden className="size-[3px] shrink-0 rounded-full bg-muted-foreground/60" />
                ) : null}
                {figures.netApyPct != null ? (
                  <span>
                    {t("Net APY")} <span className="text-foreground">{formatApy(figures.netApyPct)}</span>
                  </span>
                ) : change ? null : (
                  <span>{t("Net value")}</span>
                )}
              </>
            )}
          </div>
        </div>
        <div role="group" aria-label={t("Quick actions")} className="flex gap-2">
          {actions.map(({ id, label, icon: Icon, href }) => (
            <Link
              key={id}
              href={href}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-background px-3.5 text-[13px] text-foreground transition-colors hover:bg-muted [&_svg]:size-3.5"
            >
              <Icon aria-hidden />
              {label}
            </Link>
          ))}
        </div>
      </div>

      <div className="mt-7" aria-busy={historyPending || undefined}>
        <PortfolioComboChart series={series} visible={visible} onScrubTime={setScrubTime} />
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <ChartRangeSelector activeRange={range} onRangeChange={setRange} />
        <span className="text-[12px] text-muted-foreground">{t("Tap a figure below to show or hide its line")}</span>
      </div>

      <div className="mt-[18px] grid grid-cols-2 border-y border-border md:grid-cols-4">
        <ReadoutFigure
          id="supplied"
          label={t("Supplied")}
          value={supplied}
          caption={figures.suppliedApyPct != null ? `${formatApy(figures.suppliedApyPct)} APY` : null}
          visible={visible.has("supplied")}
          onToggle={toggle}
        />
        <ReadoutFigure
          id="borrowed"
          label={t("Borrowed")}
          value={borrowed}
          caption={figures.borrowedCaption}
          visible={visible.has("borrowed")}
          onToggle={toggle}
        />
        <ReadoutFigure
          id="healthFactor"
          label={t("Lowest health factor")}
          value={healthFactor}
          valueClassName={hfValue != null ? hfBand.textClass : undefined}
          caption={
            hfValue != null ? (
              <>
                <HealthFactorPositionBar value={hfValue} heightClassName="h-1" className="my-2" />
                {figures.lowestHealthWhere}
              </>
            ) : (
              t("No debt")
            )
          }
          visible={visible.has("healthFactor")}
          onToggle={toggle}
          dashed
        />
        <div className="border-border px-4 py-4 md:border-l">
          <div className="text-[13px] text-muted-foreground">{t("Available to borrow")}</div>
          <div className={statValueClass(available)}>{available}</div>
          <div className="mt-2 text-[13px] text-muted-foreground">
            {figures.spokeCount === 1
              ? t("Across 1 Spoke")
              : t("Across {count} Spokes").replace("{count}", String(figures.spokeCount))}
          </div>
        </div>
      </div>
    </section>
  )
}

/** "▲ $1,284.55 (0.28%) Today": green up, red down, the amount unsigned beside its arrow. */
function TodayChange({ change, amount, label }: { change: NetValueChange; amount: string; label: string }) {
  const direction = change.amountUsd > 0 ? "up" : change.amountUsd < 0 ? "down" : "flat"
  const pct = change.pct != null ? ` (${formatPercent(Math.abs(change.pct))})` : ""
  return (
    <>
      <span
        className={cn(
          "font-data tabular-nums",
          direction === "up" ? "text-success" : direction === "down" ? "text-danger" : "text-muted-foreground",
        )}
        data-direction={direction}
      >
        {/* The arrow carries the sign on screen; a screen reader hears the signed amount instead. */}
        <span aria-hidden>
          {direction === "up" ? "▲ " : direction === "down" ? "▼ " : ""}
          {amount}
          {pct}
        </span>
        <span className="sr-only">
          {direction === "down" ? "−" : direction === "up" ? "+" : ""}
          {amount}
          {pct}
        </span>
      </span>
      <span>{label}</span>
    </>
  )
}

function ReadoutFigure({
  id,
  label,
  value,
  valueClassName,
  caption,
  visible,
  onToggle,
  dashed = false,
}: {
  id: ComboLineId
  label: string
  value: string
  valueClassName?: string
  caption: ReactNode
  visible: boolean
  onToggle: (id: ComboLineId) => void
  dashed?: boolean
}) {
  return (
    <button
      type="button"
      aria-pressed={visible}
      onClick={() => onToggle(id)}
      className={cn(
        "border-border px-4 py-4 text-left transition-colors hover:bg-muted/40 first:pl-0 md:border-l md:first:border-l-0",
        !visible && "opacity-55",
      )}
    >
      <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
        {dashed ? (
          <span className="h-0 w-3 border-t-2 border-dashed" style={{ borderColor: COMBO_LINE_COLOR[id] }} />
        ) : (
          <span className="size-2 rounded-full" style={{ backgroundColor: COMBO_LINE_COLOR[id] }} />
        )}
        {label}
      </div>
      <div className={statValueClass(value, valueClassName)}>{value}</div>
      {caption ? <div className="mt-2 text-[13px] text-muted-foreground">{caption}</div> : null}
    </button>
  )
}
