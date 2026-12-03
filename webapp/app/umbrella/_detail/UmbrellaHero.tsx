"use client"

import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { useDisplayPreferences } from "@/app/components/display-preferences"
import { HowItWorks } from "@/app/components/how-it-works"
import { assetAmount, useUmbrella } from "@/app/lib/umbrella/session"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useTransactAccess } from "@/app/lib/transact-access"
import { STAT_VALUE_CLASS, statValueSizeClass } from "@/app/lib/ui/stat-value-size"
import { cn } from "@/lib/utils"
import { cooldownStatus, withdrawableAssets } from "./cooldown"
import { formatPct, formatUsd } from "./format"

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
  const weightedApr =
    value > 0 && rateKnown
      ? readable.reduce(
          (sum, entry) =>
            sum +
            ((assetAmount(entry.position!.staked, entry.market!.decimals) * Number(entry.market!.priceUsd8)) / 1e8) *
              (entry.market!.rewardApr ?? 0),
          0,
        ) / value
      : null
  const tiles = [
    { label: "Net Value", hint: "Includes your stake during cooldown.", value: formatUsd(value) },
    {
      label: "Weighted APR",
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

  return (
    <div>
      {/* As tall as the action card's tab row beside it, so the two rows share one line. */}
      <div className="mb-6 flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex items-center gap-2.5">
          <h2 className="text-[22px] font-medium leading-none tracking-[-0.03em] text-foreground md:text-[24px]">
            {t("Your Umbrella")}
          </h2>
        </div>
        <HowItWorks topic="umbrella" />
      </div>
      <section
        className="relative rounded-radius-md bg-card px-4 py-5 dark:bg-white/[0.04] sm:px-5"
        aria-label={t("Umbrella portfolio summary")}
        aria-busy={(!guest && loading) || undefined}
      >
        <div className="pointer-events-none absolute inset-0 rounded-radius-md opacity-40 [background-image:radial-gradient(circle,rgba(148,163,184,0.16)_1px,transparent_1.2px)] [background-position:18px_18px] [background-size:16px_16px] dark:opacity-20 dark:[background-image:radial-gradient(circle,rgba(255,255,255,0.07)_1px,transparent_1.2px)]" />
        {guest ? (
          <p className="relative mb-0 text-[14px] text-muted-foreground" data-testid="umbrella-hero-guest">
            {t("Connect a wallet to see your positions.")}
          </p>
        ) : (
          <div className="relative grid grid-cols-2 gap-5 lg:grid-cols-4 lg:divide-x lg:divide-border">
            {tiles.map((item) => (
              <div key={item.label} className="min-w-0 first:lg:pl-0 last:lg:pr-0 lg:px-5">
                <div className="flex items-center gap-1 text-[13px] text-muted-foreground">
                  <span>{t(item.label)}</span>
                  <ActionMetricHelp text={t(item.hint)} topic={t(item.label)} />
                </div>
                <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  {loading ? (
                    <span
                      aria-hidden
                      data-testid="umbrella-value-skeleton"
                      className="inline-block h-5 w-20 animate-pulse rounded-md bg-muted"
                    />
                  ) : unavailable ? (
                    <span
                      title={unavailableReason}
                      className={cn("text-muted-foreground", STAT_VALUE_CLASS, statValueSizeClass(notAvailable))}
                    >
                      {notAvailable}
                    </span>
                  ) : (
                    <span className={cn("text-foreground", STAT_VALUE_CLASS, statValueSizeClass(item.value))}>
                      {showDollarAmounts ? item.value : "••••"}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
