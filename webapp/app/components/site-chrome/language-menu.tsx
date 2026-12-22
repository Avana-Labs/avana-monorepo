"use client"

import { useState } from "react"
import { Check, GlobeOutline } from "@/app/components/icons"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { LANGUAGE_OPTIONS, useLocaleDisplayPreferences } from "@/app/components/display-preferences"
import { LanguageFlag } from "@/app/components/language-flag"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { HEADER_PANEL_CLASS, HEADER_PANEL_ITEM_CLASS, ICON_PANEL_OFFSET } from "./chrome-styles"
import { IconTrigger } from "./chrome-triggers"

/** Each language in its own name, so a reader finds theirs whatever the page's language is. */
export const LANGUAGE_NATIVE_NAMES: Record<(typeof LANGUAGE_OPTIONS)[number]["code"], string> = {
  EN: "English",
  ZH: "中文",
  ES: "Español",
  AR: "العربية",
  DE: "Deutsch",
  HI: "हिन्दी",
  TR: "Türkçe",
  NL: "Nederlands",
  FR: "Français",
  ID: "Bahasa Indonesia",
  JA: "日本語",
  KO: "한국어",
  PT: "Português",
  RU: "Русский",
}

/** Header globe: every language of the app, a ✓ on the current one. */
export function LanguageMenu({ initialOpen = false }: { initialOpen?: boolean }) {
  const { t } = useTranslation()
  const { language, setLanguage } = useLocaleDisplayPreferences()
  const [open, setOpen] = useState(initialOpen)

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
