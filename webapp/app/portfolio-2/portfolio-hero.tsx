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
import { formatAskAIGreeting } from "@/app/lib/ask-ai/greeting"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatHealthFactor } from "@/app/lib/data/borrow-domain"
import { formatApy } from "@/app/lib/format"
import { healthFactorBand } from "@/app/lib/health/health-factor-bands"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useTransactAccess } from "@/app/lib/transact-access"
import { api } from "@/convex/_generated/api"
import { cn } from "@/lib/utils"
import { COMBO_LINE_COLOR, PortfolioComboChart } from "./chart/portfolio-combo-chart"
import { pointsInRange, valueAt, type ComboLineId, type ComboSeries } from "./chart/combo-chart-model"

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

export function PortfolioHero({
  figures,
  history,
  historyPending = false,
}: {
  figures: PortfolioFigures
  history: ComboSeries
  /** The history is still loading: the chart's space stays empty instead of saying there is none. */
  historyPending?: boolean
}) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact } = useCurrency()
  const guest = useTransactAccess() === "guest"
  const displayName = useDisplayName()
  const [greetingNow] = useState(() => new Date())
  const greeting = useMemo(
    () => formatAskAIGreeting(displayName, greetingNow, { guest }),
    [displayName, greetingNow, guest],
  )
  const [range, setRange] = useState<ChartRangeOption>("1M")
  const [visible, setVisible] = useState<Set<ComboLineId>>(
    () => new Set<ComboLineId>(["netValue", "supplied", "borrowed", "healthFactor"]),
  )
  const [scrubTime, setScrubTime] = useState<number | null>(null)
  const [nowMs] = useState(() => Date.now())

  // Every line ends on today's live figure, so a line with history meets the readout's number.
  const series = useMemo<ComboSeries>(() => {
    const today = (value: number | null): ChartPoint[] =>
      value == null || !Number.isFinite(value) ? [] : [{ time: nowMs, value, label: formatChartPointLabel(new Date(nowMs).toISOString(), range) }]
    const withToday = (points: ChartPoint[], value: number | null) =>
      points.length > 0 ? [...pointsInRange(points, range, nowMs), ...today(value)] : []
    return {
      netValue: withToday(history.netValue, figures.netValueUsd),
      supplied: withToday(history.supplied, figures.suppliedUsd),
      borrowed: withToday(history.borrowed, figures.borrowedUsd),
      healthFactor: withToday(history.healthFactor, figures.lowestHealthFactor),
    }
  }, [figures, history, nowMs, range])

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
  const withHistory = (["netValue", "supplied", "borrowed", "healthFactor"] as const).filter((id) => series[id].length >= 2)
  const missing = (["netValue", "supplied", "healthFactor"] as const).filter((id) => series[id].length < 2)
  const lineName: Record<ComboLineId, string> = {
    netValue: t("Net value"),
    supplied: t("Supplied"),
    borrowed: t("Borrowed"),
    healthFactor: t("health factor"),
  }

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

  return (
    <section>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-[22px] font-medium leading-none tracking-[-0.01em] text-foreground md:text-[24px]">
            {greeting}
          </h1>
          <div className="mt-4 font-data text-[34px] leading-none tracking-[-0.02em] text-foreground md:text-[40px]">
            {showDollarAmounts ? <SplitAmount text={exact(netValue)} /> : MASK}
          </div>
          <div className="mt-2 text-[13px] text-muted-foreground">
            {scrubTime != null ? (
              <span>{new Date(scrubTime).toLocaleDateString()}</span>
            ) : figures.netApyPct != null ? (
              <span>
                {t("Net APY")} <span className="text-foreground">{formatApy(figures.netApyPct)}</span>
              </span>
            ) : (
              <span>{t("Net value")}</span>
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

      <div className="mt-8">
        {withHistory.length > 0 ? (
          <PortfolioComboChart series={series} visible={visible} onScrubTime={setScrubTime} />
        ) : historyPending ? (
          <div aria-busy="true" className="h-[120px] rounded-radius-md border border-dashed border-border" data-testid="portfolio2-history-pending" />
        ) : (
          <div className="grid h-[120px] place-items-center rounded-radius-md border border-dashed border-border text-[13px] text-muted-foreground">
            {t("History appears here once your positions have a few days of activity.")}
          </div>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <ChartRangeSelector activeRange={range} onRangeChange={setRange} />
        <span className="text-[12px] text-muted-foreground">{t("Tap a figure below to show or hide its line")}</span>
      </div>
      {missing.length > 0 && withHistory.length > 0 ? (
        <p className="mt-2 text-[12px] text-muted-foreground" data-testid="portfolio2-history-note">
          {t("No history recorded yet for: {lines}. Those lines appear once it is.").replace(
            "{lines}",
            missing.map((id) => lineName[id]).join(", "),
          )}
        </p>
      ) : null}

      <div className="mt-6 grid grid-cols-2 border-y border-border md:grid-cols-4">
        <ReadoutFigure
          id="supplied"
          label={t("Supplied")}
          value={m(exact(at("supplied", figures.suppliedUsd) ?? 0))}
          caption={figures.suppliedApyPct != null ? `${formatApy(figures.suppliedApyPct)} APY` : null}
          visible={visible.has("supplied")}
          onToggle={toggle}
        />
        <ReadoutFigure
          id="borrowed"
          label={t("Borrowed")}
          value={m(exact(at("borrowed", figures.borrowedUsd) ?? 0))}
          caption={figures.borrowedCaption}
          visible={visible.has("borrowed")}
          onToggle={toggle}
        />
        <ReadoutFigure
          id="healthFactor"
          label={t("Lowest health factor")}
          value={formatHealthFactor(hfValue)}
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
          <div className="mt-2 font-data text-[22px] leading-none text-foreground">
            {m(exact(figures.availableToBorrowUsd))}
          </div>
          <div className="mt-2 text-[13px] text-muted-foreground">
            {t("Across {count} Spokes").replace("{count}", String(figures.spokeCount))}
          </div>
        </div>
      </div>
    </section>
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
      <div className={cn("mt-2 font-data text-[22px] leading-none text-foreground", valueClassName)}>{value}</div>
      {caption ? <div className="mt-2 text-[13px] text-muted-foreground">{caption}</div> : null}
    </button>
  )
}
