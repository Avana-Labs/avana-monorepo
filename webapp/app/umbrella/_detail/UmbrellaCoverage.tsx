"use client"

import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { useOptionalDisplayPreferences } from "@/app/components/display-preferences"
import { TokenIcon } from "@/app/components/token-icon"
import { assetAmount, useUmbrella, type UmbrellaEntry } from "@/app/lib/umbrella/session"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { formatPercent } from "@/app/lib/format"
import { cn } from "@/lib/utils"
import { formatCompactUsd, formatPct } from "./format"

function usd(entry: UmbrellaEntry, value: bigint) {
  return (assetAmount(value, entry.market!.decimals) * Number(entry.market!.priceUsd8)) / 1e8
}

/** The sandbox coverage overview, showing live stake and recorded deficits. */
export function UmbrellaOverview() {
  const { t } = useTranslation()
  const { entries } = useUmbrella()
  const showAmounts = useOptionalDisplayPreferences()?.showDollarAmounts ?? true
  const available = entries.filter((entry) => entry.market)
  const staked = available.reduce((sum, entry) => sum + usd(entry, entry.market!.staked), 0)
  const target = available.reduce((sum, entry) => sum + usd(entry, entry.market!.target), 0)
  const deficit = available.reduce((sum, entry) => sum + usd(entry, entry.market!.deficit), 0)
  const pending = available.reduce((sum, entry) => sum + usd(entry, entry.market!.pending), 0)
  const display = (value: string) => (showAmounts ? value : "••••")
  return (
    <section>
      <div className="mb-6">
        <h2 className="text-[22px] font-medium leading-none tracking-[-0.03em] md:text-[24px]">
          {t("Umbrella Overview")}
        </h2>
        {/* The overview sums every reserve; the reserve card below shows one reserve at a time. */}
        <p className="mt-2 text-[14px] text-muted-foreground">
          {t("Totals across all {count} reserves").replace("{count}", String(available.length))}
        </p>
      </div>
      <div className="rounded-radius-md bg-card px-4 py-4">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <p className="text-[13px] text-muted-foreground">{t("Total staked")}</p>
          <p className="font-data text-[22px] font-medium leading-none tracking-tight md:text-[26px]">
            {display(formatCompactUsd(staked))}
          </p>
        </div>
        <div
          className="mt-5 flex h-2.5 overflow-hidden rounded-full bg-muted/60"
          role="meter"
          aria-label={t("Staking target filled")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={target > 0 ? Math.min(100, (staked / target) * 100) : 0}
        >
          <div
            className="h-full bg-brand"
            style={{ width: `${target > 0 ? Math.min(100, (staked / target) * 100) : 0}%` }}
          />
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <div className="text-[18px] font-semibold tracking-[-0.04em] text-brand">
              {display(
                target > 0
                  ? t("{pct}% of target").replace(
                      "{pct}",
                      formatPercent((staked / target) * 100).replace(/%$/, ""),
                    )
                  : "—",
              )}
            </div>
            <div className="mt-2 text-[14px] font-medium leading-5 text-muted-foreground">
              {display(formatCompactUsd(staked))} {t("staked")}
              <br />
              {display(formatCompactUsd(target))} {t("target")}
            </div>
          </div>
          <div className="text-left sm:text-right">
            <div className="text-[13px] text-muted-foreground">{t("Recorded deficit, all reserves")}</div>
            <div
              className={cn(
                "mt-1 text-[18px] font-semibold tracking-[-0.04em]",
                deficit > 0 ? "text-warning" : "text-foreground",
              )}
            >
              {display(formatCompactUsd(deficit))}
            </div>
            {/* The total is the sum of each reserve's recorded deficit, listed here so it can be checked. */}
            <div className="mt-1 text-[13px] leading-5 text-muted-foreground">
              {available
                .map((entry) => `${entry.market!.symbol} ${display(formatCompactUsd(usd(entry, entry.market!.deficit)))}`)
                .join(" · ")}
            </div>
            <div className="mt-2 text-[14px] font-medium leading-5 text-muted-foreground">
              {display(formatCompactUsd(pending))} {t("pending settlement")}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

export function UmbrellaRiskMetrics({ entry }: { entry: UmbrellaEntry }) {
  const { t } = useTranslation()
  const showAmounts = useOptionalDisplayPreferences()?.showDollarAmounts ?? true
  const market = entry.market!
  return (
    <div className="space-y-3 rounded-radius-md bg-card px-4 py-4">
      {[
        [
          "Staked",
          formatCompactUsd(usd(entry, market.staked)),
          "Stake currently held in this Umbrella token, including stake in cooldown.",
        ],
        [
          "Staking target",
          formatCompactUsd(usd(entry, market.target)),
          "The configured reward target. It does not restrict borrowing or guarantee protection.",
        ],
        [
          "Avana Deficits Offset",
          formatCompactUsd(usd(entry, market.offset)),
          "Amount paid first for the eligible Spokes from the funded escrow, in the liquidation that records a loss.",
        ],
        [
          t("{symbol} reserve deficit").replace("{symbol}", market.symbol),
          formatCompactUsd(usd(entry, market.deficit)),
          "Unpaid debt recorded on Aave's Hub for the eligible Spokes.",
        ],
      ].map(([label, value, help]) => (
        <div className="flex items-center justify-between gap-3" key={label}>
          <span className="inline-flex items-center gap-1.5 text-[14px] text-muted-foreground">
            {t(label)}
            <ActionMetricHelp text={t(help)} topic={t(label)} />
          </span>
          <span className="text-[15px] font-semibold tabular-nums">{showAmounts ? value : "••••"}</span>
        </div>
      ))}
    </div>
  )
}

/** The sandbox reserve detail grid with metrics supported by the pinned V4 implementation. */
export function UmbrellaSurfaceDetails({
  selectedId,
  onSelect,
}: {
  selectedId: string
  onSelect: (id: string) => void
}) {
  const { t } = useTranslation()
  const { entries } = useUmbrella()
  const showAmounts = useOptionalDisplayPreferences()?.showDollarAmounts ?? true
  const entry = entries.find((item) => item.id === selectedId) ?? entries[0]
  if (!entry?.market) return null
  const market = entry.market
  const metrics = [
    [
      "Avana Deficits Offset",
      formatCompactUsd(usd(entry, market.offset)),
      "Amount paid first for the eligible Spokes from the funded escrow, in the liquidation that records a loss.",
      "text-brand",
    ],
    [
      "Funded offset escrow",
      formatCompactUsd(usd(entry, market.offsetBalance)),
      "Aave supply the Umbrella holds for the offset. Offsets can never exceed it, and withdrawals wait 22 days.",
      "",
    ],
    [
      "Slashable stake",
      formatCompactUsd(usd(entry, market.staked)),
      "Staked Aave supply, valued in the hub asset and still earning supply interest, including capital in cooldown.",
      "",
    ],
    [
      "Staking target",
      formatCompactUsd(usd(entry, market.target)),
      "Reward-controller target liquidity for this stake token.",
      "",
    ],
    [
      t("{symbol} reserve deficit").replace("{symbol}", market.symbol),
      formatCompactUsd(usd(entry, market.deficit)),
      "Deficit recorded on Aave's Hub for the eligible Spokes.",
      market.deficit > 0n ? "text-danger" : "",
    ],
    [
      "Pending settlement",
      formatCompactUsd(usd(entry, market.pending)),
      "Loss assigned to slashed stake that could not be settled in the same transaction, awaiting manual settlement.",
      "",
    ],
    [
      "Reward APR",
      formatPct(market.rewardApr),
      "Current reward emission annualized against total stake. Rewards can change.",
      "",
    ],
    [
      "Coverage",
      t(market.active ? "Active" : "Inactive"),
      "Coverage, fee routing and settlement in the liquidation must be configured for every Spoke in this market.",
      market.active ? "text-success" : "text-warning",
    ],
  ]
  return (
    <section>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-1.5 text-[22px] font-medium leading-none tracking-[-0.03em] md:text-[24px]">
          {market.symbol} {t("Hub Reserve")}
          <ActionMetricHelp
            text={t(
              "This stake protects the configured Hub asset and eligible borrowing Spokes. The offset pays before stakers absorb eligible losses.",
            )}
            topic={t("Covered reserve")}
          />
        </h2>
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label={t("Umbrella surface details")}>
          {entries
            .filter((item) => item.market)
            .map((item) => (
              <button
                type="button"
                role="tab"
                aria-selected={item.id === entry.id}
                aria-label={`${item.market!.symbol} reserve`}
                title={`${item.market!.symbol} reserve`}
                key={item.id}
                onClick={() => onSelect(item.id)}
                className={cn(
                  "inline-flex size-10 items-center justify-center rounded-full border border-border transition-colors",
                  item.id === entry.id ? "border-brand bg-brand/5 ring-2 ring-brand/15" : "hover:bg-muted/60",
                )}
              >
                <TokenIcon symbol={item.market!.symbol} size="sm" />
              </button>
            ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-6 lg:grid-cols-4 lg:gap-x-8">
        {metrics.map(([label, value, help, tone]) => (
          <article key={label} className="min-w-0">
            <span className="block text-[14px] leading-snug text-muted-foreground">
              {t(label)}
              <span className="ml-1.5 inline-flex align-[-2px]">
                <ActionMetricHelp text={t(help)} topic={t(label)} />
              </span>
            </span>
            <span
              className={cn(
                "mt-2 block break-words font-data text-[22px] font-normal leading-none tracking-[-0.01em] tabular-nums",
                tone,
              )}
            >
              {showAmounts ? value : "••••"}
            </span>
          </article>
        ))}
      </div>
    </section>
  )
}
