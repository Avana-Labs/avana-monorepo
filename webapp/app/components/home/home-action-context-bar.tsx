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
import { cn } from "@/lib/utils"
import { PillChevron, assetPillClass } from "@/app/components/action-page/asset-pill"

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
  /** False on Pledge, whose amount card states the LP it moves. */
  showValue?: boolean
  /** The form is still reading its markets: a missing pool is not known yet, not "none picked". */
  waiting?: boolean
}) {
  const { t } = useTranslation()
  // Render one card in every state so the collateral input looks identical whether
  // or not the wallet already holds collateral in the selected market. When no pool
  // is selected yet, show a clear placeholder + $0 instead of a different card.
  const [collateralSymbol, borrowSymbol] = pool ? pool.visuals.map((visual) => visual.symbol) : []
  // A card with no figure (Pledge, whose amount card states the LP) shows no "0" placeholder either, only "Select pool".
  // The pair as the picker names it (T12: "weETH / WETH" in the picker read "weETH / ETH" here once picked).
  const valueLabel = pool ? lpPickerLabel({ name: pool.name, venue: pool.venue }).pair : showValue ? "0" : ""
  // A pool with nothing pledged shows no figure: not "$0.00", and no "Nothing pledged yet" line (#18).
  const approxUsdLabel =
    (!showValue && !pool) || (pool && !(pool.collateralUsd > 0)) ? "" : formatActionApproxUsd(pool?.collateralUsd ?? 0)

  if (variant === "inset") {
    return (
      <SwapStyleField label={t(label)} tone="raised">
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
              <>
                <ActionTokenPairIcon
                  collateralSymbol={collateralSymbol ?? "LP"}
                  borrowSymbol={borrowSymbol ?? "LP"}
                  size="pill"
                />
                {/* Label so the chevron hugs text like the other selector pills. */}
                <span>LP</span>
              </>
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

  // No pool known yet while the form still reads its markets: the waiting card's empty boxes, never "0" with a bare
  // "LP" badge that then turns into the pool's name (Josue, 22 Dec).
  if (!pool && waiting) return <WaitingCollateralCard />

  // No wrapper margin: the card stack (ActionPageShell) already spaces this card
  // from the next with gap-2. A stray mb-3 here made the collateral→amount gap
  // bigger than every other card gap.
  return (
    <ActionContextSelectorCard
      label={t(label)}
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
