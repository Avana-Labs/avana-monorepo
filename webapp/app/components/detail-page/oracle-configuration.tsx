"use client"

import { brandAsset } from "@/app/lib/brand-assets"
import { Fragment, useState, type ReactNode } from "react"
import { ArrowUpRight } from "@/app/components/icons"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { TokenIcon } from "@/app/components/token-icon"
import { AddressChip, aboutChipIconSrc } from "@/app/borrow/_detail/pool-sections/AboutCard"
import { Skeleton } from "@/components/ui/skeleton"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { intlLocaleFor } from "@/app/lib/i18n/language-html-lang"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { getActiveLocale } from "@/app/lib/currency/active-rate"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatRelativeTime } from "@/app/lib/detail-page/transaction-history"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { STAT_VALUE_CLASS } from "@/app/lib/ui/stat-value-size"
import { LIST_TEXT_CLASS, SECTION_TITLE_CLASS, STAT_LABEL_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import { DETAIL_PIN_BODY, DETAIL_SLIDE_BOX } from "@/app/lib/ui/detail-table"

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
  symbol: string
  oraclePriceUsd: number | null
  /** Unix seconds of the latest recorded oracle price. */
  oracleUpdatedAt: number | null
  /** Spot price, to compare with the oracle. */
  marketPriceUsd: number | null
  /** The contract the protocol reads the price from (LPOracle, or Aave V4's oracle). */
  oracleContract: OracleContract | null
  feeds: readonly OracleFeed[]
  /** The feed's heartbeat in seconds, when known: a price older than this is stale. */
  heartbeatSeconds?: number | null
  role?: { kind: "collateral" | "loan" | "supply"; asset: string }
  loan?: { asset: string; feeds: readonly OracleFeed[] }
  /** The Sandbox's simulated oracle: no contract, creation or administration of its own. */
  sandbox?: boolean
  /** Chain mode: the oracle contract on the explorer, where its creation transaction is listed. */
  createdHref?: string | null
  /** Chain mode: the oracle's events on the explorer, where each `UpdateReserveSource` dates a feed. */
  sourceHref?: string | null
  admin?: { label: string; address: string | null; href: string | null } | null
}

/** The heartbeat assumed when the feed's own is unknown: a day, the longest Chainlink heartbeat on the listed feeds, so a price is only called stale once every such feed would have updated. */
export const DEFAULT_FEED_HEARTBEAT_SECONDS = 24 * 60 * 60

/** A feed lands a little after its heartbeat and the index reads it every 5 minutes: only a price later than both is stale. */
export const STALE_GRACE_SECONDS = 10 * 60

export function isOraclePriceStale(
  updatedAt: number | null,
  nowMs: number,
  heartbeatSeconds: number | null | undefined = DEFAULT_FEED_HEARTBEAT_SECONDS,
): boolean {
  if (updatedAt == null || !Number.isFinite(nowMs)) return false
  const heartbeat = heartbeatSeconds != null && heartbeatSeconds > 0 ? heartbeatSeconds : DEFAULT_FEED_HEARTBEAT_SECONDS
  return nowMs / 1000 - updatedAt > heartbeat + STALE_GRACE_SECONDS
}

export type OracleContract = { address: string; href?: string | null }

/** One price source behind the oracle price. */
export type OracleFeed = {
  pair: string
  provider: string
  /** What the source is: a price feed with rounds, a fixed price (GHO's $1), or the Sandbox's own market price for a token the repo records no feed for. */
  source?: "feed" | "fixed" | "sandbox"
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
  priceUsd?: number | null
}

const HELP = {
  oraclePrice: "The price the protocol uses for this market: collateral value, borrow limits and liquidations.",
  lpSource:
    "Avana's LP oracle. It prices the LP collateral at a fair value from its two token prices, so trading in the pool cannot move it. The contract is immutable: no one can change how it prices.",
  assetSource: "Aave V4's oracle. The protocol reads this asset's price from it.",
} as const

const PROVIDER_ICON: Record<string, string> = { Chainlink: "CHAINLINK", Aave: "AAVE" }

const UPDATES_HELP = "The feed updates at least this often, or sooner when the price moves by this much."

/** A table cell's text: the Portfolio 2 list text, wrapping when a language needs more room (never cut). */
const CELL_CLASS = cn(LIST_TEXT_CLASS, "h-8 break-words px-2 align-middle")
const HEAD_CLASS = cn(
  STAT_LABEL_CLASS,
  "h-8 break-words border-b border-border/60 px-2 text-left align-middle font-normal",
)

