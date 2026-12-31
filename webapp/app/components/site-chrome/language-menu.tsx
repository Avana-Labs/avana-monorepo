"use client"

import { Check } from "@/app/components/icons"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { LANGUAGE_OPTIONS, useLocaleDisplayPreferences } from "@/app/components/display-preferences"
import { LANGUAGE_HTML_LANG } from "@/app/lib/i18n/language-html-lang"
import { LANGUAGE_NATIVE_NAMES, LanguageFlag } from "@/app/components/language-flag"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { HEADER_PANEL_CLASS, HEADER_PANEL_ITEM_CLASS, ICON_PANEL_OFFSET } from "./chrome-styles"
import { usePanelDismiss, type PanelControl } from "./use-deferred-panel"

/** The header's globe sits in the same box (see DeferredLanguageMenu), so the hidden trigger only says where the menu hangs from. */
export function LanguageMenu({ control }: { control: PanelControl }) {
  const { t } = useTranslation()
  const { language, setLanguage } = useLocaleDisplayPreferences()
  const dismiss = usePanelDismiss(control)

  return (
    <DropdownMenu modal={false} open={control.open} onOpenChange={control.onOpenChange}>
      <DropdownMenuTrigger asChild>
        <span aria-hidden aria-label={t("Language")} className="pointer-events-none absolute inset-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={ICON_PANEL_OFFSET}
        {...dismiss}
        {...control.overlay.instantProps}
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
              <span lang={LANGUAGE_HTML_LANG[option.code]}>{LANGUAGE_NATIVE_NAMES[option.code]}</span>
            </span>
            {option.code === language ? <Check className="text-brand" aria-label={t("Selected")} /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
