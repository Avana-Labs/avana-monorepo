"use client"

import { useEffect, useState } from "react"
import { Dialog as DialogPrimitive } from "radix-ui"
import { Check } from "@/app/components/icons"
import { useLocaleDisplayPreferences, type CurrencyCode } from "@/app/components/display-preferences"
import {
  filterPickerRows,
  LocalePickerRowText,
  useCurrencyPickerRows,
  useLanguagePickerRows,
  type LocalePickerRow,
} from "@/app/components/locale-picker-rows"
import { UnderlineTabStrip } from "@/app/components/tab-primitives"
import { PanelSearch } from "@/app/lib/ui/panel-search"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { focusPanelOnOpen, usePanelDismiss, type PanelControl } from "./use-deferred-panel"

type Tab = "language" | "currency"

const ROW_CLASS =
  "flex h-11 w-full items-center gap-3 rounded-lg px-3 text-start text-[14px] text-foreground outline-none transition-colors hover:bg-hover focus-visible:bg-hover"

/** The header's globe: a side panel like Notifications, with a Language tab and a Currency tab, each with its own search. */
export function LanguageMenu({ control }: { control: PanelControl }) {
  const { t } = useTranslation()
  const { language, setLanguage, currency, setCurrency } = useLocaleDisplayPreferences()
  const dismiss = usePanelDismiss(control)
  const languageRows = useLanguagePickerRows(language, "size-4 shrink-0")
  const currencyRows = useCurrencyPickerRows(language, "size-4 shrink-0")
  const [tab, setTab] = useState<Tab>("language")
  const [query, setQuery] = useState("")

  // Each opening starts with an empty search (the header's globe opens it, not this dialog's own trigger).
  useEffect(() => {
    if (control.open) setQuery("")
  }, [control.open])

  const pickTab = (next: Tab) => {
    setTab(next)
    setQuery("")
  }

  const list = (rows: readonly LocalePickerRow[], current: string, pick: (id: string) => void) => {
    const shown = filterPickerRows(rows, query)
    if (shown.length === 0) {
      return <p className="px-3 py-6 text-center text-[13px] text-muted-foreground">{t("No results found")}</p>
    }
    return (
      <ul className="space-y-0.5">
        {shown.map((row) => (
          <li key={row.id}>
            <button
              type="button"
              aria-pressed={row.id === current}
              onClick={() => pick(row.id)}
              className={cn(ROW_CLASS, row.id === current && "bg-hover")}
            >
              {row.icon}
              <LocalePickerRowText row={row} />
              {row.id === current ? <Check aria-label={t("Selected")} className="size-4 shrink-0 text-brand" /> : null}
            </button>
          </li>
        ))}
      </ul>
    )
  }

  return (
    <DialogPrimitive.Root open={control.open} onOpenChange={control.onOpenChange} modal={false}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onOpenAutoFocus={focusPanelOnOpen}
          {...dismiss}
          {...control.overlay.instantProps}
          data-testid="language-currency-panel"
          className="fixed bottom-8 end-0 top-12 z-40 flex w-[380px] max-w-[100vw] flex-col border-s border-border bg-background outline-none data-[state=open]:animate-in data-[state=open]:slide-in-from-right-4 rtl:data-[state=open]:slide-in-from-left-4 data-[state=open]:fade-in-0"
        >
          <DialogPrimitive.Title className="sr-only">{t(tab === "language" ? "Language" : "Currency")}</DialogPrimitive.Title>
          <UnderlineTabStrip<Tab>
            items={[
              { id: "language", label: t("Language") },
              { id: "currency", label: t("Currency") },
            ]}
            value={tab}
            onChange={pickTab}
            ariaLabel={`${t("Language")} · ${t("Currency")}`}
            className="shrink-0 px-4 pt-3"
            listClassName="justify-start gap-6 sm:gap-6"
          />
          <div className="shrink-0 px-3 pb-1 pt-3">
            <PanelSearch
              key={tab}
              value={query}
              onChange={setQuery}
              placeholder={t("Search")}
              autoFocus
              className="rounded-lg border-b-0 bg-hover"
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3" role="tabpanel">
            {tab === "language"
              ? list(languageRows, language, (code) => setLanguage(code as typeof language))
              : list(currencyRows, currency, (code) => setCurrency(code as CurrencyCode))}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
