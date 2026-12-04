"use client"

import { Fragment, useState, type ReactNode } from "react"
import { ArrowUpRight } from "@/app/components/icons"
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
// The 13px list text and 12px caption: the size this layout was drawn at (the table cell class is now the list pages'
// 15px), so it matches the page's other detail tables (lib/ui/detail-table.ts).
import { LIST_CAPTION_CLASS, LIST_TEXT_CLASS, SECTION_TITLE_CLASS, STAT_LABEL_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"

/**
 * How a market's price reaches the protocol, as the contracts do it:
 * - LP collateral: Avana's LPOracle (immutable) reads both tokens' prices from Aave V4's oracle,
 *   takes their fair price (not the pool's own price), keeps it within the market's band, and values
 *   the LP position at it.
 * - Lend and debt assets: Aave V4's oracle, from the feed Aave governance set for the reserve.
 * Every value comes from the deployment or the repo's records; where a feed has no such value, its cell says what
 * the source is instead (a fixed price, a value not kept on chain, the Sandbox's own market price).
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
  /** The market's side the feeds price: LP collateral, a loan (debt) asset or a supplied asset. */
  role?: { kind: "collateral" | "loan" | "supply"; asset: string }
  // The fields below are filled by the data layer for richer layouts; this two-column layout does not draw them.
  /** A Loop market's debt leg: the feed of the asset its loops borrow. */
  loan?: { asset: string; feeds: readonly OracleFeed[] }
  /** The Sandbox's simulated oracle: no contract, creation or administration of its own. */
  sandbox?: boolean
  /** Chain mode: the oracle contract on the explorer, where its creation transaction is listed. */
  createdHref?: string | null
  /** Chain mode: the oracle's events on the explorer, where each `UpdateReserveSource` dates a feed. */
  sourceHref?: string | null
  /** Who can change the price source: the holder of the Spoke's price-source role, from the deployment. */
  admin?: { label: string; address: string | null; href: string | null } | null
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

/** One price source behind the oracle price. */
export type OracleFeed = {
  /** The feed's pair, as the feed names it ("ETH / USD"). */
  pair: string
  provider: string
  /**
   * What the source is: a price feed with rounds, a fixed price (GHO's $1), or the Sandbox's own market price for a
   * token the repo records no feed for. Defaults to a price feed.
   */
  source?: "feed" | "fixed" | "sandbox"
  /** The token the feed prices ("WETH"). */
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
  /** The feed's latest answer in USD. */
  priceUsd?: number | null
}

const HELP = {
  oraclePrice: "The price the protocol uses for this market: collateral value, borrow limits and liquidations.",
  lpSource:
    "Avana's LP oracle. It prices the LP collateral at a fair value from its two token prices, so trading in the pool cannot move it. The contract is immutable: no one can change how it prices.",
  assetSource: "Aave V4's oracle. The protocol reads this asset's price from it.",
} as const

const EXPLAIN = {
  lp: "Avana's LP oracle values one LP token at a fair price from the two token prices below, not the pool's own price, and keeps it within the market's band.",
  asset: "Aave V4's oracle reads this asset's price from the source below, which Aave governance sets.",
} as const

/** Providers with a logo in the asset icons. */
const PROVIDER_ICON: Record<string, string> = { Chainlink: "CHAINLINK", Aave: "AAVE" }

/** The group row above a market's feeds: the role its price plays. */
const ROLE_LABEL = {
  collateral: "Collateral · {asset}",
  loan: "Loan · {asset}",
  supply: "Supply · {asset}",
} as const

/** A table cell's text: the Portfolio 2 list text, on one line. */
const CELL_CLASS = cn(LIST_TEXT_CLASS, "h-8 truncate px-2 align-middle")
const HEAD_CLASS = cn(STAT_LABEL_CLASS, "h-8 truncate border-b border-border/60 px-2 text-left align-middle font-normal")

function Label({ text, help }: { text: string; help: string }) {
  const { t } = useTranslation()
  return (
    <div className={cn("flex min-h-4 items-center gap-1", STAT_LABEL_CLASS)}>
      {t(text)}
      <ActionMetricHelp text={help} topic={text} />
    </div>
  )
}

/** A price: the figure on one line at the stat size, then "per {pair}" under it in the muted stat label. */
function PriceFigure({ value, unit, loading }: { value: number | null; unit: string; loading: boolean }) {
  const { t } = useTranslation()
  const { price } = useCurrency()
  const text = value != null ? price(value) : ""
  return (
    <>
      <div
        className={cn(
          "mt-2 truncate whitespace-nowrap text-foreground",
          STAT_VALUE_CLASS,
          statValueSizeClass(loading ? "" : text),
        )}
        title={loading ? undefined : text}
      >
        {loading ? (
          <Skeleton className="inline-block h-[1em] w-24 rounded-xs align-middle" />
        ) : value != null ? (
          text
        ) : (
          t("Not read yet")
        )}
      </div>
      <div className={cn("mt-1.5 break-words leading-4", STAT_LABEL_CLASS)}>
        {t("per {pair}").replace("{pair}", unit)}
      </div>
    </>
  )
}

/** "24h", "20m", in the page's language. */
function formatDuration(seconds: number, locale: string): string {
  const unit = seconds % 3600 === 0 ? "hour" : seconds % 60 === 0 ? "minute" : "second"
  const amount = unit === "hour" ? seconds / 3600 : unit === "minute" ? seconds / 60 : seconds
  return new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "narrow" }).format(amount)
}

