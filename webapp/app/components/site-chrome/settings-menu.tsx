"use client"

import { useState } from "react"
import { Popover as PopoverPrimitive } from "radix-ui"
import { Settings } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { HEADER_PANEL_CLASS, ICON_PANEL_OFFSET } from "./chrome-styles"
import { IconTrigger } from "./chrome-triggers"
import { headerEndRect, useHeaderEndAnchor } from "./header-end-anchor"
import { SettingsSections } from "./settings-sections"
import { useOneOverlay } from "./one-overlay"

// Shared with the wallet panels (header-panel.tsx), which open on the same edge.
export { headerEndRect }

/** Header gear: the Settings panel. A popover, not a menu, because its rows hold inputs and switches. */
export function SettingsMenu({ initialOpen = false }: { initialOpen?: boolean }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(initialOpen)
  const overlay = useOneOverlay(open, () => setOpen(false))
  const { trigger, anchor, contentProps } = useHeaderEndAnchor()

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Anchor virtualRef={anchor} />
      <IconTrigger
        ref={trigger}
        label={t("Settings")}
        data-header-trigger="settings"
        aria-haspopup="dialog"
        aria-expanded={open}
        data-state={open ? "open" : "closed"}
        onClick={() => setOpen((current) => !current)}
      >
        <Settings className="size-[18px]" />
      </IconTrigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="end"
          sideOffset={ICON_PANEL_OFFSET}
          aria-label={t("Settings")}
          onOpenAutoFocus={(event) => event.preventDefault()}
          {...contentProps}
          {...overlay.instantProps}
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
