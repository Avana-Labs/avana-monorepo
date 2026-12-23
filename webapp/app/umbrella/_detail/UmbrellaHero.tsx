"use client"

import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { useDisplayPreferences } from "@/app/components/display-preferences"
import { assetAmount, useUmbrella } from "@/app/lib/umbrella/session"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { useTransactAccess } from "@/app/lib/transact-access"
import {
  HERO_FIGURE_CLASS,
  HERO_LABEL_CLASS,
  PAGE_TITLE_CLASS,
  STAT_LABEL_CLASS,
  STAT_VALUE_CLASS,
} from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import { cooldownStatus, withdrawableAssets } from "./cooldown"
import { formatPct, formatUsd } from "./format"

type Tile = { label: string; hint: string; value: string }

/**
 * A stat's grey bar while it is read: as tall as a 20px stat value. It sits on the bottom of a line of the figure's own
 * type, so the line is as tall as the figure that replaces it (the phone's large figure moved the page 10px when it
 * arrived).
 */
const STAT_BAR_CLASS = "h-5 w-20 align-bottom"

/**
 * U4: from sm, the four stats in one row at one size, thin vertical lines between them. A phone shows them as the large
 * figure and rows instead (C27).
 */
const STAT_GRID_CLASS = "grid grid-cols-4"
const STAT_CELL_CLASS = "min-w-0 border-border px-4 first:pl-0 last:pr-0 [&:nth-child(n+2)]:border-l"

