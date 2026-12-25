"use client"

import type { ReactNode } from "react"
import { ActionTokenIcon } from "@/app/components/action-page/action-token-icon"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { parseLocaleNumber } from "@/app/lib/currency/locale-digits"
import { cn } from "@/lib/utils"

const HIDDEN_TAKES_NO_ROOM_CLASS =
  "absolute end-0 group-hover/field:static group-focus-within/field:static [@media(hover:none)]:static"

export const FIELD_LABEL_BESIDE_ASIDE_CLASS = "min-w-0 [@media(hover:hover)]:truncate"

/** The field must carry the `group/field` class (SwapStyleField does). */
export function FieldHoverAside({ children }: { children: ReactNode }) {
  return (
    <div
      className={cn(
        HIDDEN_TAKES_NO_ROOM_CLASS,
        "-my-1 flex items-center gap-1 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100 opacity-0 transition-opacity duration-150 group-hover/field:opacity-100 group-focus-within/field:opacity-100 pointer-events-none group-hover/field:pointer-events-auto group-focus-within/field:pointer-events-auto",
      )}
    >
      {children}
    </div>
  )
}

const CHIP_CLASS =
  "h-6 rounded-full border border-border bg-surface-raised px-2 text-[12px] font-medium leading-none text-foreground transition-colors hover:bg-surface-hover"

/** 25% / 50% / 75% / Max of the balance; Max hands over to the form's own max (the protocol max where it has one). */
export function PercentChips({ onPercent, onMax }: { onPercent: (fraction: number) => void; onMax: () => void }) {
  const { t } = useTranslation()
  return (
    <FieldHoverAside>
      {[0.25, 0.5, 0.75].map((fraction) => (
        <button key={fraction} type="button" className={CHIP_CLASS} onClick={() => onPercent(fraction)}>
          {fraction * 100}%
        </button>
      ))}
      <button type="button" className={CHIP_CLASS} onClick={onMax}>
        {t("Max")}
      </button>
    </FieldHoverAside>
  )
}

export function QuickPickIcons({
  items,
  onPick,
}: {
  items: { id: string; symbol: string }[]
  onPick: (id: string) => void
}) {
  const { t } = useTranslation()
  if (items.length === 0) return null
  return (
    <FieldHoverAside>
      {items.slice(0, 4).map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => onPick(item.id)}
          aria-label={t("Pick {symbol}").replace("{symbol}", item.symbol)}
          title={item.symbol}
          className={cn("rounded-full p-0.5 transition-transform hover:scale-110")}
        >
          <ActionTokenIcon symbol={item.symbol} size="sm" className="size-5" />
        </button>
      ))}
    </FieldHoverAside>
  )
}

export function parseBalanceNumber(value: string | null | undefined): number {
  return parseLocaleNumber(value)
}

/** A fraction of a balance as a plain input string, rounded down so it never asks for more than the wallet holds. */
export function fractionAmount(balance: number, fraction: number, decimals = 6): string {
  if (!Number.isFinite(balance) || balance <= 0) return ""
  const factor = 10 ** Math.min(decimals, 8)
  const value = Math.floor(balance * fraction * factor) / factor
  return value > 0 ? String(Number(value.toFixed(Math.min(decimals, 8)))) : ""
}