function Label({ text, help }: { text: string; help: string }) {
  const { t } = useTranslation()
  return (
    <div className={cn("flex min-h-4 items-center gap-1", STAT_LABEL_CLASS)}>
      {t(text)}
      <ActionMetricHelp text={help} topic={text} />
    </div>
  )
}

function PriceFigure({ value, unit, loading, usd }: { value: number | null; unit: string; loading: boolean; usd?: boolean }) {
  const { t } = useTranslation()
  const { price } = useCurrency()
  // A figure "per $1,000" stays in dollars, as its unit does.
  const text = value == null ? "" : usd ? new Intl.NumberFormat(getActiveLocale(), { style: "currency", currency: "USD" }).format(value) : price(value)
  return (
    <>
      <div
        className={cn(
          "mt-2 min-w-0 text-foreground",
          STAT_VALUE_CLASS,
          "text-[20px]",
        )}
      >
        {loading ? (
          <Skeleton className="inline-block h-[1em] w-24 rounded-xs align-middle" />
        ) : value != null ? (
          <FitFigure value={text} />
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

/**
 * An LP's oracle price for $1,000 of its tokens at their market price: vault tokens differ in size from pool to pool, so a
 * price per token cannot be compared ("$987.36" beside "$0.986871" for two BTC pools). Per token when the market price is unknown.
 */
export function lpPerThousand(oracle: Pick<OracleConfiguration, "kind" | "symbol" | "oraclePriceUsd" | "marketPriceUsd">): {
  value: number | null
  perThousand: boolean
} {
  const { oraclePriceUsd: value, marketPriceUsd: market } = oracle
  if (oracle.kind !== "lp" || value == null || market == null || !(market > 0)) return { value, perThousand: false }
  return { value: (value / market) * 1_000, perThousand: true }
}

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
          <img src={brandAsset("/avana-icon-32.png")} alt="" width={16} height={16} className="size-4 rounded-full" />
        )}
      </span>
      <span className="min-w-0 break-words">{t(provider)}</span>
    </span>
  )
}

/** The feed's name, linked to its contract on the explorer when it has one. */
function FeedName({ feed }: { feed: OracleFeed }) {
  // The Sandbox's oracle is simulated: no explorer link there (its reads are not the network the explorer shows).
  const sandbox = useNetworkMode() === "sandbox"
  if (feed.address && feed.href && !sandbox) {
    return (
      <a
        href={feed.href}
        target="_blank"
        rel="noopener noreferrer"
        title={feed.address}
        className="tap-area-y relative inline-flex max-w-full items-center gap-1 text-foreground underline decoration-border underline-offset-4 transition-colors [--tap-min:24px] hover:decoration-foreground"
        data-testid="oracle-feed-link"
      >
        <span className="min-w-0 break-words">{feed.pair}</span>
        <ArrowUpRight className="size-3 shrink-0" aria-hidden />
      </a>
    )
  }
  return (
    <span className="min-w-0 break-words" title={feed.address ?? undefined}>
      {feed.pair}
    </span>
  )
}

type Row = { feed: OracleFeed; provider: string; cadence: string; latest: string }

