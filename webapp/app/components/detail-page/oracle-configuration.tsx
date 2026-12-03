"use client"

import { Fragment, useState, type ReactNode } from "react"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { TokenIcon } from "@/app/components/token-icon"
import { AddressChip, aboutChipIconSrc } from "@/app/borrow/_detail/pool-sections/AboutCard"
import { Skeleton } from "@/components/ui/skeleton"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { LANGUAGE_HTML_LANG } from "@/app/lib/i18n/language-html-lang"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatRelativeTime } from "@/app/lib/detail-page/transaction-history"
import { STAT_VALUE_CLASS, statValueSizeClass } from "@/app/lib/ui/stat-value-size"
import { STAT_LABEL_CLASS, TABLE_CELL_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"

/**
 * How a market's price reaches the protocol, as the contracts do it:
 * - LP collateral: Avana's LPOracle (immutable) reads both tokens' prices from Aave V4's oracle,
 *   takes their fair price (not the pool's own price), keeps it within the market's band, and values
 *   the LP position at it.
 * - Lend and debt assets: Aave V4's oracle, from the feed Aave governance set for the reserve.
 * A value the deployment or the repo's records do not give shows "—", never a placeholder or a guess.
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
  oracleContract: OracleContract | null
  /** The feeds behind the price: both tokens' feeds for LP collateral, the reserve's feed for an asset. */
  feeds: readonly OracleFeed[]
  /** The feed's heartbeat in seconds, when known: a price older than this is stale. */
  heartbeatSeconds?: number | null
}

/**
 * The heartbeat assumed when the feed's own is unknown: a day, the longest Chainlink heartbeat on the listed feeds, so
 * a price is only called stale once every such feed would have updated.
 */
export const DEFAULT_FEED_HEARTBEAT_SECONDS = 24 * 60 * 60

/** True when the price at `updatedAt` (Unix seconds) is older than the feed's heartbeat at `nowMs`. */
export function isOraclePriceStale(
  updatedAt: number | null,
  nowMs: number,
  heartbeatSeconds: number | null | undefined = DEFAULT_FEED_HEARTBEAT_SECONDS,
): boolean {
  if (updatedAt == null || !Number.isFinite(nowMs)) return false
  const heartbeat = heartbeatSeconds != null && heartbeatSeconds > 0 ? heartbeatSeconds : DEFAULT_FEED_HEARTBEAT_SECONDS
  return nowMs / 1000 - updatedAt > heartbeat
}

export type OracleContract = { address: string; href?: string | null }

/** One price feed behind the oracle price. Every field after `provider` is optional: a missing one shows "—". */
export type OracleFeed = {
  /** The feed's pair, as the feed names it ("ETH / USD"). */
  pair: string
  provider: string
  /** The token the feed prices ("WETH"), for its icon. */
  token?: string
  /** The feed contract the oracle reads (a Chainlink feed's proxy). */
  address?: string | null
  /** That contract on the network's explorer; null on a network without one. */
  href?: string | null
  heartbeatSeconds?: number | null
  /** The price move, in basis points, that makes the feed update before its heartbeat. */
  deviationBps?: number | null
  decimals?: number | null
  /** Unix seconds of the feed's latest round (`latestRoundData`). */
  updatedAt?: number | null
}

const HELP = {
  oraclePrice: "The price the protocol uses for this market: collateral value, borrow limits and liquidations.",
  marketPrice: "The current market price, to compare with the oracle price.",
  lpSource:
    "Avana's LP oracle. It prices the LP collateral at a fair value from its two token prices, so trading in the pool cannot move it. The contract is immutable: no one can change how it prices.",
  assetSource: "Aave V4's oracle. The protocol reads this asset's price from it.",
  provider: "Who runs the price feed Aave's oracle reads for this asset.",
  feed: "The feed that prices this token in USD.",
  feedAddress: "The feed's contract. Copy it or open it in the explorer.",
  heartbeat: "The longest the feed goes without an update. A price older than this is stale.",
  deviation: "How far the price must move for the feed to update before its heartbeat.",
  decimals: "The number of decimals in the feed's answer.",
  lastUpdate: "When the feed last published a price.",
} as const

/** Providers with a logo in the asset icons. */
const PROVIDER_ICON: Record<string, string> = { Chainlink: "CHAINLINK" }

const DASH = "—"

/** The grid's cells: one column on a phone, two from `sm`; both columns hold a cell on every row. */
const GRID_CLASS =
  "grid min-w-0 grid-cols-1 gap-x-8 gap-y-6 rounded-radius-md border border-border bg-card p-5 sm:grid-cols-2"

/** A detail's text: the Portfolio 2 list text (13px), wrapping inside its cell. */
const VALUE_CLASS = cn(TABLE_CELL_CLASS, "block min-w-0 break-words")

function Cell({ label, help, children }: { label: string; help: string; children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className="min-w-0" data-testid="oracle-cell" data-label={label}>
      <div className={cn("flex min-h-4 items-center gap-1", STAT_LABEL_CLASS)}>
        {t(label)}
        <ActionMetricHelp text={help} topic={label} />
      </div>
      <div className="mt-1.5 min-w-0">{children}</div>
    </div>
  )
}