/** The sandbox portfolio summary, valued from the wallet's on-chain stake. */
export function UmbrellaHero() {
  const { t } = useTranslation()
  const { showDollarAmounts } = useDisplayPreferences()
  const { entries, loaded } = useUmbrella()
  const readable = entries.filter((entry) => entry.market && entry.position)
  // Empty-states spec, section 5 (Josue, 2 Dec 2026): grey bars while the reserves and the wallet's stake in them are
  // read; "Not available" when a read failed or there is no reserve to read, never a total that leaves one out; a real
  // zero reads "$0.00". A guest has no wallet values: one line replaces them. A guest by access, which is right from
  // the first render: a Sandbox or signed-in wallet still being read gets the grey bars, not the shorter guest line
  // first (the swap moved the page below it, CLS 0.48 on a phone).
  const guest = useTransactAccess() === "guest"
  const loading = !loaded || entries.some((entry) => entry.market && !entry.position && !entry.walletError)
  const unavailable =
    entries.length === 0 ||
    entries.some((entry) => !entry.market || !entry.position || entry.marketError || entry.walletError)
  const notAvailable = t("Not available")
  const unavailableReason = entries.some((entry) => entry.walletError)
    ? t("Can't load your balances right now.")
    : t("Can't load market data right now.")
  const value = readable.reduce(
    (sum, entry) =>
      sum + (assetAmount(entry.position!.staked, entry.market!.decimals) * Number(entry.market!.priceUsd8)) / 1e8,
    0,
  )
  const cooling = readable
    .filter((entry) => cooldownStatus(entry.position) === "cooling")
    .reduce(
      (sum, entry) =>
        sum +
        (assetAmount(entry.position!.cooldownAssets, entry.market!.decimals) * Number(entry.market!.priceUsd8)) / 1e8,
      0,
    )
  const ready = readable.reduce(
    (sum, entry) =>
      sum +
      (assetAmount(withdrawableAssets(entry.position), entry.market!.decimals) * Number(entry.market!.priceUsd8)) / 1e8,
    0,
  )
  const rateKnown = readable.every((entry) => !entry.position!.staked || entry.market!.rewardApr !== null)
  // Nothing staked is a real zero ("0.00%"), as the dollar figures read "$0.00"; "—" only for a stake whose rate is
  // not known.
  const stakedApr =
    value > 0 && rateKnown
      ? readable.reduce(
          (sum, entry) =>
            sum +
            ((assetAmount(entry.position!.staked, entry.market!.decimals) * Number(entry.market!.priceUsd8)) / 1e8) *
              (entry.market!.rewardApr ?? 0),
          0,
        ) / value
      : null
  const weightedApr = value > 0 ? stakedApr : 0
  const stats: Tile[] = [
    { label: "Net value", hint: "Includes your stake during cooldown.", value: formatUsd(value) },
    {
      label: "Weighted APY",
      hint: "Current reward emissions, weighted by the value of your stake. Rates can change.",
      value: formatPct(weightedApr),
    },
    {
      label: "In cooldown",
      hint: "Your cooling stake continues to earn rewards and remains slashable.",
      value: formatUsd(cooling),
    },
    {
      label: "Ready to unstake",
      hint: "Stake inside an open unstake window. You can unstake it now.",
      value: formatUsd(ready),
    },
  ]

  // A figure's line in each state: a grey bar while it is read, "Not available" when it can't be, else the figure.
  // `size` is the figure's own type (the phone's large Net value, its rows); the stat size by default.
  const statValue = cn(STAT_VALUE_CLASS, "text-[20px]")
  const figure = (tile: Tile, size?: string, tone = "text-foreground") =>
    loading ? (
      <span aria-hidden className={size ?? statValue}>
        <span
          data-testid="umbrella-value-skeleton"
          className={cn("inline-block animate-pulse rounded-md bg-muted", STAT_BAR_CLASS)}
        />
      </span>
    ) : unavailable ? (
      <span title={unavailableReason} className={cn("text-muted-foreground", size ?? statValue)}>
        {notAvailable}
      </span>
    ) : (
      <span className={cn("min-w-0", tone, size ?? statValue)}>
        <FitFigure value={showDollarAmounts ? tile.value : "••••"} />
      </span>
    )
  const label = (tile: Tile, className: string) => (
    <span className={cn("flex items-center gap-1", className)}>
      <span>{t(tile.label)}</span>
      <ActionMetricHelp text={t(tile.hint)} topic={t(tile.label)} />
    </span>
  )
  const [netValue, apr, ...rows] = stats

  return (
    <div>
      {/* As tall as the action card's tab row beside it, so the two rows share one line. */}
      <div className="mb-3 flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2">
        {/* DS1: the page's title at Rewards' size; the Learn section below explains how Umbrella works. */}
        <h1 className={PAGE_TITLE_CLASS}>Umbrella</h1>
      </div>
      {/* C27 (Josue, 7 Dec 2026): on a phone no grey card; Portfolio's pattern instead (the large figure, then rows). */}
      <section
        className="relative sm:rounded-radius-md sm:bg-card sm:px-5 sm:py-5 sm:dark:bg-white/[0.04]"
        aria-label={t("Umbrella portfolio summary")}
        aria-busy={(!guest && loading) || undefined}
      >
        <div className="pointer-events-none absolute inset-0 rounded-radius-md opacity-40 max-sm:hidden [background-image:radial-gradient(circle,rgba(148,163,184,0.16)_1px,transparent_1.2px)] [background-position:18px_18px] [background-size:16px_16px] dark:opacity-20 dark:[background-image:radial-gradient(circle,rgba(255,255,255,0.07)_1px,transparent_1.2px)]" />
        {guest ? (
          <p className="relative mb-0 text-[13px] text-muted-foreground" data-testid="umbrella-hero-guest">
            {t("Connect a wallet to see your positions.")}
          </p>
        ) : (
          <>
            {/* A phone: Net value as the page's large figure, the weighted APR in brand under it, then In cooldown and
                Ready to unstake as label and value rows. */}
            <div className="sm:hidden" data-testid="umbrella-hero-phone">
              {label(netValue!, HERO_LABEL_CLASS)}
              <div className="mt-1">{figure(netValue!, HERO_FIGURE_CLASS)}</div>
              <div className="mt-1 flex items-center gap-1.5 text-[14px]">
                {figure(apr!, "text-[14px]", "text-brand")}
                {label(apr!, "text-muted-foreground")}
              </div>
              <dl className="mt-4 grid gap-3 border-t border-border pt-4">
                {rows.map((row) => (
                  <div key={row.label} className="flex items-center justify-between gap-3 text-[15px]">
                    <dt>{label(row, "text-muted-foreground")}</dt>
                    <dd className="min-w-0 text-right">{figure(row, "text-[15px] tabular-nums")}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className={cn("relative max-sm:hidden", STAT_GRID_CLASS)} data-testid="umbrella-hero-stats">
              {stats.map((item) => (
                <div key={item.label} className={STAT_CELL_CLASS}>
                  {/* T14: one line, so the four values share one baseline (at 1024 "Weighted APY" wrapped and its value
                      sat lower than its neighbours'). */}
                  <div className={cn("flex min-w-0 items-center gap-1 whitespace-nowrap", STAT_LABEL_CLASS)}>
                    <span className="min-w-0 truncate" title={t(item.label)}>
                      {t(item.label)}
                    </span>
                    <ActionMetricHelp text={t(item.hint)} topic={t(item.label)} />
                  </div>
                  <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1">{figure(item)}</div>
                </div>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  )
}
