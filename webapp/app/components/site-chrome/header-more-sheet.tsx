"use client"

import { lazy, Suspense, useEffect, useState, type ReactNode } from "react"
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Coins,
  GlobeOutline,
  Monitor,
  Moon,
  Settings,
  SunMedium,
} from "@/app/components/icons"
import { PANEL_SEPARATOR_CLASS } from "@/app/components/card-surface-tokens"
import { LANGUAGE_OPTIONS, useLocaleDisplayPreferences } from "@/app/components/display-preferences"
import { LANGUAGE_NATIVE_NAMES } from "@/app/components/language-flag"
import {
  filterPickerRows,
  LocalePickerRowText,
  useCurrencyPickerRows,
  useLanguagePickerRows,
  type LocalePickerRow,
} from "@/app/components/locale-picker-rows"
import { PanelSearch } from "@/app/lib/ui/panel-search"
import { useTheme, type Theme } from "@/app/components/theme-provider"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { cn } from "@/lib/utils"
import { HeaderPanel } from "./header-panel"
import { NetworkModeSwitch } from "./network-switch"
import { NotificationsSheetSections, useWarmNotificationsSheet } from "./notifications-panel"
import type { PanelControl } from "./use-deferred-panel"

const loadSettingsSections = () => import("./settings-sections")
const SettingsSections = lazy(() => loadSettingsSections().then((mod) => ({ default: mod.SettingsSections })))

const THEMES: { id: Theme; label: string; Icon: typeof Monitor }[] = [
  { id: "system", label: "System", Icon: Monitor },
  { id: "light", label: "Light", Icon: SunMedium },
  { id: "dark", label: "Dark", Icon: Moon },
]

type View = "root" | "theme" | "language" | "currency" | "settings"

const TITLES: Record<View, string> = {
  root: "More",
  theme: "Theme",
  language: "Language",
  currency: "Currency",
  settings: "Settings",
}

/** Where the header's "⋯" button gives way to the desktop header (header.tsx `lg:hidden`). */
const DESKTOP_QUERY = "(min-width: 1024px)"

/** Taller than the other sheets at rest (it carries the wallet's notifications), and never under the header. */
const MORE_SHEET_REST_MAX = "min(85dvh, calc(100dvh - 4rem))"

/**
 * The Language and Currency lists keep the sheet at its full height while a search narrows them: the sheet followed
 * its content down, so the search field jumped and the matches sat at the screen's foot, under the page's bottom bar.
 * The sheet's height less its padding (globals.css `.app-sheet`), a little under, so the list never scrolls for it.
 */
const SEARCH_VIEW_STYLE = { minHeight: "calc(var(--app-sheet-max, 60dvh) - 2.25rem - env(safe-area-inset-bottom))" }

const ROW_CLASS =
  "flex h-12 w-full items-center gap-3 rounded-lg px-3 text-start text-[15px] text-foreground outline-none transition-colors hover:bg-hover focus-visible:bg-hover"
const ICON_CLASS = "size-[18px] shrink-0 text-muted-foreground"

type PickItem = { id: string; label: ReactNode; icon: ReactNode }
const FLAG_CLASS = "size-5 shrink-0"