/** A detail's value, a bar of its line's height while the oracle loads, or "—" when there is none. */
function Value({ loading, children }: { loading: boolean; children: ReactNode }) {
  if (loading) {
    return (
      <div className={cn(VALUE_CLASS, "flex h-[18px] items-center")}>
        <Skeleton className="h-3 w-20 rounded-xs" />
      </div>
    )
  }
  return <div className={VALUE_CLASS}>{children ?? DASH}</div>
}

/** An address: the About card's chip (short address, copy, explorer link), or "—". */
function AddressValue({ address, href, loading }: { address?: string | null; href?: string | null; loading: boolean }) {
  const mode = useNetworkMode()
  if (loading) return <Skeleton className="h-8 w-40 rounded-full" />
  if (!address) return <div className={VALUE_CLASS}>{DASH}</div>
  return (
    <div className="relative flex min-w-0 flex-wrap">
      <AddressChip
        address={address}
        explorerHref={href ?? null}
        iconSrc={aboutChipIconSrc(href ?? null, mode, address)}
        testId="oracle-address-chip"
      />
    </div>
  )
}

function ProviderValue({ provider }: { provider: string }) {
  const { t } = useTranslation()
  const icon = PROVIDER_ICON[provider]
  return (
    <span className="inline-flex items-center gap-1.5">
      {icon ? (
        <span aria-hidden className="inline-flex">
          <TokenIcon symbol={icon} size="xs" />
        </span>
      ) : null}
      {t(provider)}
    </span>
  )
}

/** A price: the figure on one line at the stat size, then "per {pair}" under it in the muted stat label. */
function PriceFigure({ value, unit, loading }: { value: number | null; unit: string; loading: boolean }) {
  const { t } = useTranslation()
  const { price } = useCurrency()
  const text = value != null ? price(value) : DASH
  return (
    <>
      <div
        className={cn("truncate whitespace-nowrap text-foreground", STAT_VALUE_CLASS, statValueSizeClass(loading ? "" : text))}
        title={loading ? undefined : text}
      >
        {loading ? <Skeleton className="inline-block h-[1em] w-24 rounded-xs align-middle" /> : text}
      </div>
      <div className={cn("mt-1.5 break-words leading-4", STAT_LABEL_CLASS)}>
        {t("per {pair}").replace("{pair}", unit)}
      </div>
    </>
  )
}

/** "24 hours", "20 minutes", "45 seconds", in the page's language. */
function formatDuration(seconds: number, locale: string): string {
  const unit = seconds % 3600 === 0 ? "hour" : seconds % 60 === 0 ? "minute" : "second"
  const amount = unit === "hour" ? seconds / 3600 : unit === "minute" ? seconds / 60 : seconds
  return new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "long" }).format(amount)
}

/** Basis points as a percent: 25 → "0.25%". */
function formatBps(bps: number, locale: string): string {
  return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 2 }).format(bps / 10_000)
}

/**
 * Counts how often `signal` changed since mount (the "previous value" pattern: state set during
 * render, no effect), so a new oracle read can replay the dot's pulse.
 */
function useChangeCount(signal: string): number {
  const [seen, setSeen] = useState(signal)
  const [count, setCount] = useState(0)
  if (seen !== signal) {
    setSeen(signal)
    setCount(count + 1)
  }
  return count
}

/**
 * The live dot: a soft ring pings while the oracle price is read live, and a stronger ring
 * plays once each time a new price arrives. No animation under prefers-reduced-motion.
 */
function LiveDot({ pulse }: { pulse: number }) {
  return (
    <span className="relative flex size-2 shrink-0" aria-hidden data-testid="oracle-live-dot" data-pulse={pulse}>
      <span className="absolute inline-flex size-full rounded-full bg-success/40 motion-safe:animate-[ping_2s_cubic-bezier(0,0,0.2,1)_infinite] motion-reduce:hidden" />
      {pulse > 0 ? (
        <span
          key={pulse}
          className="absolute inline-flex size-full rounded-full bg-success/70 motion-safe:animate-[ping_0.9s_cubic-bezier(0,0,0.2,1)_1_forwards] motion-reduce:hidden"
        />
      ) : null}
      <span className="relative inline-flex size-2 rounded-full bg-success" />
    </span>
  )
}

/**
 * Oracle Configuration: one card whose two-column grid holds the oracle and market prices, the contract the protocol
 * reads and the feeds' providers, then each feed's pair, address, heartbeat, deviation threshold, decimals and last
 * update. Every cell keeps its place while the oracle loads (a bar where the value goes) and once loaded, so the
 * section's height holds; a value without a source shows "—".
 */
