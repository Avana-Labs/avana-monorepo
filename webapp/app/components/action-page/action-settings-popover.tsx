"use client"

import { createContext, useContext, useId, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { Popover as PopoverPrimitive } from "radix-ui"
import { Settings } from "@/app/components/icons"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"

/**
 * The header line of an action panel (the line of its tabs) can host the panel's own controls, such as the settings
 * gear: the panel provides a node here and the action portals into it. Without one, the action renders the control
 * on its own right-aligned line at the top of the panel.
 */
const ActionPanelHeaderSlotContext = createContext<HTMLElement | null>(null)

export function ActionPanelHeaderSlotProvider({ node, children }: { node: HTMLElement | null; children: ReactNode }) {
  return <ActionPanelHeaderSlotContext.Provider value={node}>{children}</ActionPanelHeaderSlotContext.Provider>
}

export function ActionPanelHeaderControls({ children }: { children: ReactNode }) {
  const slot = useContext(ActionPanelHeaderSlotContext)
  if (slot) return createPortal(children, slot)
  return <div className="flex items-center justify-end">{children}</div>
}

/** Custom slippage accepted in the input, in percent: above 0 and at most 5. */
export const MAX_CUSTOM_SLIPPAGE_PCT = 5

/** Parses a custom slippage the way the action accepts it: a value in (0, 5] percent, in bps; otherwise null. */
export function parseCustomSlippageBps(input: string): number | null {
  const value = Number.parseFloat(input)
  return Number.isFinite(value) && value > 0 && value <= MAX_CUSTOM_SLIPPAGE_PCT ? Math.round(value * 100) : null
}

const pctLabel = (bps: number) => `${Number((bps / 100).toFixed(2))}%`

/** An existing key whose form is "Auto" in several locales by design; looked up as is. */
const AUTO_LABEL = "Auto"
const SLIPPAGE_HELP = "Your transaction reverts if the price moves against you by more than this percentage."

/**
 * The action's settings, laid out as Uniswap's: a bare gear that opens a small menu. "Max slippage" states the value
 * in force on its line, with an "Auto" chip (the default) and a percentage field under it; typing a valid value turns
 * Auto off, and clicking Auto clears it. A custom value shows as a badge next to the gear.
 */
export function ActionSettingsPopover({
  slippageBps,
  autoSlippageBps,
  onSlippageChange,
}: {
  /** null = Auto. */
  slippageBps: number | null
  autoSlippageBps: number
  onSlippageChange: (bps: number | null) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const labelId = useId()
  const hintId = useId()
  const [custom, setCustom] = useState(slippageBps != null ? String(slippageBps / 100) : "")
  const isAuto = slippageBps == null
  // A typed value the action does not accept (0, above the cap, not a number): it is not applied, and the row says why.
  const invalidCustom = custom.trim() !== "" && parseCustomSlippageBps(custom) == null

  // Opening shows the value in force: the custom value, or an empty input on Auto.
  const handleOpenChange = (next: boolean) => {
    if (next) setCustom(slippageBps != null ? String(slippageBps / 100) : "")
    setOpen(next)
  }

  const triggerLabel = isAuto
    ? t("Transaction settings")
    : `${t("Transaction settings")}, ${t("Max slippage")} ${pctLabel(slippageBps)}`

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={handleOpenChange}>
      <PopoverPrimitive.Trigger asChild>
        <button
          type="button"
          aria-label={triggerLabel}
          className={cn(
            "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-1.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            open && "text-foreground",
          )}
          data-testid="action-settings-trigger"
        >
          {isAuto ? null : (
            <span
              className="rounded-full bg-field-bottom px-2.5 py-1 font-data text-[13px] leading-4 text-foreground"
              data-testid="action-settings-slippage-badge"
              aria-hidden
            >
              {pctLabel(slippageBps)}
            </span>
          )}
          <Settings className="size-5" aria-hidden />
        </button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="end"
          sideOffset={8}
          collisionPadding={12}
          aria-label={t("Transaction settings")}
          className="z-[60] w-[min(320px,calc(100vw-24px))] rounded-radius-xl border border-border bg-background p-4 text-foreground shadow-elev-3 outline-none"
          data-testid="action-settings-popover"
        >
          {/* Uniswap's settings menu: the setting's name with its value in force on one line, its control under it. */}
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5 whitespace-nowrap text-[15px] leading-5 text-foreground">
              <span id={labelId}>{t("Max slippage")}</span>
              <ActionMetricHelp text={SLIPPAGE_HELP} topic="Max slippage" />
            </span>
            <span className="font-data text-[15px] leading-5 text-muted-foreground" aria-hidden>
              {isAuto ? t(AUTO_LABEL) : pctLabel(slippageBps)}
            </span>
          </div>
          <div className="mt-3 flex items-center gap-2" role="group" aria-labelledby={labelId}>
            <button
              type="button"
              aria-pressed={isAuto}
              onClick={() => {
                setCustom("")
                onSlippageChange(null)
              }}
              className={cn(
                "h-11 shrink-0 rounded-full px-4 text-[15px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                isAuto
                  ? "bg-brand-soft text-brand-soft-foreground"
                  : "bg-field-bottom text-muted-foreground hover:text-foreground",
              )}
              data-testid="action-settings-slippage-auto"
            >
              {t(AUTO_LABEL)}
            </button>
            <label
              className={cn(
                "flex h-11 min-w-0 flex-1 cursor-text items-center justify-end gap-1 rounded-full border bg-field-top px-4 transition-colors focus-within:border-foreground/20",
                invalidCustom ? "border-danger/60 focus-within:border-danger/60" : "border-border",
              )}
            >
              <input
                inputMode="decimal"
                value={custom}
                placeholder={String(autoSlippageBps / 100)}
                aria-label={t("Custom slippage")}
                aria-invalid={invalidCustom || undefined}
                aria-describedby={invalidCustom ? hintId : undefined}
                onChange={(event) => {
                  setCustom(event.target.value)
                  const bps = parseCustomSlippageBps(event.target.value)
                  if (bps != null) onSlippageChange(bps)
                }}
                className="w-full min-w-0 bg-transparent text-right font-data text-[15px] text-foreground outline-none placeholder:text-muted-foreground"
                data-testid="action-settings-slippage-input"
              />
              <span className="text-[15px] text-muted-foreground" aria-hidden>
                %
              </span>
            </label>
          </div>
          {invalidCustom ? (
            <p
              id={hintId}
              role="status"
              className="mt-2 text-[13px] leading-5 text-danger"
              data-testid="action-settings-slippage-hint"
            >
              {t("Enter a value above 0% and up to {max}%.").replace("{max}", String(MAX_CUSTOM_SLIPPAGE_PCT))}
            </p>
          ) : null}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}