/** Basis points as a percent: 25 → "0.25%". */
function formatBps(bps: number, locale: string): string {
  return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 2 }).format(bps / 10_000)
}

function ProviderValue({ provider }: { provider: string }) {
  const { t } = useTranslation()
  const icon = PROVIDER_ICON[provider]
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <span aria-hidden className="inline-flex shrink-0">
        {icon ? (
          <TokenIcon symbol={icon} size="xs" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- the small local Avana mark at a fixed box
          <img src="/avana-icon-32.png" alt="" width={16} height={16} className="size-4 rounded-full" />
        )}
      </span>
      <span className="truncate">{t(provider)}</span>
    </span>
  )
}

/** The feed's name, linked to its contract on the explorer when it has one. */
function FeedName({ feed }: { feed: OracleFeed }) {
  if (feed.address && feed.href) {
    return (
      <a
        href={feed.href}
        target="_blank"
        rel="noopener noreferrer"
        title={feed.address}
        className="inline-flex max-w-full items-center gap-1 text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground"
        data-testid="oracle-feed-link"
      >
        <span className="truncate">{feed.pair}</span>
        <ArrowUpRight className="size-3 shrink-0" aria-hidden />
      </a>
    )
  }
  return (
    <span className="truncate" title={feed.address ?? undefined}>
      {feed.pair}
    </span>
  )
}

type Row = { feed: OracleFeed; provider: string; cadence: string; latest: string }

/**
 * The feed table: Feed | Provider | Heartbeat / Deviation | Latest price, grouped under the market's side, with
 * the age of the latest price and who reported it under it. From `sm` a table in 32px rows; on a phone each feed is a
 * stacked block, its name then its values in pairs.
 */
