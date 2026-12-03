"use client"

import { Fragment, useState, type ReactNode } from "react"
import { ArrowUpRight } from "@/app/components/icons"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { TokenIcon } from "@/app/components/token-icon"
import { Skeleton } from "@/components/ui/skeleton"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { LANGUAGE_HTML_LANG } from "@/app/lib/i18n/language-html-lang"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatRelativeTime } from "@/app/lib/detail-page/transaction-history"
import { shortContractAddress } from "@/app/lib/detail-page/contract-address"
import { STAT_VALUE_CLASS, statValueSizeClass } from "@/app/lib/ui/stat-value-size"
import {
  HERO_FIGURE_CLASS,
  LIST_CAPTION_CLASS,
  LIST_TEXT_CLASS,
  SECTION_COUNT_CLASS,
  SECTION_TITLE_CLASS,
  STAT_LABEL_CLASS,
  TABLE_HEADER_CELL_CLASS,
  TABLE_HEADER_ROW_CLASS,
} from "@/app/lib/ui/type-scale"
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
  marketPrice: "The current market price, to compare with the oracle price.",
} as const

/** Providers with a logo in the asset icons. */
const PROVIDER_ICON: Record<string, string> = { Chainlink: "CHAINLINK", Aave: "AAVE" }

/** The Type cell of each kind of source. */
const SOURCE_TYPE = { feed: "Price", fixed: "Fixed", sandbox: "Market" } as const

/** How the price is built, under the table. */
const EXPLAIN = {
  lp: "Avana's LP oracle values one LP token at a fair price from the two token prices below, not the pool's own price, and keeps it within the market's band.",
  asset: "Aave V4's oracle reads this asset's price from the source below, which Aave governance sets.",
} as const

const ROLE_LABEL = {
  collateral: "Collateral · {asset}",
  loan: "Loan · {asset}",
  supply: "Supply · {asset}",
} as const

// Cells wrap onto a second line rather than cut a word: a row is 32px, taller only when a value needs two lines.
// Body rows as the other tables draw them: a hairline between rows, the compact feed list's 13px text (type-scale).
const CELL_CLASS = cn(LIST_TEXT_CLASS, "h-10 break-words border-b border-border/60 px-1.5 py-2 align-middle")
// The shared header strip (table-row-hover); its labels may take two lines here ("Heartbeat / Deviation"), so the
// narrow side-by-side table never cuts one.
const HEAD_CLASS = cn(TABLE_HEADER_CELL_CLASS, "px-1.5 text-left !whitespace-normal leading-4")
const LINK_CLASS =
  "inline-flex max-w-full items-center gap-1 text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground"

function Label({ text, help }: { text: string; help: string }) {
  const { t } = useTranslation()
  return (
    <div className={cn("flex min-h-4 items-center gap-1", STAT_LABEL_CLASS)}>
      {t(text)}
      <ActionMetricHelp text={help} topic={text} />
    </div>
  )
}