/** Signed out it is Network and the four rows. */
export function HeaderMoreSheet({ control }: { control: PanelControl }) {
  const { t } = useTranslation()
  const { open } = control
  const [view, setViewState] = useState<View>("root")
  const [query, setQuery] = useState("")
  const setView = (next: View) => {
    setQuery("")
    setViewState(next)
  }
  const [shownOpen, setShownOpen] = useState(open)
  if (shownOpen !== open) {
    setShownOpen(open)
    if (open) {
      setQuery("")
      setViewState("root")
    }
  }
  const { theme, setTheme } = useTheme()
  const { language, setLanguage, currency, setCurrency } = useLocaleDisplayPreferences()
  const networkMode = useNetworkMode()
  const languageRows = useLanguagePickerRows(language, FLAG_CLASS)
  const currencyRows = useCurrencyPickerRows(language, FLAG_CLASS)
  useWarmNotificationsSheet()
  // Settings' list too, so opening it never shows an empty block first.
  useEffect(() => {
    void loadSettingsSections().catch(() => undefined)
  }, [])

  const close = () => control.onOpenChange(false)
  // A phone sheet: the "⋯" button is gone from 1024px, so a window widened that far closes it.
  const onOpenChange = control.onOpenChange
  useEffect(() => {
    if (!open || typeof window.matchMedia !== "function") return
    const desktop = window.matchMedia(DESKTOP_QUERY)
    const closeOnDesktop = () => {
      if (desktop.matches) onOpenChange(false)
    }
    closeOnDesktop()
    desktop.addEventListener("change", closeOnDesktop)
    return () => desktop.removeEventListener("change", closeOnDesktop)
  }, [open, onOpenChange])
  const currentLanguage = LANGUAGE_OPTIONS.find((option) => option.code === language) ?? LANGUAGE_OPTIONS[0]
  const currentTheme = THEMES.find((option) => option.id === theme) ?? THEMES[0]

  const backRow = (
    <button type="button" onClick={() => setView("root")} className={cn(ROW_CLASS, "h-10 w-auto pr-4 text-muted-foreground")}>
      <ChevronLeft aria-hidden className="size-4" />
      {t(TITLES[view])}
    </button>
  )

  const pickList = (items: PickItem[], current: string, pick: (id: string) => void) => (
    <div className="pb-4">
      {backRow}
      <ul className="space-y-0.5">
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              aria-pressed={item.id === current}
              onClick={() => {
                pick(item.id)
                setView("root")
              }}
              className={cn(ROW_CLASS, item.id === current && "bg-hover")}
            >
              {item.icon}
              <span className="flex-1 truncate">{item.label}</span>
              {item.id === current ? <Check aria-hidden className="size-4 text-foreground" /> : null}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )

  /** Language and currency: a search over both wordings, then the matching rows. */
  const searchList = (rows: readonly LocalePickerRow[], current: string, pick: (id: string) => void) => {
    const shown = filterPickerRows(rows, query)
    return (
      <div className="pb-4" style={SEARCH_VIEW_STYLE}>
        {backRow}
        <PanelSearch value={query} onChange={setQuery} placeholder={t("Search")} className="mb-1 rounded-lg border-b-0 bg-hover" />
        {shown.length === 0 ? (
          <p className="px-3 py-6 text-center text-[14px] text-muted-foreground">{t("No results found")}</p>
        ) : (
          <ul className="space-y-0.5">
            {shown.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  aria-pressed={row.id === current}
                  onClick={() => {
                    pick(row.id)
                    setView("root")
                  }}
                  className={cn(ROW_CLASS, row.id === current && "bg-hover")}
                >
                  {row.icon}
                  <LocalePickerRowText row={row} />
                  {row.id === current ? <Check aria-hidden className="size-4 shrink-0 text-foreground" /> : null}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    )
  }

  const openRow = (target: View, icon: ReactNode, value?: string) => (
    <button type="button" onClick={() => setView(target)} className={ROW_CLASS}>
      {icon}
      <span className="flex-1">{t(TITLES[target])}</span>
      {value ? <span className="text-[14px] text-muted-foreground">{value}</span> : null}
      <ChevronRight aria-hidden className={ICON_CLASS} />
    </button>
  )

  const settingRows = (
    <div data-sheet-rows="">
      {openRow("theme", <currentTheme.Icon aria-hidden className={ICON_CLASS} />, t(currentTheme.label))}
      {openRow("language", <GlobeOutline aria-hidden className={ICON_CLASS} />, LANGUAGE_NATIVE_NAMES[currentLanguage.code])}
      {openRow("currency", <Coins aria-hidden className={ICON_CLASS} />, currency)}
      {openRow("settings", <Settings aria-hidden className={ICON_CLASS} />)}
    </div>
  )

  function body() {
    switch (view) {
      case "theme":
        return pickList(
          THEMES.map(({ id, label, Icon }) => ({ id, label: t(label), icon: <Icon aria-hidden className={ICON_CLASS} /> })),
          theme,
          (id) => setTheme(id as Theme),
        )
      case "language":
        return searchList(languageRows, language, (code) => setLanguage(code as typeof language))
      case "currency":
        return searchList(currencyRows, currency, (code) => setCurrency(code as typeof currency))
      case "settings":
        return (
          <div className="pb-4">
            {backRow}
            <Suspense fallback={<div className="h-40" />}>
              <SettingsSections slim />
            </Suspense>
          </div>
        )
      default:
        return (
          <div className="pb-4 pt-2">
            {networkMode ? (
              <>
                <div className="flex h-12 items-center justify-between gap-3 px-3" data-network-row="">
                  {/* "You're on", not "Network": a heading word read as the whole sheet's title. */}
                  <span className="text-[15px] text-foreground">{t("You're on")}</span>
                  <NetworkModeSwitch variant="menu" />
                </div>
                <div aria-hidden className={PANEL_SEPARATOR_CLASS} />
              </>
            ) : null}
            <NotificationsSheetSections onClose={close} middle={settingRows} />
          </div>
        )
    }
  }

  return (
    <HeaderPanel
      variant="sheet"
      open={open}
      onOpenChange={control.onOpenChange}
      control={control}
      title={t(TITLES[view])}
      labelledBy="header-more-title"
      testId="header-more-sheet"
      restMax={MORE_SHEET_REST_MAX}
      view={`${view}:${networkMode ?? ""}`}
    >
      <div className="px-2">{body()}</div>
    </HeaderPanel>
  )
}