export function OracleConfigurationSection({
  oracle,
  nowMs = Date.now(),
  loading = false,
}: {
  oracle: OracleConfiguration
  /** "Now" the age is measured from (the chain's clock: `useChainNowMs`); injected in tests. */
  nowMs?: number
  /** The oracle is still being read: every value shows a bar of its height. */
  loading?: boolean
}) {
  const { t, language } = useTranslation()
  const locale = LANGUAGE_HTML_LANG[language] ?? "en"
  const lp = oracle.kind === "lp"
  const pulse = useChangeCount(`${oracle.oraclePriceUsd ?? ""}:${oracle.oracleUpdatedAt ?? ""}`)
  // An LP's price comes from its two token feeds: the Provider cell lists their sources, one per line.
  const providers = [...new Set(oracle.feeds.map((feed) => feed.provider))]
  const stale = isOraclePriceStale(oracle.oracleUpdatedAt, nowMs, oracle.heartbeatSeconds)
  const ageOf = (seconds: number) => formatRelativeTime(new Date(seconds * 1000).toISOString(), language, nowMs)

  return (
    <section aria-label={t("Oracle Configuration")} className="space-y-6" data-testid="oracle-configuration">
      <h2 className="text-[22px] font-medium leading-none tracking-[-0.01em] text-foreground md:text-[24px]">
        {t("Oracle Configuration")}
      </h2>

      <div className={GRID_CLASS} data-testid="oracle-grid" aria-busy={loading || undefined}>
        <Cell label="Oracle Price" help={HELP.oraclePrice}>
          <PriceFigure value={oracle.oraclePriceUsd} unit={oracle.symbol} loading={loading} />
          {/* The line is kept when there is no read time, so the row does not change height when one arrives. */}
          <div
            className={cn("mt-2 flex min-h-4 items-center gap-2 leading-4", STAT_LABEL_CLASS, stale && "text-warning")}
            data-stale={stale || undefined}
          >
            {loading ? (
              <Skeleton className="h-3 w-28 rounded-xs" />
            ) : oracle.oracleUpdatedAt != null ? (
              <>
                {stale ? (
                  <span className="inline-flex size-2 shrink-0 rounded-full bg-warning" aria-hidden />
                ) : (
                  <LiveDot pulse={pulse} />
                )}
                <span suppressHydrationWarning>
                  {(stale ? t("Stale price · last updated {age}") : t("Last price {age}")).replace(
                    "{age}",
                    ageOf(oracle.oracleUpdatedAt),
                  )}
                </span>
              </>
            ) : null}
          </div>
        </Cell>
        <Cell label="Market Price" help={HELP.marketPrice}>
          <PriceFigure value={oracle.marketPriceUsd} unit={oracle.symbol} loading={loading} />
        </Cell>

        <Cell label="Oracle Contract" help={lp ? HELP.lpSource : HELP.assetSource}>
          <AddressValue address={oracle.oracleContract?.address} href={oracle.oracleContract?.href} loading={loading} />
        </Cell>
        <Cell label="Provider" help={HELP.provider}>
          <Value loading={loading}>
            {providers.length > 0 ? (
              // One source per line, so two never wrap into "Fixed $1 price / · Chainlink".
              <span className="flex flex-col items-start gap-1">
                {providers.map((provider) => (
                  <span key={provider} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <ProviderValue provider={provider} />
                  </span>
                ))}
              </span>
            ) : null}
          </Value>
        </Cell>

        {oracle.feeds.map((feed, index) => (
          <Fragment key={`${feed.pair}:${index}`}>
            <div aria-hidden className="col-span-full border-t border-border" />
            <Cell label="Price Feed" help={HELP.feed}>
              <span className={cn(VALUE_CLASS, "inline-flex items-center gap-1.5")} data-testid="oracle-feed-pair">
                {feed.token ? (
                  <span aria-hidden className="inline-flex shrink-0">
                    <TokenIcon symbol={feed.token} size="xs" />
                  </span>
                ) : null}
                <span className="min-w-0 break-words">{feed.pair}</span>
              </span>
            </Cell>
            <Cell label="Feed Address" help={HELP.feedAddress}>
              <AddressValue address={feed.address} href={feed.href} loading={loading} />
            </Cell>
            <Cell label="Heartbeat" help={HELP.heartbeat}>
              <Value loading={loading}>
                {feed.heartbeatSeconds != null && feed.heartbeatSeconds > 0
                  ? formatDuration(feed.heartbeatSeconds, locale)
                  : null}
              </Value>
            </Cell>
            <Cell label="Deviation Threshold" help={HELP.deviation}>
              <Value loading={loading}>
                {feed.deviationBps != null && feed.deviationBps > 0 ? formatBps(feed.deviationBps, locale) : null}
              </Value>
            </Cell>
            <Cell label="Decimals" help={HELP.decimals}>
              <Value loading={loading}>{feed.decimals != null ? String(feed.decimals) : null}</Value>
            </Cell>
            <Cell label="Last Update" help={HELP.lastUpdate}>
              <Value loading={loading}>
                {feed.updatedAt != null ? <span suppressHydrationWarning>{ageOf(feed.updatedAt)}</span> : null}
              </Value>
            </Cell>
          </Fragment>
        ))}
      </div>
    </section>
  )
}
