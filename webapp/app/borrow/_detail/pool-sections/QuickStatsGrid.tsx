"use client"

import * as React from "react"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { resolveBorrowDetailMetricHelp } from "@/app/lib/borrow-detail/metric-help"
import { serverCompactUsd } from "@/app/lib/currency/format"
import { useCurrency } from "@/app/lib/currency/use-currency"
import type { QuickStatsProduct } from "@/app/lib/detail-page/live-quick-stats"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { formatTokenPrice } from "@/app/lib/prices/format"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { humanPairRate } from "@/app/lib/borrow-detail/formatters"
import { cn } from "@/lib/utils"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"

type QuickStatLike = {
  id: string
  label: string
  value: string
  tooltip?: string
  /** 0..100: a small progress bar under the value. */
  progressPct?: number
  /** The value is a copy key shown through t() (e.g. "No cap"). */
  translateValue?: boolean
  /** A rate's green "+X%" under it: what the collateral risk premium adds, as the market's table row shows it. */
  riskPremiumLabel?: string
}

type Props = {
  detail: { hero?: unknown; quickStats: QuickStatLike[] }
  /** Token represented by a price stat when the detail hero is a pair. */
  priceSymbol?: string
  /** Pair rate for pool details, expressed as the base token in quote-token units. */
  pricePair?: readonly [baseSymbol: string, quoteSymbol: string]
  product?: QuickStatsProduct
  className?: string
  hideRisk?: boolean
  /** Desktop column count for the main market stats grid (default 3). */
  columns?: 3 | 4
}

const RISK_STAT_IDS = new Set(["riskPremium", "maxLtv", "collateralFactor"])

function splitQuickStats(stats: QuickStatLike[]) {
  const market: QuickStatLike[] = []
  const risk: QuickStatLike[] = []

  for (const stat of stats) {
    if (RISK_STAT_IDS.has(stat.id)) {
      risk.push(stat)
    } else {
      market.push(stat)
    }
  }

  return { market, risk }
}

/**
 * The desktop column count that leaves the fewest gaps in the last row (Josue, 22 Dec: rows of 3, 3, 3 or 4, 4, 4):
 * 6 or 9 figures go in threes, 4 or 8 in fours, and a count neither divides takes whichever ends nearer full.
 */
export function evenColumns(count: number, preferred: 3 | 4 = 3): 3 | 4 {
  const gaps = (columns: number) => (columns - (count % columns)) % columns
  if (gaps(3) === gaps(4)) return preferred
  return gaps(4) < gaps(3) ? 4 : 3
}

function StatsGrid({ stats, columns = 3 }: { stats: QuickStatLike[]; columns?: 3 | 4 }) {
  const { ctx } = useCurrency()
  const { t } = useTranslation()
  if (stats.length === 0) return null
  const threes = evenColumns(stats.length, columns) === 3

  return (
    <div
      className={cn(
        "grid w-full grid-cols-2 gap-x-6 gap-y-6 md:gap-x-10",
        threes ? "sm:grid-cols-3" : "sm:grid-cols-4",
      )}
    >
      {stats.map((stat, index) => {
        const tooltip = stat.tooltip ?? resolveBorrowDetailMetricHelp(stat.label)

        return (
          <article
            key={stat.id}
            // A phone's two columns: an odd last figure takes the whole row, so no row ends on a gap.
            className={cn("min-w-0", stats.length % 2 === 1 && index === stats.length - 1 && "max-sm:col-span-2")}
          >
            <div className="flex items-center gap-1">
              <span className="text-[13px] font-normal leading-snug text-muted-foreground">
                {t(stat.label)}
              </span>
              {tooltip ? <ActionMetricHelp text={tooltip} topic={stat.label} /> : null}
            </div>
            <div className="mt-1.5 font-data text-[20px] font-normal leading-none tracking-[-0.01em] text-foreground md:text-[22px]">
              {stat.translateValue ? t(stat.value) : serverCompactUsd(stat.value, ctx)}
            </div>
            {stat.riskPremiumLabel ? (
              <div className="mt-1 font-data text-[13px] tabular-nums text-success rtl:text-right" data-testid="risk-premium-label">
                {stat.riskPremiumLabel}
              </div>
            ) : null}
            {stat.progressPct !== undefined ? (
              <div
                role="progressbar"
                aria-label={t(stat.label)}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(stat.progressPct)}
                className="mt-2 h-1 w-full max-w-[120px] overflow-hidden rounded-full bg-muted"
              >
                <div className="h-full rounded-full bg-foreground" style={{ width: `${stat.progressPct}%` }} />
              </div>
            ) : null}
          </article>
        )
      })}
    </div>
  )
}

