"use client"

import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { useDisplayPreferences } from "@/app/components/display-preferences"
import { HowItWorks } from "@/app/components/how-it-works"
import { Eye, EyeOff } from "@/app/components/icons"
import { networkNoticeText } from "@/app/components/network-mode/network-notice"
import { assetAmount, useUmbrella } from "@/app/lib/umbrella/session"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { cn } from "@/lib/utils"
import { cooldownStatus, withdrawableAssets } from "./cooldown"
import { formatPct, formatUsd } from "./format"

/** The sandbox portfolio summary, valued from the wallet's on-chain stake. */
export function UmbrellaHero() {
  const { t } = useTranslation()
  const { showDollarAmounts, setShowDollarAmounts } = useDisplayPreferences()
  const { entries, account, loaded } = useUmbrella()
  // Sandbox and testnet pages open with a notice pill below the header; the title row starts below it.
  const mode = useNetworkMode()
  const notice = !!mode && networkNoticeText(mode, t) !== null
  const readable = entries.filter((entry) => entry.market && entry.position)
  const unavailable =
    !!account && entries.some((entry) => !entry.market || !entry.position || entry.marketError || entry.walletError)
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
      (assetAmount(withdrawableAssets(entry.position), entry.market!.decimals) * Number(entry.market!.priceUsd8)) /
        1e8,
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
    {
      label: "Total position value",
      hint: "Includes your stake during cooldown.",
      value: formatUsd(unavailable || !loaded ? null : value),
    },
    {
      label: "Weighted APR",
      hint: "Current reward emissions, weighted by the value of your stake. Rates can change.",
      value: formatPct(unavailable ? null : weightedApr),
    },
    {
      label: "In cooldown",
      hint: "Your cooling stake continues to earn rewards and remains slashable.",
      value: formatUsd(unavailable || !loaded ? null : cooling),
    },
    {
      label: "Ready to unstake",
      hint: "Stake inside an open unstake window. You can unstake it now.",
      value: formatUsd(unavailable || !loaded ? null : ready),
    },
  ]

  return (
    <div>
      <div className={cn("mb-6 flex flex-wrap items-center gap-x-3 gap-y-2", notice && "mt-10 md:mt-6")}>
        <div className="flex items-center gap-2.5">
          <h2 className="text-[22px] font-medium leading-none tracking-[-0.03em] text-foreground md:text-[24px]">
            {t("Your Umbrella")}
          </h2>
          <button
            type="button"
            onClick={() => setShowDollarAmounts(!showDollarAmounts)}
            aria-label={t(showDollarAmounts ? "Hide Numbers" : "Show Numbers")}
            className="inline-flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {showDollarAmounts ? <Eye className="size-[22px]" /> : <EyeOff className="size-[22px]" />}
          </button>
        </div>
        <HowItWorks topic="umbrella" />
      </div>
      <section
        className="relative rounded-radius-md bg-card px-4 py-5 dark:bg-white/[0.04] sm:px-5"
        aria-label={t("Umbrella portfolio summary")}
      >
        <div className="pointer-events-none absolute inset-0 rounded-radius-md opacity-40 [background-image:radial-gradient(circle,rgba(148,163,184,0.16)_1px,transparent_1.2px)] [background-position:18px_18px] [background-size:16px_16px] dark:opacity-20 dark:[background-image:radial-gradient(circle,rgba(255,255,255,0.07)_1px,transparent_1.2px)]" />
        <div className="relative grid grid-cols-2 gap-5 lg:grid-cols-4 lg:divide-x lg:divide-border">
          {tiles.map((item) => (
            <div key={item.label} className="min-w-0 first:lg:pl-0 last:lg:pr-0 lg:px-5">
              <div className="flex items-center gap-1 text-[13px] text-muted-foreground">
                <span>{t(item.label)}</span>
                <ActionMetricHelp text={t(item.hint)} topic={t(item.label)} />
              </div>
              <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="font-data text-[clamp(1.15rem,1.25vw,1.5rem)] font-medium leading-none tracking-[-0.04em] text-foreground">
                  {showDollarAmounts ? item.value : "••••"}
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
