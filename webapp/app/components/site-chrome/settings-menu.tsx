"use client"

import { Popover as PopoverPrimitive } from "radix-ui"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { HEADER_PANEL_CLASS, ICON_PANEL_OFFSET } from "./chrome-styles"
import { useHeaderEndAnchor } from "./header-end-anchor"
import { SettingsSections } from "./settings-sections"
import { focusPanelOnOpen, type PanelControl } from "./use-deferred-panel"

/** Header gear: the Settings panel. A popover, not a menu, because its rows hold inputs and switches. */
export function SettingsMenu({ control }: { control: PanelControl }) {
  const { t } = useTranslation()
  const { anchor, contentProps } = useHeaderEndAnchor(control.triggerRef)

  return (
    <PopoverPrimitive.Root open={control.open} onOpenChange={control.onOpenChange}>
      <PopoverPrimitive.Anchor virtualRef={anchor} />
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="end"
          sideOffset={ICON_PANEL_OFFSET}
          aria-label={t("Settings")}
          onOpenAutoFocus={focusPanelOnOpen}
          {...contentProps}
          {...control.overlay.instantProps}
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