/** No group row naming the market's side: the price's unit above says it . */
function FeedTable({ oracle, loading }: { oracle: OracleConfiguration; loading: boolean }) {
  const { t, language } = useTranslation()
  const { price } = useCurrency()
  const locale = intlLocaleFor(language)
  const rows: Row[] = oracle.feeds.map((feed) => {
    const source = feed.source ?? "feed"
    const cadence =
      source === "fixed"
        ? t("Fixed 1:1")
        : source === "sandbox"
          ? t("Not on chain")
          : [
              feed.heartbeatSeconds != null && feed.heartbeatSeconds > 0
                ? formatDuration(feed.heartbeatSeconds, locale)
                : null,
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
  const bar = <Skeleton className="h-3 w-16 rounded-xs" />
  const cell = (value: ReactNode) => (loading ? bar : value)

  return (
    <div className="min-w-0" data-testid="oracle-feed-table" aria-busy={loading || undefined}>
      {/* From sm below 1024 a narrower box slides the table under its locked Feed column; phones read each feed as a card. */}
      <div className={DETAIL_SLIDE_BOX}>
      <table className="hidden w-full table-fixed border-separate border-spacing-0 max-lg:min-w-[560px] sm:table">
        <colgroup>
          <col className="w-[32%]" />
          <col className="w-[26%]" />
          <col className="w-[22%]" />
          <col className="w-[20%]" />
        </colgroup>
        <thead>
          <tr>
            <th className={cn(HEAD_CLASS, "pl-0", DETAIL_PIN_BODY)}>{t("Feed")}</th>
            <th className={HEAD_CLASS}>{t("Provider")}</th>
            <th className={HEAD_CLASS} title={t(UPDATES_HELP)}>
              {t("Updates")}
            </th>
            <th className={cn(HEAD_CLASS, "pr-0 text-right")}>{t("Latest price")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={`${row.feed.pair}:${index}`} data-testid="oracle-feed-row">
              <td className={cn(CELL_CLASS, "pl-0", DETAIL_PIN_BODY)}>{cell(<FeedName feed={row.feed} />)}</td>
              <td className={CELL_CLASS}>{cell(<ProviderValue provider={row.provider} />)}</td>
              <td className={cn(CELL_CLASS, "tabular-nums")}>{cell(row.cadence)}</td>
              <td className={cn(CELL_CLASS, "pr-0 text-right tabular-nums")}>
                {loading ? <span className="inline-flex justify-end">{bar}</span> : row.latest}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>

      <div className="sm:hidden">
        {rows.map((row, index) => (
          <div
            key={`${row.feed.pair}:${index}`}
            className="border-t border-border/60 py-2.5"
            data-testid="oracle-feed-card"
          >
            <div className={cn(LIST_TEXT_CLASS, "flex min-w-0")}>{cell(<FeedName feed={row.feed} />)}</div>
            <dl className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1.5">
              {(
                [
                  ["Provider", <ProviderValue key="provider" provider={row.provider} />],
                  ["Updates", row.cadence],
                  ["Latest price", row.latest],
                ] as const
              ).map(([label, value]) => (
                <Fragment key={label}>
                  <div className="min-w-0">
                    <dt className={STAT_LABEL_CLASS}>{t(label)}</dt>
                    <dd className={cn(LIST_TEXT_CLASS, "mt-0.5 min-w-0 break-words")}>{cell(value)}</dd>
                  </div>
                </Fragment>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </div>
  )
}

/** Counts how often `signal` changed since mount (the "previous value" pattern: state set during render, no effect), so a new oracle read can replay the dot's pulse. */
function useChangeCount(signal: string): number {
  const [seen, setSeen] = useState(signal)
  const [count, setCount] = useState(0)
  if (seen !== signal) {
    setSeen(signal)
    setCount(count + 1)
  }
  return count
}

/** The live dot: a soft ring pings while the oracle price is read live, and a stronger ring plays once each time a new price arrives. */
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
 * Oracle Configuration: the title with the contract the protocol reads at its end, then, in two columns from `lg`, the
 * oracle price (on one line, its unit and its age under it) and the feed table. C29 (version C): no
 * paragraph on how the price is built (the contract's help says it) and no "Last updated · Reported by" line under the
 * table (the price's age says it), so both columns are short and the section reads as one block. One column below `lg`,
 * the table under the price. While the oracle loads every row keeps its place with bars, so the height holds.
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
      ? formatRelativeTime(new Date(oracle.oracleUpdatedAt * 1000).toISOString(), language, nowMs, { inSentence: true })
      : ""
  const contract = oracle.oracleContract
  const perThousand = lpPerThousand(oracle)
  // An LP's price reads "per $1,000 of" its pair once read; while it loads the unit already says so, under the bar.
  const perThousandUnit = perThousand.perThousand || (loading && lp)

  return (
    <section aria-label={t("Oracle configuration")} className="space-y-6" data-testid="oracle-configuration">
      {/* The detail pages' shared section title, as every other section on the page, the contract at its end. */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 className={SECTION_TITLE_CLASS}>{t("Oracle configuration")}</h2>
        {contract ? (
          <div className="relative flex min-w-0" data-testid="oracle-contract">
            <AddressChip
              address={contract.address}
              label={t("Oracle Contract")}
              help={lp ? HELP.lpSource : HELP.assetSource}
              explorerHref={mode === "sandbox" ? null : (contract.href ?? null)}
              iconSrc={aboutChipIconSrc(mode === "sandbox" ? null : (contract.href ?? null), mode, contract.address)}
              testId="oracle-address-chip"
            />
          </div>
        ) : null}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-8">
        <div className="min-w-0">
          <Label text="Oracle Price" help={HELP.oraclePrice} />
          <PriceFigure
            value={perThousand.value}
            unit={perThousandUnit ? t("$1,000 of {pair}").replace("{pair}", oracle.symbol) : oracle.symbol}
            loading={loading}
            usd={perThousand.perThousand}
          />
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
        </div>

        <FeedTable oracle={oracle} loading={loading} />
      </div>
    </section>
  )
}
