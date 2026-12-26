"use client"

import { TokenIcon } from "@/app/components/token-icon"
import { Button } from "@/components/ui/button"
import { useUmbrella, type UmbrellaActionKind } from "@/app/lib/umbrella/session"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import {
  ROW_BUTTON_CLASS,
  SECTION_TITLE_CLASS,
  STAT_LABEL_CLASS,
  LIST_CAPTION_CLASS,
  LIST_TEXT_CLASS,
  LIST_TEXT_NUMERIC_CLASS,
} from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import { cooldownStatus, cooldownView } from "./cooldown"
import { duration } from "./format"

export function UmbrellaCooldown({ onAction }: { onAction: (id: string, action: UmbrellaActionKind) => void }) {
  const { t } = useTranslation()
  const { entries } = useUmbrella()
  const cooling = entries.filter((entry) => entry.market && entry.position && cooldownStatus(entry.position) !== "idle")
  if (!cooling.length) return null
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className={SECTION_TITLE_CLASS}>{t("Umbrella cooldown")}</h2>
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
                    <div className={cn("break-words", LIST_TEXT_CLASS)}>
                      {market.symbol} {t("reserve")}
                    </div>
                    <div className={cn("whitespace-nowrap", LIST_CAPTION_CLASS)}>{view.label}</div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:contents">
                  <div>
                    <div className={STAT_LABEL_CLASS}>{view.cooldownLabel}</div>
                    <div className={cn("mt-0.5", LIST_TEXT_NUMERIC_CLASS)}>{view.cooldown}</div>
                  </div>
                  <div>
                    <div className={STAT_LABEL_CLASS}>{view.windowLabel}</div>
                    <div className={cn("mt-0.5", LIST_TEXT_NUMERIC_CLASS)}>{view.window}</div>
                  </div>
                </div>
                {/* Below lg the page's one pinned bar holds the actions (Manage: Cooldown, Unstake): no button in the
                    card. The time left is the row's own figure, so the button is two words at most. */}
                {/* Every row button's look: while the cooldown runs its label is muted, as a disabled Claim's is. */}
                <Button
                  size="table"
                  variant="table-secondary"
                  className={cn(ROW_BUTTON_CLASS, "max-lg:hidden")}
                  disabled={view.status === "cooling"}                  onClick={() => onAction(entry.id, view.action)}
                >
                  {/* B2: secondary row buttons carry no leading icon. */}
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
