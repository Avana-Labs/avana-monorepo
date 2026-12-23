"use client"

import { useState } from "react"
import { Check, GlobeOutline } from "@/app/components/icons"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { LANGUAGE_OPTIONS, useLocaleDisplayPreferences } from "@/app/components/display-preferences"
import { LANGUAGE_NATIVE_NAMES, LanguageFlag } from "@/app/components/language-flag"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { HEADER_PANEL_CLASS, HEADER_PANEL_ITEM_CLASS, ICON_PANEL_OFFSET } from "./chrome-styles"
import { IconTrigger } from "./chrome-triggers"
import { useOneOverlay } from "./one-overlay"


/** Header globe: every language of the app, a ✓ on the current one. */
export function LanguageMenu({ initialOpen = false }: { initialOpen?: boolean }) {
  const { t } = useTranslation()
  const { language, setLanguage } = useLocaleDisplayPreferences()
  const [open, setOpen] = useState(initialOpen)
  const overlay = useOneOverlay(open, () => setOpen(false))

  return (
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <IconTrigger label={t("Language")}>
          <GlobeOutline className="size-[18px]" />
        </IconTrigger>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={ICON_PANEL_OFFSET}
        onCloseAutoFocus={overlay.onCloseAutoFocus}
        {...overlay.instantProps}
        className={cn(HEADER_PANEL_CLASS, "max-h-[min(520px,calc(100dvh-96px))] w-56 overflow-y-auto")}
      >
        {LANGUAGE_OPTIONS.map((option) => (
          <DropdownMenuItem
            key={option.code}
            className={cn(HEADER_PANEL_ITEM_CLASS, "justify-between")}
            onSelect={() => setLanguage(option.code)}
          >
            <span className="flex items-center gap-2.5">
              <LanguageFlag code={option.code} className="size-4 shrink-0" />
              <span lang={option.code.toLowerCase()}>{LANGUAGE_NATIVE_NAMES[option.code]}</span>
            </span>
            {option.code === language ? <Check className="text-brand" aria-label={t("Selected")} /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
