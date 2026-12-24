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
  MoreHorizontal,
  Settings,
  SunMedium,
} from "@/app/components/icons"
import { PANEL_SEPARATOR_CLASS } from "@/app/components/card-surface-tokens"
import { CurrencyFlag } from "@/app/components/currency-flag"
import { CURRENCY_OPTIONS, LANGUAGE_OPTIONS, useLocaleDisplayPreferences } from "@/app/components/display-preferences"
import { LANGUAGE_NATIVE_NAMES, LanguageFlag } from "@/app/components/language-flag"
import { useTheme, type Theme } from "@/app/components/theme-provider"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { cn } from "@/lib/utils"
import { HeaderPanel } from "./header-panel"
import { NetworkModeSwitch } from "./network-switch"
// In this sheet's own chunk, not lazy: a lazy part opened the sheet on its four rows, then grew it to the full layout
// mid-slide (Josue, 23 Dec: "it gives you a different version first"). The chunk loads when the page is idle.
import { NotificationsSheetSections, useWarmNotificationsSheet } from "./notifications-panel"

const loadSettingsSections = () => import("./settings-sections")
const SettingsSections = lazy(() => loadSettingsSections().then((mod) => ({ default: mod.SettingsSections })))

/** The phone header's round buttons: a 36px circle with the hairline border, the icon in the text colour. */
export const HEADER_ROUND_BUTTON_CLASS =
  "inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-border text-foreground outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand/40 data-[state=open]:bg-hover [-webkit-tap-highlight-color:transparent]"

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

/** Taller than the other sheets at rest (it carries the wallet's notifications), and never under the header. */
const MORE_SHEET_REST_MAX = "min(85dvh, calc(100dvh - 4rem))"

const ROW_CLASS =
  "flex h-12 w-full items-center gap-3 rounded-lg px-3 text-start text-[15px] text-foreground outline-none transition-colors hover:bg-hover focus-visible:bg-hover"
const ICON_CLASS = "size-[18px] shrink-0 text-muted-foreground"

type PickItem = { id: string; label: ReactNode; icon: ReactNode; lang?: string }

/**
 * The phone header's "⋯" (Josue, 23 Dec, after pro.aave.com's phone header), in groups split by a line:
 * Network (Sandbox | Sepolia, switched in place); with a wallet, the notifications' Summary and Needs you; Theme,
 * Language, Currency and Settings, each opening its list in the same sheet; with a wallet, the health card, two
 * Things to watch and View portfolio. Signed out it is Network and the four rows. There is no separate
 * Notifications view: this sheet is the phone's notifications.
 */
export function HeaderMoreSheet({ initialOpen = false }: { initialOpen?: boolean }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(initialOpen)
  const [view, setView] = useState<View>("root")
  const { theme, setTheme } = useTheme()
  const { language, setLanguage, currency, setCurrency } = useLocaleDisplayPreferences()
  const networkMode = useNetworkMode()
  // Mounted (closed) from the page's idle moment: the notifications' numbers are read now, so the first open shows them.
  useWarmNotificationsSheet()
  // Settings' list too, so opening it never shows an empty block first.
  useEffect(() => {
    void loadSettingsSections().catch(() => undefined)
  }, [])

  // Back to the root view as the sheet opens, not as it closes: a view swapped during the exit slide resized the sheet
  // on its way down.
  const onOpenChange = (next: boolean) => {
    setOpen(next)
    if (next) setView("root")
  }
  const close = () => onOpenChange(false)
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
              <span lang={item.lang} className="flex-1 truncate">
                {item.label}
              </span>
              {item.id === current ? <Check aria-hidden className="size-4 text-foreground" /> : null}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )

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
        return pickList(
          LANGUAGE_OPTIONS.map((option) => ({
            id: option.code,
            label: LANGUAGE_NATIVE_NAMES[option.code],
            lang: option.code.toLowerCase(),
            icon: <LanguageFlag code={option.code} className="size-5 shrink-0" />,
          })),
          language,
          (code) => setLanguage(code as typeof language),
        )
      case "currency":
        return pickList(
          CURRENCY_OPTIONS.map((option) => ({
            id: option.code,
            label: option.label,
            icon: <CurrencyFlag code={option.code} className="size-5 shrink-0" />,
          })),
          currency,
          (code) => setCurrency(code as typeof currency),
        )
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
                  {/* "You're on", not "Network" (Josue, 23 Dec): a heading word read as the whole sheet's title. */}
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
      onOpenChange={onOpenChange}
      title={t(TITLES[view])}
      labelledBy="header-more-title"
      testId="header-more-sheet"
      restMax={MORE_SHEET_REST_MAX}
      // A view the visitor opens, or a network switched from the sheet, eases it to its new height; nothing else does.
      view={`${view}:${networkMode ?? ""}`}
      trigger={
        <button type="button" aria-label={t("More")} title={t("More")} className={HEADER_ROUND_BUTTON_CLASS}>
          <MoreHorizontal aria-hidden className="size-[18px]" />
        </button>
      }
    >
      <div className="px-2">{body()}</div>
    </HeaderPanel>
  )
}
