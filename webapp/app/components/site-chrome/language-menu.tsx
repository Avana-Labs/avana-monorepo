"use client"

import { useEffect, useState } from "react"
import { Dialog as DialogPrimitive } from "radix-ui"
import { Check } from "@/app/components/icons"
import { useLocaleDisplayPreferences, type CurrencyCode } from "@/app/components/display-preferences"
import {
  filterPickerRows,
  foldForSearch,
  LocalePickerRowText,
  useCurrencyPickerRows,
  useLanguagePickerRows,
  type LocalePickerRow,
} from "@/app/components/locale-picker-rows"
import { UnderlineTabStrip } from "@/app/components/tab-primitives"
import { PanelSearch } from "@/app/lib/ui/panel-search"
import { PORTFOLIO_TAB_CLASS } from "@/app/lib/ui/type-scale"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { localIconSrc } from "@/app/lib/local-asset-icons"
import { availableNetworkModes } from "@/app/lib/network-mode/modes"
import { networkSwitchTabs, useNetworkModePick } from "./network-switch"
import { focusPanelOnOpen, usePanelDismiss, type PanelControl } from "./use-deferred-panel"

type Tab = "language" | "currency" | "network"

const ROW_CLASS =
  "flex h-11 w-full items-center gap-3 rounded-lg px-3 text-start text-[14px] text-foreground outline-none transition-colors hover:bg-hover focus-visible:bg-hover"

/** The networks Avana is headed to, in the order of their DEX liquidity: shown, not yet picked. */
const COMING_NETWORKS: readonly { name: string; icon?: string; when: string }[] = [
  { name: "Ethereum", icon: "/asset-icons/eth.png", when: "Q1 2027" },
  { name: "BNB Chain", icon: "/asset-icons/bnb.png", when: "Soon" },
  { name: "Solana", icon: "/asset-icons/sol.png", when: "Soon" },
  { name: "Base", icon: "/asset-icons/base.png", when: "Soon" },
  { name: "Hyperliquid", icon: "/asset-icons/hyperliquid.png", when: "Soon" },
  { name: "Arbitrum", icon: "/asset-icons/arb.png", when: "Soon" },
  { name: "Polygon", icon: "/asset-icons/polygon.png", when: "Soon" },
  { name: "Avalanche", icon: "/asset-icons/avalanche.png", when: "Soon" },
]

function NetworkMark({ name, src, invert = false }: { name: string; src?: string; invert?: boolean }) {
  if (!src) {
    return (
      <span aria-hidden className="grid size-4 shrink-0 place-items-center rounded-full bg-muted text-[9px] font-medium text-muted-foreground">
        {name.slice(0, 1)}
      </span>
    )
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" width={16} height={16} className={cn("size-4 shrink-0 rounded-full", invert && "dark:invert")} />
}

/** The Network tab: the networks to switch to now (the header's Sandbox | Sepolia switch, in step with it), then those coming. */
function NetworkList({ query }: { query: string }) {
  const { t } = useTranslation()
  const { current, shown, pick } = useNetworkModePick()
  const modes = availableNetworkModes()
  const match = (name: string) => !query.trim() || foldForSearch(name).includes(foldForSearch(query.trim()))
  const live = (current ? networkSwitchTabs(current) : [])
    // Sandbox reads as Practice Mode here, as on the wallet button.
    .map((tab) => ({ ...tab, name: tab.id === "sandbox" ? t("Practice Mode") : (modes.find((mode) => mode.id === tab.id)?.label ?? tab.label) }))
    .filter((tab) => match(tab.name) || match(tab.label))
  const coming = COMING_NETWORKS.filter((network) => match(network.name))
  if (live.length === 0 && coming.length === 0) {
    return <p className="px-3 py-6 text-center text-[13px] text-muted-foreground">{t("No results found")}</p>
  }
  const heading = "px-3 pb-1 pt-3 text-[12px] font-medium text-muted-foreground"
  return (
    <>
      {live.length > 0 ? (
        <section>
          <h3 className={heading}>{t("Available now")}</h3>
          <ul className="space-y-0.5">
            {live.map((tab) => (
              <li key={tab.id}>
                <button
                  type="button"
                  aria-pressed={tab.id === shown}
                  onClick={() => pick(tab.id)}
                  className={cn(ROW_CLASS, tab.id === shown && "bg-hover")}
                >
                  <NetworkMark name={tab.name} src={tab.icon} invert={tab.id === "sandbox"} />
                  <span className="min-w-0 flex-1 truncate">{tab.name}</span>
                  {tab.id === shown ? <Check aria-label={t("Selected")} className="size-4 shrink-0 text-brand" /> : null}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {coming.length > 0 ? (
        <section>
          <h3 className={heading}>{t("Coming soon")}</h3>
          <ul className="space-y-0.5">
            {coming.map((network) => (
              <li key={network.name} className={cn(ROW_CLASS, "cursor-default hover:bg-transparent")} aria-disabled="true">
                <NetworkMark name={network.name} src={network.icon ? localIconSrc(network.icon) : undefined} />
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{network.name}</span>
                <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] leading-4 text-muted-foreground">{network.when === "Soon" ? t("Soon") : network.when}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  )
}

/** The header's globe: a side panel like Notifications, with Language, Currency and Network tabs, each with its own search. */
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
          <DialogPrimitive.Title className="sr-only">{t(tab === "language" ? "Language" : tab === "currency" ? "Currency" : "Network")}</DialogPrimitive.Title>
          <UnderlineTabStrip<Tab>
            items={[
              { id: "language", label: t("Language") },
              { id: "currency", label: t("Currency") },
              { id: "network", label: t("Network") },
            ]}
            value={tab}
            onChange={pickTab}
            ariaLabel={`${t("Language")} · ${t("Currency")} · ${t("Network")}`}
            className="shrink-0 px-4 pt-3"
            listClassName="justify-start gap-6 sm:gap-6"
            // The same size as Portfolio's tabs.
            tabClassName={PORTFOLIO_TAB_CLASS}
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
            {tab === "language" ? (
              list(languageRows, language, (code) => setLanguage(code as typeof language))
            ) : tab === "currency" ? (
              list(currencyRows, currency, (code) => setCurrency(code as CurrencyCode))
            ) : (
              <NetworkList query={query} />
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
