"use client"

import { useState } from "react"
import { Check } from "@/app/components/icons"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useLocaleDisplayPreferences } from "@/app/components/display-preferences"
import { filterPickerRows, LocalePickerRowText, useLanguagePickerRows } from "@/app/components/locale-picker-rows"
import { PanelSearch } from "@/app/lib/ui/panel-search"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { HEADER_PANEL_CLASS, HEADER_PANEL_ITEM_CLASS, ICON_PANEL_OFFSET } from "./chrome-styles"
import { usePanelDismiss, type PanelControl } from "./use-deferred-panel"

/** The header's globe sits in the same box (see DeferredLanguageMenu), so the hidden trigger only says where the menu hangs from. */
export function LanguageMenu({ control }: { control: PanelControl }) {
  const { t } = useTranslation()
  const { language, setLanguage } = useLocaleDisplayPreferences()
  const dismiss = usePanelDismiss(control)
  const rows = useLanguagePickerRows(language, "size-4 shrink-0")
  const [query, setQuery] = useState("")
  const shown = filterPickerRows(rows, query)

  return (
    <DropdownMenu
      modal={false}
      open={control.open}
      onOpenChange={(open) => {
        if (open) setQuery("")
        control.onOpenChange(open)
      }}
    >
      <DropdownMenuTrigger asChild>
        <span aria-hidden aria-label={t("Language")} className="pointer-events-none absolute inset-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={ICON_PANEL_OFFSET}
        {...dismiss}
        {...control.overlay.instantProps}
        className={cn(HEADER_PANEL_CLASS, "max-h-[min(520px,calc(100dvh-96px))] w-72 overflow-y-auto")}
      >
        <div className="sticky -top-1 z-10 -mx-1 -mt-1 mb-1 bg-inherit">
          <PanelSearch value={query} onChange={setQuery} placeholder={t("Search")} autoFocus />
        </div>
        {shown.length === 0 ? (
          <p className="px-3 py-4 text-center text-[13px] text-muted-foreground">{t("No results found")}</p>
        ) : null}
        {shown.map((row) => (
          <DropdownMenuItem
            key={row.id}
            className={cn(HEADER_PANEL_ITEM_CLASS, "justify-between gap-2.5")}
            onSelect={() => setLanguage(row.id as typeof language)}
          >
            {row.icon}
            <LocalePickerRowText row={row} />
            {row.id === language ? <Check className="shrink-0 text-brand" aria-label={t("Selected")} /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
