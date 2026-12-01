"use client"

import type { ReactNode } from "react"
import { ArrowUpRight } from "@/app/components/icons"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useCurrency } from "@/app/lib/currency/use-currency"

/**
 * How a market's price reaches the protocol, as the contracts do it:
 * - LP collateral: Avana's LPOracle (immutable) reads both tokens' prices from Aave V4's oracle,
 *   takes their fair price (not the pool's own price), keeps it within the market's band, and values
 *   the LP position at it.
 * - Lend and debt assets: Aave V4's oracle, from the feed Aave governance set for the reserve.
 * Fields without a value are left out, never shown as placeholders.
 */
export type OracleConfiguration = {
  kind: "lp" | "asset"
  /** The priced token ("USDC"), or the LP pair label. */
  symbol: string
  oraclePriceUsd: number | null
  /** Unix seconds of the latest recorded oracle price. */
  oracleUpdatedAt: number | null
  /** Spot price, to compare with the oracle. */
  marketPriceUsd: number | null
  /** The contract the protocol reads the price from (LPOracle, or Aave V4's oracle). */
  priceSource: OracleLink | null
  /** The feeds behind the price: both tokens' feeds for LP collateral, the reserve's feed for an asset. */
  feeds: readonly OracleFeed[]
  /** Recorded oracle prices (oldest first) for the chart. */
  history?: readonly { t: number; v: number }[]
}

export type OracleLink = { label: string; href?: string | null }
export type OracleFeed = { pair: string; provider: string; href?: string | null }

const HELP = {
  oraclePrice: "The price the protocol uses for this market: collateral value, borrow limits and liquidations.",
  marketPrice: "The current market price, to compare with the oracle price.",
  lpSource:
    "Avana's LP oracle. It prices the LP collateral from the two token prices below. The contract is immutable: no one can change how it prices.",
  assetSource: "Aave V4's oracle. The protocol reads this asset's price from it.",
  lpFeeds: "Where the two token prices come from. Aave V4's oracle serves them from these feeds.",
  assetFeed: "The price feed Aave's oracle reads for this asset.",
  method:
    "The LP is valued at a fair price computed from the two token prices, not from the pool's own price, so trading in the pool cannot move it. The price is held within the market's band.",
  updated: "When the oracle price last changed.",
  lpGoverned:
    "The LP oracle has no settings anyone can change. The token feeds it reads are set by Aave governance.",
  assetGoverned: "Only Aave governance can change which feed prices this asset.",
} as const

function ago(seconds: number, nowMs: number): string {
  const diff = Math.max(0, Math.round(nowMs / 1000 - seconds))
  if (diff < 60) return "just now"
  if (diff < 3600) return `${Math.round(diff / 60)} mins ago`
  if (diff < 86_400) return `${Math.round(diff / 3600)} hours ago`
  return `${Math.round(diff / 86_400)} days ago`
}

function Label({ text, help }: { text: string; help: string }) {
  const { t } = useTranslation()
  return (
    <div className="flex items-center gap-1 text-[14px] font-normal text-muted-foreground">
      {t(text)}
      <ActionMetricHelp text={t(help)} topic={text} />
    </div>
  )
}

