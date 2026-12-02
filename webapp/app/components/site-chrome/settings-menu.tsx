"use client"

import { useMemo, useRef, useState } from "react"
import { Popover as PopoverPrimitive } from "radix-ui"
import { Settings } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { HEADER_PANEL_CLASS, ICON_PANEL_OFFSET } from "./chrome-styles"
import { IconTrigger } from "./chrome-triggers"
import { SettingsSections } from "./settings-sections"

/**
 * Where the panel's corner sits: the header's right edge (its last control, the wallet), at the gear's height. On a wide
 * screen the panel then opens in the page's corner instead of under the gear.
 */
export function headerEndRect(trigger: HTMLElement | null): DOMRect {
  const own = trigger?.getBoundingClientRect()
  const end = (trigger?.closest("[data-header-end]") ?? trigger)?.getBoundingClientRect()
  const right = end?.right ?? 0
  const top = own?.top ?? 0
  const height = own?.height ?? 0
  return {
    x: right,
    y: top,
    left: right,
    right,
    top,
    bottom: top + height,
    width: 0,
    height,
    toJSON: () => ({}),
  } as DOMRect
}

/** Header gear: the Settings panel. A popover, not a menu, because its rows hold inputs and switches. */
export function SettingsMenu({ initialOpen = false }: { initialOpen?: boolean }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(initialOpen)
  const trigger = useRef<HTMLButtonElement>(null)
  const anchor = useMemo(() => ({ current: { getBoundingClientRect: () => headerEndRect(trigger.current) } }), [])

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Anchor virtualRef={anchor} />
      <PopoverPrimitive.Trigger asChild>
        <IconTrigger ref={trigger} label={t("Settings")} data-header-trigger="settings">
          <Settings className="size-[18px]" />
        </IconTrigger>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="end"
          sideOffset={ICON_PANEL_OFFSET}
          aria-label={t("Settings")}
          onOpenAutoFocus={(event) => event.preventDefault()}
          className={cn(
            HEADER_PANEL_CLASS,
            "z-50 max-h-[calc(100dvh-88px)] w-[340px] overflow-y-auto p-0 outline-none",
          )}
        >
          <SettingsSections />
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}