/** Flat stat grid without the Key Statistics risk-exposure split (e.g. Market Rates). */
export function FlatStatsGrid({
  stats,
  className,
  columns = 3,
}: {
  stats: QuickStatLike[]
  className?: string
  columns?: 3 | 4
}) {
  if (stats.length === 0) return null
  return (
    <div className={cn(className)}>
      <StatsGrid stats={stats} columns={columns} />
    </div>
  )
}

function QuickStatsGridView({ detail, className, hideRisk = false, columns = 3 }: Omit<Props, "product">) {
  const { t } = useTranslation()
  const { market, risk } = splitQuickStats(detail.quickStats)

  return (
    <div className={cn("space-y-10", className)}>
      {market.length > 0 ? <StatsGrid stats={market} columns={columns} /> : null}
      {!hideRisk && risk.length > 0 ? (
        <section aria-label={t("Risk exposure")} className="space-y-5">
          <h2 className={SECTION_TITLE_CLASS}>
            {t("Risk exposure")}
          </h2>
          <StatsGrid stats={risk} columns={4} />
        </section>
      ) : null}
    </div>
  )
}

export function QuickStatsGrid(props: Props) {
  const priceFor = useCanonicalPriceFor()
  const { price: formatPrice } = useCurrency()
  const hero = props.detail.hero
  const heroSymbol =
    hero && typeof hero === "object" && "symbol" in hero && typeof hero.symbol === "string" ? hero.symbol : undefined
  const symbol = props.priceSymbol ?? heroSymbol
  const price = symbol ? priceFor(symbol) : undefined
  const [baseSymbol, quoteSymbol] = props.pricePair ?? []
  const basePrice = baseSymbol ? priceFor(baseSymbol) : undefined
  const quotePrice = quoteSymbol ? priceFor(quoteSymbol) : undefined
  // The pair price as people quote it: one unit of the dearer token in the cheaper one ("1 WBTC = 89,000.00 USDC").
  const pair = React.useMemo(
    () =>
      baseSymbol && quoteSymbol && basePrice !== undefined && quotePrice !== undefined
        ? humanPairRate(basePrice, quotePrice, baseSymbol, quoteSymbol)
        : null,
    [basePrice, baseSymbol, quotePrice, quoteSymbol],
  )
  const quickStats = React.useMemo(() => {
    if (pair) {
      const value = pair.label
      const tooltip =
        `${pair.label} (${formatPrice(pair.baseUsd)}) — the pair spot rate, ` +
        `P(${pair.base}) ÷ P(${pair.quote}) from the oracle, with the USD value of ${pair.base} shown in parentheses.`
      return props.detail.quickStats.map((stat) =>
        stat.id === "price" || stat.id === "oraclePrice" ? { ...stat, value, tooltip } : stat,
      )
    }
    if (price === undefined) return props.detail.quickStats
    return props.detail.quickStats.map((stat) =>
      stat.id === "price" ? { ...stat, value: formatTokenPrice(price) } : stat,
    )
  }, [pair, formatPrice, price, props.detail.quickStats])
  const detail = quickStats === props.detail.quickStats ? props.detail : { ...props.detail, quickStats }

  // The shared reactive price source keeps detail-page stats aligned with market tables as oracle
  // quotes arrive; all other preloaded stats remain untouched.
  return <QuickStatsGridView {...props} detail={detail} />
}