function LinkValue({ link }: { link: OracleLink }) {
  if (!link.href) return <span className="text-foreground">{link.label}</span>
  return (
    <a
      href={link.href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground"
    >
      {link.label}
      <ArrowUpRight className="size-3.5" aria-hidden />
    </a>
  )
}

function Field({ label, help, children }: { label: string; help: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label text={label} help={help} />
      <div className="text-[15px] text-foreground">{children}</div>
    </div>
  )
}

const CHART_W = 320
const CHART_H = 96

/** The recorded oracle prices as a line, with the range's high, low and dates. */
function OraclePriceChart({ points, format }: { points: readonly { t: number; v: number }[]; format: (v: number) => string }) {
  const { t } = useTranslation()
  const values = points.map((point) => point.v)
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || Math.abs(max) * 0.001 || 1
  const t0 = points[0].t
  const t1 = points[points.length - 1].t
  const x = (time: number) => (t1 === t0 ? 0 : ((time - t0) / (t1 - t0)) * CHART_W)
  const y = (value: number) => 6 + (1 - (value - min) / span) * (CHART_H - 12)
  const line = points.map((point, i) => `${i ? "L" : "M"}${x(point.t).toFixed(1)},${y(point.v).toFixed(1)}`).join(" ")
  const area = `${line} L${CHART_W},${CHART_H} L0,${CHART_H} Z`
  const date = (seconds: number) =>
    new Date(seconds * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric" })
  return (
    <figure className="mt-4" aria-label={t("Recorded oracle prices")} data-testid="oracle-price-chart">
      <div className="flex justify-between font-data text-[12px] text-muted-foreground">
        <span>{format(max)}</span>
      </div>
      <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} preserveAspectRatio="none" className="mt-1 h-24 w-full text-brand">
        <defs>
          <linearGradient id="oracle-area" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.18" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill="url(#oracle-area)" />
        <path d={line} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
      {/* A flat series has one price: the low would repeat the high's label. */}
      {format(min) !== format(max) ? (
        <div className="mt-1 flex justify-between font-data text-[12px] text-muted-foreground" suppressHydrationWarning>
          <span>{format(min)}</span>
        </div>
      ) : null}
      <div className="mt-1 flex justify-between text-[12px] text-muted-foreground" suppressHydrationWarning>
        <span>{date(t0)}</span>
        <span>{date(t1)}</span>
      </div>
    </figure>
  )
}

/**
 * Oracle Configuration: the oracle price with its recorded history and the market price, then how
 * that price reaches the protocol (source contract, feeds, method, last update, who governs it).
 */
export function OracleConfigurationSection({
  oracle,
  nowMs = Date.now(),
}: {
  oracle: OracleConfiguration
  /** Injected for deterministic rendering in tests. */
  nowMs?: number
}) {
  const { t } = useTranslation()
  const { price } = useCurrency()
  const lp = oracle.kind === "lp"
  const history = oracle.history ?? []

  return (
    <section aria-label={t("Oracle Configuration")} className="space-y-6" data-testid="oracle-configuration">
      <h2 className="text-[22px] font-medium leading-none tracking-[-0.01em] text-foreground md:text-[24px]">
        {t("Oracle Configuration")}
      </h2>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] lg:gap-8">
        <div className="min-w-0">
          <Label text="Oracle Price" help={HELP.oraclePrice} />
          <div className="mt-2 flex flex-wrap items-baseline gap-2 text-[22px] font-normal leading-none tracking-[-0.01em] text-foreground">
            <span>1 {oracle.symbol}</span>
            <span className="text-muted-foreground">=</span>
            <span className="font-data">{oracle.oraclePriceUsd != null ? price(oracle.oraclePriceUsd) : "—"}</span>
          </div>
          {history.length >= 2 ? <OraclePriceChart points={history} format={price} /> : null}

          {oracle.marketPriceUsd != null ? (
            <>
              <div className="my-5 border-t border-border" />
              <Label text="Market Price" help={HELP.marketPrice} />
              <div className="mt-2 flex items-baseline gap-2 text-[15px] text-foreground">
                <span>1 {oracle.symbol}</span>
                <span className="text-muted-foreground">=</span>
                <span className="font-data">{price(oracle.marketPriceUsd)}</span>
              </div>
            </>
          ) : null}
        </div>

        <div className="grid min-w-0 grid-cols-1 content-start gap-x-8 gap-y-6 rounded-radius-md border border-border bg-card p-5 sm:grid-cols-2">
          {oracle.priceSource ? (
            <Field label="Price source" help={lp ? HELP.lpSource : HELP.assetSource}>
              <LinkValue link={oracle.priceSource} />
            </Field>
          ) : null}
          {oracle.feeds.length > 0 ? (
            <Field label={lp ? "Token prices" : "Price feed"} help={lp ? HELP.lpFeeds : HELP.assetFeed}>
              <ul className="space-y-1">
                {oracle.feeds.map((feed) => (
                  <li key={feed.pair}>
                    {feed.href ? <LinkValue link={{ label: feed.pair, href: feed.href }} /> : feed.pair}
                    <span className="text-muted-foreground"> · {t(feed.provider)}</span>
                  </li>
                ))}
              </ul>
            </Field>
          ) : null}
          {lp ? (
            <Field label="Pricing method" help={HELP.method}>
              {t("Fair value from both token prices, held within the market's band")}
            </Field>
          ) : null}
          {oracle.oracleUpdatedAt != null ? (
            <Field label="Last update" help={HELP.updated}>
              <span className="inline-flex items-center gap-2" suppressHydrationWarning>
                <span aria-hidden className="size-2 rounded-full bg-success ring-4 ring-success/15" />
                {t(ago(oracle.oracleUpdatedAt, nowMs))}
              </span>
            </Field>
          ) : null}
          <Field label="Governed by" help={lp ? HELP.lpGoverned : HELP.assetGoverned}>
            {lp ? t("Immutable contract · token feeds by Aave governance") : t("Aave governance")}
          </Field>
        </div>
      </div>
    </section>
  )
}
