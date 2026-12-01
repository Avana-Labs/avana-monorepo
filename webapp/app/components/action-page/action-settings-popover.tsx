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
 * The action's settings: a gear button that opens a small card with the max slippage, "Auto" (the default, showing
 * its value) or a custom percentage. A custom value shows as a badge next to the gear.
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
  const [custom, setCustom] = useState(slippageBps != null ? String(slippageBps / 100) : "")
  const isAuto = slippageBps == null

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
            "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-2 text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            open && "bg-hover text-foreground",
          )}
          data-testid="action-settings-trigger"
        >
          {isAuto ? null : (
            <span
              className="rounded-full bg-muted px-2 py-0.5 font-data text-[12px] text-foreground"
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
          className="z-[60] w-[min(300px,calc(100vw-24px))] rounded-[14px] border border-border bg-popover p-4 text-popover-foreground shadow-elev-2 outline-none dark:border-white/[0.08] dark:bg-[#1c1c1c]"
          data-testid="action-settings-popover"
        >
          <div className="flex items-center justify-between gap-3 text-[14px]">
            <span className="flex items-center gap-1.5 whitespace-nowrap text-muted-foreground">
              <span id={labelId}>{t("Max slippage")}</span>
              <ActionMetricHelp text={SLIPPAGE_HELP} topic="Max slippage" />
            </span>
            <span
              className="flex items-center gap-1 rounded-full border border-border p-1"
              role="group"
              aria-labelledby={labelId}
            >
              <button
                type="button"
                aria-pressed={isAuto}
                onClick={() => {
                  setCustom("")
                  onSlippageChange(null)
                }}
                className={cn(
                  "rounded-full px-2.5 py-1 text-[12px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isAuto ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
                data-testid="action-settings-slippage-auto"
              >
                {t(AUTO_LABEL)} · {pctLabel(autoSlippageBps)}
              </button>
              <span className="flex items-center gap-0.5 pr-2">
                <input
                  inputMode="decimal"
                  value={custom}
                  placeholder={(autoSlippageBps / 100).toFixed(2)}
                  aria-label={t("Custom slippage")}
                  onChange={(event) => {
                    setCustom(event.target.value)
                    const bps = parseCustomSlippageBps(event.target.value)
                    if (bps != null) onSlippageChange(bps)
                  }}
                  className="w-12 bg-transparent text-right font-data text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
                  data-testid="action-settings-slippage-input"
                />
                <span className="text-[13px] text-muted-foreground" aria-hidden>
                  %
                </span>
              </span>
            </span>
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}