function FeedTable({ oracle, nowMs, loading }: { oracle: OracleConfiguration; nowMs: number; loading: boolean }) {
  const { t, language } = useTranslation()
  const { price } = useCurrency()
  const locale = LANGUAGE_HTML_LANG[language] ?? "en"
  const rows: Row[] = oracle.feeds.map((feed) => {
    const source = feed.source ?? "feed"
    const cadence =
      source === "fixed"
        ? t("Fixed 1:1")
        : source === "sandbox"
          ? t("Not on chain")
          : [
              feed.heartbeatSeconds != null && feed.heartbeatSeconds > 0 ? formatDuration(feed.heartbeatSeconds, locale) : null,
              feed.deviationBps != null && feed.deviationBps > 0 ? formatBps(feed.deviationBps, locale) : null,
            ]
              .filter((part): part is string => part !== null)
              .join(" / ") || t("Not on chain")
    return {
      feed,
      provider: feed.provider,
      cadence,
      latest: feed.priceUsd != null && feed.priceUsd > 0 ? price(feed.priceUsd) : t("Not read yet"),
    }
  })
  const group = oracle.role ? t(ROLE_LABEL[oracle.role.kind]).replace("{asset}", oracle.role.asset) : null
  const reporters = [...new Set(rows.map((row) => t(row.provider)))].join(", ")
  const footer =
    oracle.oracleUpdatedAt != null
      ? t("Last updated {age} · Reported by {provider}")
          .replace("{age}", formatRelativeTime(new Date(oracle.oracleUpdatedAt * 1000).toISOString(), language, nowMs))
          .replace("{provider}", reporters)
      : t("Reported by {provider}").replace("{provider}", reporters)
  const bar = <Skeleton className="h-3 w-16 rounded-xs" />
  const cell = (value: ReactNode) => (loading ? bar : value)

  return (
    <div className="min-w-0" data-testid="oracle-feed-table" aria-busy={loading || undefined}>
      <table className="hidden w-full table-fixed border-separate border-spacing-0 sm:table">
        <colgroup>
          <col className="w-[32%]" />
          <col className="w-[26%]" />
          <col className="w-[22%]" />
          <col className="w-[20%]" />
        </colgroup>
        <thead>
          <tr>
            <th className={cn(HEAD_CLASS, "pl-0")}>{t("Feed")}</th>
            <th className={HEAD_CLASS}>{t("Provider")}</th>
            <th className={HEAD_CLASS}>{t("Heartbeat / Deviation")}</th>
            <th className={cn(HEAD_CLASS, "pr-0 text-right")}>{t("Latest price")}</th>
          </tr>
        </thead>
        <tbody>
          {group ? (
            <tr>
              <td colSpan={4} className={cn(STAT_LABEL_CLASS, "h-8 truncate pt-1 align-bottom font-medium text-foreground")}>
                {group}
              </td>
            </tr>
          ) : null}
          {rows.map((row, index) => (
            <tr key={`${row.feed.pair}:${index}`} data-testid="oracle-feed-row">
              <td className={cn(CELL_CLASS, "pl-0")}>{cell(<FeedName feed={row.feed} />)}</td>
              <td className={CELL_CLASS}>{cell(<ProviderValue provider={row.provider} />)}</td>
              <td className={cn(CELL_CLASS, "tabular-nums")}>{cell(row.cadence)}</td>
              <td className={cn(CELL_CLASS, "pr-0 text-right tabular-nums")}>
                {loading ? <span className="inline-flex justify-end">{bar}</span> : row.latest}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="sm:hidden">
        {group ? <div className={cn(STAT_LABEL_CLASS, "pb-1 font-medium text-foreground")}>{group}</div> : null}
        {rows.map((row, index) => (
          <div key={`${row.feed.pair}:${index}`} className="border-t border-border/60 py-2.5" data-testid="oracle-feed-card">
            <div className={cn(LIST_TEXT_CLASS, "flex min-w-0")}>{cell(<FeedName feed={row.feed} />)}</div>
            <dl className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1.5">
              {(
                [
                  ["Provider", <ProviderValue key="provider" provider={row.provider} />],
                  ["Heartbeat / Deviation", row.cadence],
                  ["Latest price", row.latest],
                ] as const
              ).map(([label, value]) => (
                <Fragment key={label}>
                  <div className="min-w-0">
                    <dt className={STAT_LABEL_CLASS}>{t(label)}</dt>
                    <dd className={cn(LIST_TEXT_CLASS, "mt-0.5 min-w-0 truncate")}>{cell(value)}</dd>
                  </div>
                </Fragment>
              ))}
            </dl>
          </div>
        ))}
      </div>

      <div className={cn(LIST_CAPTION_CLASS, "mt-2 flex min-h-4 items-center")} suppressHydrationWarning>
        {loading ? bar : footer}
      </div>
    </div>
  )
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
 * Oracle Configuration, in two columns from `lg`: the oracle and market prices (each figure on one line, its unit
 * under it), how the price is built and the contract the protocol reads; beside them the feed table. One column below
 * `lg`, the table under the text. While the oracle loads every row keeps its place with bars, so the height holds.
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
  const mode = useNetworkMode()
  const lp = oracle.kind === "lp"
  const pulse = useChangeCount(`${oracle.oraclePriceUsd ?? ""}:${oracle.oracleUpdatedAt ?? ""}`)
  const stale = isOraclePriceStale(oracle.oracleUpdatedAt, nowMs, oracle.heartbeatSeconds)
  const age =
    oracle.oracleUpdatedAt != null
      ? formatRelativeTime(new Date(oracle.oracleUpdatedAt * 1000).toISOString(), language, nowMs)
      : ""
  const contract = oracle.oracleContract

  return (
    <section aria-label={t("Oracle Configuration")} className="space-y-6" data-testid="oracle-configuration">
      {/* The detail pages' shared section title, as every other section on the page. */}
      <h2 className={SECTION_TITLE_CLASS}>{t("Oracle Configuration")}</h2>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-8">
        <div className="min-w-0">
          <Label text="Oracle Price" help={HELP.oraclePrice} />
          <PriceFigure value={oracle.oraclePriceUsd} unit={oracle.symbol} loading={loading} />
          {/* The line is kept when there is no read time, so the column does not change height when one arrives. */}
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
                  {(stale ? t("Stale price · last updated {age}") : t("Last price {age}")).replace("{age}", age)}
                </span>
              </>
            ) : null}
          </div>

          {/* The oracle price alone: the market price beside it added a second, near-identical figure. */}
          <div className="my-5 border-t border-border" />
          <p className="text-[13px] leading-5 text-muted-foreground">{t(lp ? EXPLAIN.lp : EXPLAIN.asset)}</p>
          {contract ? (
            <div className="mt-4">
              <Label text="Oracle Contract" help={lp ? HELP.lpSource : HELP.assetSource} />
              <div className="relative mt-2 flex min-w-0 flex-wrap">
                <AddressChip
                  address={contract.address}
                  explorerHref={contract.href ?? null}
                  iconSrc={aboutChipIconSrc(contract.href ?? null, mode, contract.address)}
                  testId="oracle-address-chip"
                />
              </div>
            </div>
          ) : null}
        </div>

        <FeedTable oracle={oracle} nowMs={nowMs} loading={loading} />
      </div>
    </section>
  )
}
