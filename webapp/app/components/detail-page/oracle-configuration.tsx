"use client"

import { useState, type ReactNode } from "react"
import { ArrowUpRight } from "@/app/components/icons"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { TokenIcon } from "@/app/components/token-icon"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatRelativeTime } from "@/app/lib/detail-page/transaction-history"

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
export type OracleFeed = { pair: string; provider: string }

const HELP = {
  oraclePrice: "The price the protocol uses for this market: collateral value, borrow limits and liquidations.",
  marketPrice: "The current market price, to compare with the oracle price.",
  lpSource:
    "Avana's LP oracle. It prices the LP collateral at a fair value from its two token prices, so trading in the pool cannot move it. The contract is immutable: no one can change how it prices.",
  assetSource: "Aave V4's oracle. The protocol reads this asset's price from it.",
  provider: "Who runs the price feed Aave's oracle reads for this asset.",
  lpGoverned:
    "The LP oracle has no settings anyone can change. The token feeds it reads are set by Aave governance.",
  assetGoverned: "Only Aave governance can change which feed prices this asset.",
} as const

/** Providers with a logo in the asset icons. */
const PROVIDER_ICON: Record<string, string> = { Chainlink: "CHAINLINK" }

function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address
}

function Label({ text, help }: { text: string; help: string }) {
  const { t } = useTranslation()
  return (
    <div className="flex items-center gap-1 text-[14px] font-normal text-muted-foreground">
      {t(text)}
      <ActionMetricHelp text={help} topic={text} />
    </div>
  )
}

function Field({ label, help, children }: { label: string; help: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label text={label} help={help} />
      <div className="break-words text-[15px] text-foreground">{children}</div>
    </div>
  )
}

function AddressValue({ contract }: { contract: OracleContract }) {
  const short = <span className="font-data">{shortAddress(contract.address)}</span>
  if (!contract.href) return <span title={contract.address}>{short}</span>
  return (
    <a
      href={contract.href}
      target="_blank"
      rel="noopener noreferrer"
      title={contract.address}
      className="inline-flex items-center gap-1 text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground"
    >
      {short}
      <ArrowUpRight className="size-3.5" aria-hidden />
    </a>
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
 * Oracle Configuration: the oracle price with the age of its latest read and the market price,
 * then how that price reaches the protocol (oracle contract, provider or token feeds, method,
 * who administers it).
 */
export function OracleConfigurationSection({
  oracle,
  nowMs = Date.now(),
}: {
  oracle: OracleConfiguration
  /** "Now" the age is measured from (the chain's clock: `useChainNowMs`); injected in tests. */
  nowMs?: number
}) {
  const { t, language } = useTranslation()
  const { price } = useCurrency()
  const lp = oracle.kind === "lp"
  const pulse = useChangeCount(`${oracle.oraclePriceUsd ?? ""}:${oracle.oracleUpdatedAt ?? ""}`)
  // An LP's price comes from its two token feeds: the Provider field lists their sources, one per line.
  const providers = [...new Set(oracle.feeds.map((feed) => feed.provider))]
  const stale = isOraclePriceStale(oracle.oracleUpdatedAt, nowMs, oracle.heartbeatSeconds)
  const age =
    oracle.oracleUpdatedAt != null
      ? formatRelativeTime(new Date(oracle.oracleUpdatedAt * 1000).toISOString(), language, nowMs)
      : ""

  return (
    <section aria-label={t("Oracle Configuration")} className="space-y-6" data-testid="oracle-configuration">
      <h2 className="text-[22px] font-medium leading-none tracking-[-0.01em] text-foreground md:text-[24px]">
        {t("Oracle Configuration")}
      </h2>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-8">
        <div className="min-w-0">
          <Label text="Oracle Price" help={HELP.oraclePrice} />
          {/* The pair label wraps only between words ("1 WETH / USDC LP"), and "= $2.00" stays together. */}
          <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-[24px] font-normal leading-tight tracking-[-0.01em] text-foreground md:text-[28px]">
            <span className="min-w-0">1 {oracle.symbol}</span>
            <span className="whitespace-nowrap">
              <span className="text-muted-foreground">=</span>{" "}
              <span className="font-data">{oracle.oraclePriceUsd != null ? price(oracle.oraclePriceUsd) : "—"}</span>
            </span>
          </div>
          {oracle.oracleUpdatedAt != null ? (
            <div
              className={`mt-2 flex items-center gap-2 text-[13px] ${stale ? "text-warning" : "text-muted-foreground"}`}
              data-stale={stale || undefined}
            >
              {stale ? (
                <span className="inline-flex size-2 shrink-0 rounded-full bg-warning" aria-hidden />
              ) : (
                <LiveDot pulse={pulse} />
              )}
              <span suppressHydrationWarning>
                {(stale ? t("Stale price · last updated {age}") : t("Last price {age}")).replace("{age}", age)}
              </span>
            </div>
          ) : null}

          {oracle.marketPriceUsd != null ? (
            <>
              <div className="my-5 border-t border-border" />
              <Label text="Market Price" help={HELP.marketPrice} />
              <div className="mt-2 flex flex-wrap items-baseline gap-x-2 text-[15px] text-foreground">
                <span className="min-w-0">1 {oracle.symbol}</span>
                <span className="whitespace-nowrap">
                  <span className="text-muted-foreground">=</span>{" "}
                  <span className="font-data">{price(oracle.marketPriceUsd)}</span>
                </span>
              </div>
            </>
          ) : null}
        </div>

        <div className="grid min-w-0 grid-cols-2 content-start gap-x-4 gap-y-6 rounded-radius-md border border-border bg-card p-5 sm:gap-x-8">
          {oracle.oracleContract ? (
            <Field label="Oracle Contract" help={lp ? HELP.lpSource : HELP.assetSource}>
              <AddressValue contract={oracle.oracleContract} />
            </Field>
          ) : null}
          {providers.length > 0 ? (
            <Field label="Provider" help={HELP.provider}>
              {/* One source per line, so two never wrap into "Fixed $1 price / · Chainlink". */}
              <span className="flex flex-col items-start gap-1">
                {providers.map((provider) => (
                  <span key={provider} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <ProviderValue provider={provider} />
                  </span>
                ))}
              </span>
            </Field>
          ) : null}
          <Field label="Administration" help={lp ? HELP.lpGoverned : HELP.assetGoverned}>
            {lp ? t("Immutable contract · token feeds by Aave governance") : t("Aave governance")}
          </Field>
        </div>
      </div>
    </section>
  )
}