/** "1 UNI / USDC LP = $6.93": the unit wraps between words, "= $6.93" stays whole. */
function PriceLine({
  value,
  unit,
  loading,
  className,
}: {
  value: number | null
  unit: string
  loading: boolean
  className: string
}) {
  const { t } = useTranslation()
  const { price } = useCurrency()
  return (
    <div className={cn("mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1 leading-tight text-foreground", className)}>
      <span className="min-w-0 break-words">1 {unit}</span>{" "}
      <span className="whitespace-nowrap">
        <span className="text-muted-foreground">=</span>{" "}
        {loading ? (
          <Skeleton className="inline-block h-[0.9em] w-24 rounded-xs align-middle" />
        ) : (
          <span className="font-data tabular-nums">{value != null ? price(value) : t("Not read yet")}</span>
        )}
      </span>
    </div>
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

function ProviderMark({ provider }: { provider: string }) {
  const { t } = useTranslation()
  const icon = PROVIDER_ICON[provider]
  const name = t(provider)
  return (
    <span className="inline-flex items-center" title={name} aria-label={name} role="img" data-testid="oracle-provider-mark">
      {icon ? (
        <TokenIcon symbol={icon} size="xs" />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- the small local Avana mark at a fixed box
        <img src="/avana-icon-32.png" alt="" width={16} height={16} className="size-4 rounded-full" />
      )}
    </span>
  )
}

function ProviderValue({ provider }: { provider: string }) {
  const { t } = useTranslation()
  const icon = PROVIDER_ICON[provider]
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <span aria-hidden className="inline-flex shrink-0 self-start pt-px">
        {icon ? (
          <TokenIcon symbol={icon} size="xs" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- the small local Avana mark at a fixed box
          <img src="/avana-icon-32.png" alt="" width={16} height={16} className="size-4 rounded-full" />
        )}
      </span>
      <span className="min-w-0 break-words">{t(provider)}</span>
    </span>
  )
}

/** An external link with the ↗ mark; plain text without a link. */
function OutLink({ href, title, children, testId }: { href?: string | null; title?: string; children: ReactNode; testId?: string }) {
  if (!href) {
    return (
      <span className="min-w-0 break-words" title={title}>
        {children}
      </span>
    )
  }
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" title={title} className={LINK_CLASS} data-testid={testId}>
      <span className="min-w-0 break-words">{children}</span>
      <ArrowUpRight className="size-3 shrink-0" aria-hidden />
    </a>
  )
}

/** The feed's name, linked to its contract on the explorer when it has one. */
function FeedName({ feed }: { feed: OracleFeed }) {
  return (
    <OutLink href={feed.address ? feed.href : null} title={feed.address ?? undefined} testId="oracle-feed-link">
      {feed.pair}
    </OutLink>
  )
}

type Row = { feed: OracleFeed; type: string; provider: string; admin: string; cadence: string; latest: string }
type Group = { label: string; rows: Row[] }

// Who administers each feed is listed under the table ("Feed admin"), so the table fits beside the prices.
const COLUMNS = ["Feed", "Type", "Provider", "Heartbeat / Deviation", "Latest price"] as const

/**
 * The feed table in its card: Feed | Type | Provider | Admin | Heartbeat / Deviation | Latest price, its rows grouped by
 * the market's legs, and under it the oracle's details. From `sm` a table in 32px rows; on a phone each feed is a
 * stacked block, its name then its values in pairs.
 */
