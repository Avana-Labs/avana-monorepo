"use client"

import { useState } from "react"
import { Popover as PopoverPrimitive } from "radix-ui"
import { Settings } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { HEADER_PANEL_CLASS, ICON_PANEL_OFFSET } from "./chrome-styles"
import { IconTrigger } from "./chrome-triggers"
import { SettingsSections } from "./settings-sections"

/** Header gear: the Settings panel. A popover, not a menu, because its rows hold inputs and switches. */
export function SettingsMenu({ initialOpen = false }: { initialOpen?: boolean }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(initialOpen)

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild>
        <IconTrigger label={t("Settings")} data-header-trigger="settings">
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
