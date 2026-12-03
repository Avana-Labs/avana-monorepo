"use client"

import { ActionIcon } from "@/app/components/action-icon"
import { Hourglass } from "@/app/components/icons"
import { TokenIcon } from "@/app/components/token-icon"
import { Button } from "@/components/ui/button"
import { useUmbrella, type UmbrellaActionKind } from "@/app/lib/umbrella/session"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import {
  ROW_BUTTON_CLASS,
  SECTION_TITLE_CLASS,
  STAT_LABEL_CLASS,
  TABLE_CAPTION_CLASS,
  TABLE_CELL_CLASS,
  TABLE_CELL_NUMERIC_CLASS,
} from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import { cooldownStatus, cooldownView } from "./cooldown"
import { duration } from "./format"

/** Cooldown cards use the chain's timestamps, including during local Anvil time advancement. */
export function UmbrellaCooldown({ onAction }: { onAction: (id: string, action: UmbrellaActionKind) => void }) {
  const { t } = useTranslation()
  const { entries } = useUmbrella()
  const cooling = entries.filter((entry) => entry.market && entry.position && cooldownStatus(entry.position) !== "idle")
  if (!cooling.length) return null
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className={SECTION_TITLE_CLASS}>{t("Umbrella Cooldown")}</h2>
          {cooling.length === 1 ? (
            <p className="mt-1 text-[13px] text-muted-foreground">
              {t("Cooldown period")}: {duration(cooling[0].market!.cooldown)} · {t("Unstake window")}:{" "}
              {duration(cooling[0].market!.window)}
            </p>
          ) : null}
        </div>
      </div>
      <ul className="space-y-3">
        {cooling.map((entry) => {
          const market = entry.market!
          const view = cooldownView(t, market, entry.position)
          // Before and after a cooldown the button starts one; during it the button unstakes.
          const startsCooldown = view.status === "idle" || view.status === "expired"
          return (
            <li key={entry.id}>
              {/*
                M25: the reserve's column is at least as wide as its name and status, so the status is never cut at
                1280 and 1440, where an equal third was too narrow; the other columns share what remains. U1: the row
                is on Portfolio 2's scale, 13px text over 12px captions by a 32px icon, with an h-8 13px button.
              */}
              <div className="grid gap-4 rounded-radius-md bg-card px-4 py-3 sm:grid-cols-[minmax(max-content,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-center sm:gap-6">
                <div className="flex min-w-0 items-center gap-3">
                  <TokenIcon symbol={market.symbol} size="md" />
                  <div className="min-w-0">
                    <div className={cn("truncate", TABLE_CELL_CLASS)}>
                      {market.symbol} {t("reserve")}
                    </div>
                    <div className={cn("whitespace-nowrap", TABLE_CAPTION_CLASS)}>{view.label}</div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:contents">
                  <div>
                    <div className={STAT_LABEL_CLASS}>{view.cooldownLabel}</div>
                    <div className={cn("mt-0.5", TABLE_CELL_NUMERIC_CLASS)}>{view.cooldown}</div>
                  </div>
                  <div>
                    <div className={STAT_LABEL_CLASS}>{view.windowLabel}</div>
                    <div className={cn("mt-0.5", TABLE_CELL_NUMERIC_CLASS)}>{view.window}</div>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="brand"
                  className={cn(ROW_BUTTON_CLASS, "w-full sm:w-auto")}
                  disabled={view.status === "cooling"}
                  onClick={() => onAction(entry.id, view.action)}
                >
                  {startsCooldown ? <Hourglass aria-hidden="true" strokeWidth={2.1} /> : <ActionIcon label="unstake" />}
                  {view.actionLabel}
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
