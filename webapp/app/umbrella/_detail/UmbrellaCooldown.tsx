"use client"

import { ActionIcon } from "@/app/components/action-icon"
import { TokenIcon } from "@/app/components/token-icon"
import { Button } from "@/components/ui/button"
import { cooldownStatus, useUmbrella, type UmbrellaActionKind } from "@/app/lib/umbrella/session"
import { useTranslation } from "@/app/lib/i18n/use-translation"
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
              {t("Cooldown")}: {duration(cooling[0].market!.cooldown)} · {t("Unstake window")}:{" "}
              {duration(cooling[0].market!.window)}
            </p>
          ) : null}
        </div>
      </div>
      <div className="overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <ul className="flex w-full gap-3">
          {cooling.map((entry) => {
            const market = entry.market!
            const position = entry.position!
            const status = cooldownStatus(position)
            const end = BigInt(position.cooldown.endOfCooldown)
            const ready = status === "ready"
            return (
              <li
                key={entry.id}
                className="w-[min(280px,85%)] shrink-0 sm:w-[calc((100%-0.75rem)/2)] lg:w-[calc((100%-1.5rem)/3)]"
              >
                <div className="rounded-radius-md bg-card px-4 py-4">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <TokenIcon symbol={market.symbol} size="table" />
                    <div className="min-w-0">
                      <div className="truncate text-[15px] font-semibold tracking-[-0.03em]">
                        {t("Stake")} {market.symbol}
                      </div>
                      <div className="truncate text-[13px] text-muted-foreground">
                        {market.symbol} {t("reserve")}
                      </div>
                    </div>
                  </div>
                  <div className="mt-3 text-[12px] font-semibold uppercase tracking-wide">
                    {t(ready ? "Withdrawal ready" : status === "expired" ? "Cooldown expired" : "In cooldown")}
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <div>
                      <div className="text-[13px] text-muted-foreground">{t("Cooldown")}</div>
                      <div className="mt-1 text-[20px] font-semibold tracking-[-0.04em] tabular-nums">
                        {status === "cooling" ? duration(end - position.chainTime) : t(ready ? "Ready" : "Expired")}
                      </div>
                    </div>
                    <div>
                      <div className="text-[13px] text-muted-foreground">{t("Unstake window")}</div>
                      <div className="mt-1 text-[20px] font-semibold tracking-[-0.04em] tabular-nums">
                        {ready
                          ? duration(end + BigInt(position.cooldown.withdrawalWindow) - position.chainTime)
                          : duration(market.window)}
                      </div>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="brand"
                    className="mt-4 h-10 w-full gap-2"
                    disabled={status === "cooling"}
                    onClick={() => onAction(entry.id, ready ? "unstake" : "cooldown")}
                  >
                    <ActionIcon label={t(status === "expired" ? "Restart cooldown" : "Remove")} />
                    {t(status === "expired" ? "Restart cooldown" : "Remove")}
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}
