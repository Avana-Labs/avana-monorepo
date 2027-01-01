"use client"

import { WaitingCollateralCard } from "@/app/components/action-page/action-session-loading"
import { AnimatedTextValue } from "@/app/components/action-page/action-live-value"
import type { HomeCollateralPool } from "@/app/lib/home-view-model"
import { formatActionApproxUsd } from "@/app/lib/action-system/formatters"
import { ActionContextSelectorCard } from "@/app/components/action-page/action-context-selector-card"
import { ActionTokenPairIcon } from "@/app/components/action-page/action-token-icon"
import { SwapStyleField } from "@/app/components/action-page/swap-style-field"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { lpPickerLabel } from "@/app/lib/lend-system/lp-picker-label"
import { usePoolRangeKey } from "@/app/lib/lend-system/use-pool-range"
import { formatLpPoolDetail } from "@/app/lib/lend-system/market-labels"
import { venueIdentity } from "@/app/lib/detail-page/identity-tones"
import { cn } from "@/lib/utils"
import { PillChevron, assetPillClass } from "@/app/components/action-page/asset-pill"

/** The pool's venue and fee tier as its picker row reads it ("v3 · 0.01%" with the venue's logo), so two pools of one pair never look alike. */
export function PoolVenueAside({ pool }: { pool: Pick<HomeCollateralPool, "id" | "name" | "venue" | "feeTier" | "category"> }) {
  const { t } = useTranslation()
  const rangeOf = usePoolRangeKey()
  const detail = formatLpPoolDetail(
    lpPickerLabel({ name: pool.name, venue: pool.venue, feeTier: pool.feeTier || pool.category, range: rangeOf(pool.id) }).detail,
    t,
  )
  if (!detail) return null
  return (
    <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[13px] leading-5 text-muted-foreground" data-testid="pool-venue">
      {/* eslint-disable-next-line @next/next/no-img-element -- a tiny local logo in a fixed box, as the venue chips draw it */}
      <img src={venueIdentity(pool.venue).logoSrc} alt="" aria-hidden width={14} height={14} className="size-3.5 shrink-0 rounded-full object-contain" />
      {detail}
    </span>
  )
}

export function HomeActionContextBar({
  pool,
  onOpenPool,
  variant = "card",
  workspace = false,
  label = "Collateral",
  switchable = true,
  showValue = true,
  waiting = false,
}: {
  pool: HomeCollateralPool | null
  onOpenPool: () => void
  variant?: "card" | "inset"
  workspace?: boolean
  label?: string
  switchable?: boolean
  showValue?: boolean
  waiting?: boolean
}) {
  const { t } = useTranslation()
  const [collateralSymbol, borrowSymbol] = pool ? pool.visuals.map((visual) => visual.symbol) : []
  const valueLabel = pool ? lpPickerLabel({ name: pool.name, venue: pool.venue }).pair : showValue ? "0" : ""
  const approxUsdLabel =
    (!showValue && !pool) || (pool && !(pool.collateralUsd > 0)) ? "" : formatActionApproxUsd(pool?.collateralUsd ?? 0)

  if (variant === "inset") {
    return (
      <SwapStyleField label={t(label)} tone="raised" aside={pool ? <PoolVenueAside pool={pool} /> : undefined}>
        <button
          type="button"
          onClick={switchable ? onOpenPool : undefined}
          disabled={!switchable}
          style={{ containerType: "inline-size" }}
          className="mt-1.5 flex w-full items-center justify-between gap-3 text-left disabled:cursor-default max-[360px]:flex-col max-[360px]:items-start"
        >
          {/* Size off the card width (cqi) so long pair names fit narrow layouts. */}
          <div
            className={cn(
              "min-w-0 flex-1 break-words text-[clamp(0.95rem,6cqi,1.5rem)] font-normal leading-none tracking-[-0.02em] min-[361px]:truncate",
              pool ? "text-foreground" : "text-muted-foreground/60",
            )}
          >
            {valueLabel}
          </div>
          <div className={assetPillClass({ empty: !pool, locked: !switchable })}>
            {pool ? (
              <ActionTokenPairIcon
                collateralSymbol={collateralSymbol ?? "LP"}
                borrowSymbol={borrowSymbol ?? "LP"}
                size="pill"
              />
            ) : (
              <span>{t("Select pool")}</span>
            )}
            {switchable ? <PillChevron onBrand={!pool} /> : null}
          </div>
        </button>
        <div className="mt-1 min-h-5 text-[13px] leading-5 text-muted-foreground">
          <AnimatedTextValue text={approxUsdLabel} />
        </div>
      </SwapStyleField>
    )
  }

  // No pool known yet while the form still reads its markets: the waiting card's empty boxes, never "0" with a bare "LP" badge that then turns into the pool's name.
  if (!pool && waiting) return <WaitingCollateralCard />

  return (
    <ActionContextSelectorCard
      label={t(label)}
      aside={pool ? <PoolVenueAside pool={pool} /> : undefined}
      value={valueLabel}
      approxUsdLabel={showValue ? approxUsdLabel : undefined}
      collateralSymbol={collateralSymbol ?? "LP"}
      borrowSymbol={borrowSymbol}
      onClick={onOpenPool}
      switchable={switchable}
      workspace={workspace}
      placeholder={!pool}
    />
  )
}
