"use client"

import { PillChevron, assetPillClass } from "@/app/components/action-page/asset-pill"
import { AnimatedTextValue } from "@/app/components/action-page/action-live-value"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { ActionTokenIcon, ActionTokenPairIcon } from "@/app/components/action-page/action-token-icon"
import { ACTION_FIELD_SURFACE_CLASS, ACTION_PRIMARY_SURFACE_CLASS } from "@/app/components/action-page/action-surface-tokens"

export function ActionContextSelectorCard({
  label,
  aside,
  value,
  approxUsdLabel,
  collateralSymbol,
  borrowSymbol,
  onClick,
  switchable = true,
  placeholder = false,
}: {
  label: string
  /** One short line beside the label: the pool's venue and fee tier. */
  aside?: React.ReactNode
  value: string
  approxUsdLabel?: string
  collateralSymbol: string
  borrowSymbol?: string
  onClick: () => void
  /** False once the choice is locked in (Review onward): no chevron, not clickable. */
  switchable?: boolean
  /** No pool picked: a "Select pool" pill, never a bare "LP" badge beside a "0". */
  placeholder?: boolean
  /** Retained for call-site compatibility; the card now matches SwapStyleField padding/label in every layout so the collateral card is flush with the amount fields around it. */
  workspace?: boolean
}) {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      onClick={switchable ? onClick : undefined}
      disabled={!switchable}
      className="w-full text-left disabled:cursor-default"
      data-testid="action-context-selector-card"
    >
      {/* Match SwapStyleField exactly (surface padding, 15px label, mt-1.5/mt-1 spacing)
          so the collateral card has the same rhythm as the amount/percent fields it sits
          beside — on the homepage, the detail-page sidebars, and the full action pages. */}
      <div className={`${ACTION_FIELD_SURFACE_CLASS} ${ACTION_PRIMARY_SURFACE_CLASS}`}>
        {aside ? (
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 truncate text-[14px] font-normal leading-5 text-muted-foreground">{t(label)}</div>
            {aside}
          </div>
        ) : (
          <div className="text-[14px] font-normal leading-5 text-muted-foreground">{t(label)}</div>
        )}
        {/* container-type set inline (Tailwind here doesn't emit @container) so the pair
            name below can size off the CARD width via cqi — shrinking to fit the narrow
            detail-page sidebar instead of truncating, while staying large on the
            full-width action page. */}
        <div
          style={{ containerType: "inline-size" }}
          className="mt-1.5 flex items-center justify-between gap-3 max-[360px]:flex-col max-[360px]:items-start"
        >
          <div
            className={`min-w-0 flex-1 break-words text-[clamp(0.95rem,7cqi,2rem)] font-normal leading-none tracking-[-0.04em] min-[361px]:truncate ${placeholder ? "text-muted-foreground/60" : "text-foreground"}`}
          >
            {value}
          </div>
          {placeholder ? (
            <div className={assetPillClass({ empty: true, locked: !switchable })}>
              <span>{t("Select pool")}</span>
              {switchable ? <PillChevron onBrand /> : null}
            </div>
          ) : (
          <div className={assetPillClass({ empty: false })}>
            {borrowSymbol ? (
              <ActionTokenPairIcon collateralSymbol={collateralSymbol} borrowSymbol={borrowSymbol} size="pill" />
            ) : (
              <ActionTokenIcon symbol={collateralSymbol} size="pill" />
            )}
            {/* A pool is its two icons only; a single asset shows its ticker. */}
            {borrowSymbol ? null : <span>{collateralSymbol}</span>}
            {switchable ? <PillChevron /> : null}
          </div>
          )}
        </div>
        {/* "" keeps the line's place while the value is read, so the button under it does not move when it lands. */}
        {approxUsdLabel !== undefined ? (
          <div className="mt-1 min-h-5 text-[13px] leading-5 text-muted-foreground">
            <AnimatedTextValue text={approxUsdLabel} />
          </div>
        ) : null}
      </div>
    </button>
  )
}