function FeedCard({ oracle, nowMs, loading }: { oracle: OracleConfiguration; nowMs: number; loading: boolean }) {
  const { t, language } = useTranslation()
  const { price } = useCurrency()
  const locale = LANGUAGE_HTML_LANG[language] ?? "en"
  const toRow = (feed: OracleFeed): Row => {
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
    // Who can change the price: no one for a fixed price or the Sandbox's own; on a chain the holder of the Spoke's
    // price-source role; a mainnet Chainlink feed (the Sandbox's) is administered by Chainlink's multisig.
    const admin =
      source === "fixed"
        ? t("None")
        : source === "sandbox"
          ? t("None (Sandbox)")
          : oracle.admin
            ? t(oracle.admin.label)
            : oracle.sandbox
              ? t("Chainlink multisig")
              : t("Not indexed")
    return {
      feed,
      type: t(SOURCE_TYPE[source]),
      provider: feed.provider,
      admin,
      cadence,
      latest: feed.priceUsd != null && feed.priceUsd > 0 ? price(feed.priceUsd) : t("Not read yet"),
    }
  }
  const groups: Group[] = [
    {
      label: oracle.role ? t(ROLE_LABEL[oracle.role.kind]).replace("{asset}", oracle.role.asset) : "",
      rows: oracle.feeds.map(toRow),
    },
    ...(oracle.loan && oracle.loan.feeds.length
      ? [{ label: t(ROLE_LABEL.loan).replace("{asset}", oracle.loan.asset), rows: oracle.loan.feeds.map(toRow) }]
      : []),
  ]
  const bar = <Skeleton className="h-3 w-14 rounded-xs" />
  const reporters = [...new Set(groups.flatMap((group) => group.rows.map((row) => t(row.provider))))].join(", ")
  const footer =
    oracle.oracleUpdatedAt != null
      ? t("Last updated {age} · Reported by {provider}")
          .replace("{age}", formatRelativeTime(new Date(oracle.oracleUpdatedAt * 1000).toISOString(), language, nowMs))
          .replace("{provider}", reporters)
      : t("Reported by {provider}").replace("{provider}", reporters)
  const cell = (value: ReactNode) => (loading ? bar : value)
  const simulated = t("Sandbox (simulated)")
  const contract = oracle.oracleContract
  const details: [string, ReactNode][] = [
    [
      "Oracle contract",
      oracle.sandbox ? (
        simulated
      ) : !contract ? (
        t("Not indexed")
      ) : (
        <OutLink href={contract.href} title={contract.address}>
          {shortContractAddress(contract.address)}
        </OutLink>
      ),
    ],
    [
      "Oracle created",
      oracle.sandbox ? simulated : oracle.createdHref ? <OutLink href={oracle.createdHref}>{t("Contract page")}</OutLink> : t("Not indexed"),
    ],
    [
      "Source since",
      oracle.sandbox ? simulated : oracle.sourceHref ? <OutLink href={oracle.sourceHref}>{t("Source events")}</OutLink> : t("Not indexed"),
    ],
    [
      "Feed admin",
      <span key="feed-admin" className="flex min-w-0 flex-col gap-0.5">
        {groups.flatMap((group) =>
          group.rows.map((row, index) => (
            <span key={`${group.label}:${row.feed.pair}:${index}`} className="break-words">
              {row.feed.pair} · {row.admin}
            </span>
          )),
        )}
      </span>,
    ],
    [
      "Administration",
      oracle.sandbox ? (
        t("None (Sandbox)")
      ) : !oracle.admin ? (
        t("Not indexed")
      ) : (
        <OutLink href={oracle.admin.href} title={oracle.admin.address ?? undefined}>
          {t(oracle.admin.label)}
        </OutLink>
      ),
    ],
  ]

  return (
    <div
      className="min-w-0 rounded-radius-md border border-border bg-background px-3 py-3"
      data-testid="oracle-feed-table"
      aria-busy={loading || undefined}
    >
      <table className="hidden w-full table-fixed border-separate border-spacing-0 md:table">
        <colgroup>
          {/* Widths that hold "Market", "Provider", "24h / 0.25%" and "$60,200.28" whole beside the 220px price column. */}
          <col className="w-[20%]" />
          <col className="w-[15%]" />
          <col className="w-[17%]" />
          <col className="w-[24%]" />
          <col className="w-[24%]" />
        </colgroup>
        <thead>
          <tr className={TABLE_HEADER_ROW_CLASS}>
            {COLUMNS.map((column, index) => (
              <th key={column} className={cn(HEAD_CLASS, index === COLUMNS.length - 1 && "text-right")}>
                {t(column)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {groups.map((group) => (
            <Fragment key={group.label}>
              {group.label ? (
                <tr>
                  <td colSpan={COLUMNS.length} className={cn(STAT_LABEL_CLASS, "h-8 break-words px-2 pt-2 align-bottom font-medium text-foreground")}>
                    {group.label}
                  </td>
                </tr>
              ) : null}
              {group.rows.map((row, index) => (
                <tr key={`${row.feed.pair}:${index}`} data-testid="oracle-feed-row">
                  <td className={CELL_CLASS}>{cell(<FeedName feed={row.feed} />)}</td>
                  <td className={CELL_CLASS}>{cell(row.type)}</td>
                  <td className={CELL_CLASS}>{cell(<ProviderMark provider={row.provider} />)}</td>
                  <td className={cn(CELL_CLASS, "tabular-nums")}>{cell(row.cadence)}</td>
                  <td className={cn(CELL_CLASS, "text-right tabular-nums")}>
                    {loading ? <span className="inline-flex justify-end">{bar}</span> : row.latest}
                  </td>
                </tr>
              ))}
            </Fragment>
          ))}
        </tbody>
      </table>

      <div className="md:hidden">
        {groups.map((group) => (
          <div key={group.label}>
            {group.label ? <div className={cn(STAT_LABEL_CLASS, "pb-1 pt-1 font-medium text-foreground")}>{group.label}</div> : null}
            {group.rows.map((row, index) => (
              <div key={`${row.feed.pair}:${index}`} className="border-t border-border/60 py-2.5" data-testid="oracle-feed-card">
                <div className={cn(LIST_TEXT_CLASS, "flex min-w-0")}>{cell(<FeedName feed={row.feed} />)}</div>
                <dl className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1.5">
                  {(
                    [
                      ["Type", row.type],
                      ["Provider", <ProviderValue key="provider" provider={row.provider} />],
                      ["Heartbeat / Deviation", row.cadence],
                      ["Latest price", row.latest],
                    ] as const
                  ).map(([label, value]) => (
                    <div key={label} className="min-w-0">
                      <dt className={STAT_LABEL_CLASS}>{t(label)}</dt>
                      <dd className={cn(LIST_TEXT_CLASS, "mt-0.5 min-w-0 break-words")}>{cell(value)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
        ))}
      </div>

      <p className="mt-3 text-[13px] leading-5 text-muted-foreground">{t(oracle.kind === "lp" ? EXPLAIN.lp : EXPLAIN.asset)}</p>
      <div className={cn(LIST_CAPTION_CLASS, "mt-1.5 flex min-h-4 items-center")} suppressHydrationWarning data-testid="oracle-footer">
        {loading ? bar : footer}
      </div>

      <dl
        className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border/60 pt-3"
        data-testid="oracle-details"
      >
        {details.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className={STAT_LABEL_CLASS}>{t(label)}</dt>
            <dd className={cn(LIST_TEXT_CLASS, "mt-0.5 flex min-w-0")}>{cell(value)}</dd>
          </div>
        ))}
      </dl>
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
 * Oracle Configuration: a title and a one-line subtitle, then the oracle price ("1 <unit> = $x" at the page's hero size,
 * its age under it) and the market price as plain text, and the feed table with the oracle's details in one light
 * bordered card. From `xl` the prices are a 220px column beside the card, the market price level with its bottom; below `xl` they sit above it, side by side
 * from `sm`. The card is a table from `md` and stacked rows below.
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
  const pulse = useChangeCount(`${oracle.oraclePriceUsd ?? ""}:${oracle.oracleUpdatedAt ?? ""}`)
  const stale = isOraclePriceStale(oracle.oracleUpdatedAt, nowMs, oracle.heartbeatSeconds)
  const age =
    oracle.oracleUpdatedAt != null
      ? formatRelativeTime(new Date(oracle.oracleUpdatedAt * 1000).toISOString(), language, nowMs)
      : ""

  return (
    <section aria-label={t("Oracle Configuration")} className="space-y-6" data-testid="oracle-configuration">
      <div>
        <h2 className={SECTION_TITLE_CLASS}>
          {t("Oracle Configuration")}
        </h2>
        <p className={SECTION_COUNT_CLASS}>{t("Details of the price feed powering this market")}</p>
      </div>

      {/* From xl the prices are a narrow plain-text column beside the feed card; below xl they sit side by side above
          it, and on a phone one above the other. */}
      <div className="grid gap-6 xl:grid-cols-[220px_minmax(0,1fr)]">
      <div className="grid content-start gap-5 sm:grid-cols-2 sm:gap-8 xl:flex xl:flex-col xl:justify-between xl:gap-5">
        <div className="min-w-0">
          <Label text="Oracle price" help={HELP.oraclePrice} />
          <PriceLine value={oracle.oraclePriceUsd} unit={oracle.symbol} loading={loading} className={HERO_FIGURE_CLASS} />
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
        {loading || oracle.marketPriceUsd != null ? (
          <div className="min-w-0 border-t border-border pt-5 sm:border-l sm:border-t-0 sm:pl-8 sm:pt-0 xl:border-l-0 xl:border-t xl:pl-0 xl:pt-5">
            <Label text="Market price" help={HELP.marketPrice} />
            <PriceLine
              value={oracle.marketPriceUsd}
              unit={oracle.symbol}
              loading={loading}
              className={cn(STAT_VALUE_CLASS, statValueSizeClass(""))}
            />
          </div>
        ) : null}
      </div>

      <FeedCard oracle={oracle} nowMs={nowMs} loading={loading} />
      </div>
    </section>
  )
}
