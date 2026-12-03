"use client"

import { ActionIcon } from "@/app/components/action-icon"
import { Hourglass } from "@/app/components/icons"
import { TokenIcon } from "@/app/components/token-icon"
import { Button } from "@/components/ui/button"
import { useUmbrella, type UmbrellaActionKind } from "@/app/lib/umbrella/session"
import { useTranslation } from "@/app/lib/i18n/use-translation"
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
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[22px] font-medium leading-none tracking-[-0.03em] md:text-[24px]">
            {t("Umbrella Cooldown")}
          </h2>
          {cooling.length === 1 ? (
            <p className="mt-2 text-[13px] text-muted-foreground">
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
                M25: the reserve's column is at least as wide as its name and status, so "In cooldown" (91px) is never
                cut at 1280 and 1440, where an equal third left it 87px; the other columns share what remains.
              */}
              <div className="grid gap-4 rounded-radius-md bg-card px-4 py-4 sm:grid-cols-[minmax(max-content,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-center sm:gap-6">
                <div className="flex min-w-0 items-center gap-2.5">
                  <TokenIcon symbol={market.symbol} size="table" />
                  <div className="min-w-0">
                    <div className="truncate text-[15px] font-semibold tracking-[-0.03em]">
                      {market.symbol} {t("reserve")}
                    </div>
                    <div className="mt-0.5 whitespace-nowrap text-[12px] font-semibold uppercase tracking-wide text-muted-foreground">
                      {view.label}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:contents">
                  <div>
                    <div className="text-[13px] text-muted-foreground">{view.cooldownLabel}</div>
                    <div className="mt-1 text-[20px] font-semibold tracking-[-0.04em] tabular-nums">
                      {view.cooldown}
                    </div>
                  </div>
                  <div>
                    <div className="text-[13px] text-muted-foreground">{view.windowLabel}</div>
                    <div className="mt-1 text-[20px] font-semibold tracking-[-0.04em] tabular-nums">
                      {view.window}
                    </div>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="brand"
                  className="h-10 w-full gap-2 sm:w-auto sm:min-w-[140px]"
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
