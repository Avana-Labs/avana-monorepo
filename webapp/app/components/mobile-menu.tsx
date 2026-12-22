"use client"

// One list drives both menus: the phone menu shows the desktop header's items, in its order. The reference links
// sit in the Settings sheet, which renders the desktop gear panel's sections.
import { HEADER_NAV_LINKS, isNavLinkActive } from "./site-chrome/site-links"

import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  Check,
  ChevronRight,
  Coins,
  Bell,
  Globe2,
  GlobeOutline,
  Moon,
  Settings,
  SunMedium,
} from "@/app/components/icons"
import type { ReactNode } from "react"
import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { Switch } from "@/components/ui/switch"
import { SheetHandle, useSheetDrag } from "@/components/ui/sheet-drag"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { CurrencyFlag } from "./currency-flag"
import { CURRENCY_OPTIONS, LANGUAGE_OPTIONS, useLocaleDisplayPreferences } from "./display-preferences"
import { useTheme } from "./theme-provider"
import { OVERLAY_SCRIM_CLASS } from "./card-surface-tokens"
import { useIntentPrefetch, useNavigationPrefetch } from "./navigation-prefetch"
import { MenuToggleIcon } from "./menu-toggle-icon"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { NetworkModeSwitch } from "./site-chrome/network-switch"
import { useUnreadNotifications } from "./site-chrome/unread-notifications"

// The Notifications and Settings sheets share the desktop panels' content, loaded when a sheet opens.
const NotificationsPanel = lazy(() =>
  import("./site-chrome/notifications-panel").then((mod) => ({ default: mod.NotificationsPanel })),
)
const SettingsSections = lazy(() =>
  import("./site-chrome/settings-sections").then((mod) => ({ default: mod.SettingsSections })),
)

type MobileMenuView = "root" | "language" | "currency" | "notifications" | "settings"

type MobileMenuProps = {
  initialOpen?: boolean
}

/**
 * Phone / tablet site menu. It opens BELOW the real header (which stays visible and live: search,
 * Ask AI and the wallet control keep working), and this component's own toggle morphs from three
 * bars to an X in place — there is no second header or separate close button.
 */
export function MobileMenu({ initialOpen = false }: MobileMenuProps) {
  const { isSignedIn } = useSiweAuth()
  const prefetchNavigation = useNavigationPrefetch(isSignedIn)
  const intentPrefetch = useIntentPrefetch()
  const [open, setOpen] = useState(initialOpen)
  const [renderMenu, setRenderMenu] = useState(initialOpen)
  const [isShown, setIsShown] = useState(false)
  const [settingsIntroActive, setSettingsIntroActive] = useState(false)
  const [view, setView] = useState<MobileMenuView>("root")
  const [mounted, setMounted] = useState(false)
  // The open sub-sheet is leaving: it plays the shared slide-out before the view goes back to the menu.
  const [sheetClosing, setSheetClosing] = useState(false)
  const menuButtonRef = useRef<HTMLButtonElement | null>(null)
  const restoreFocusRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef<() => void>(() => {})
  const pathname = usePathname()
  const previousPathnameRef = useRef(pathname)
  const { resolvedTheme, setTheme } = useTheme()
  const { language, setLanguage, currency, setCurrency } = useLocaleDisplayPreferences()
  const { t } = useTranslation()
  const accentClass = "text-[#01AACF]"

  useEffect(() => {
    setMounted(true)
  }, [])

  useEffect(() => {
    // The lazy trigger mounts this component with initialOpen on the first tap.
    // Close only on an actual navigation, not on that initial mount.
    if (previousPathnameRef.current === pathname) return
    previousPathnameRef.current = pathname
    setOpen(false)
    setRenderMenu(false)
    setIsShown(false)
    setSettingsIntroActive(false)
    setView("root")
    setSheetClosing(false)
  }, [pathname])

  useEffect(() => {
    if (!open) {
      if (!renderMenu) {
        setIsShown(false)
        setSettingsIntroActive(false)
      }
      return
    }

    setSettingsIntroActive(true)
    const frame = window.requestAnimationFrame(() => {
      setIsShown(true)
    })
    const timer = window.setTimeout(() => {
      setSettingsIntroActive(false)
    }, 820)

    return () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [open, renderMenu])

  useEffect(() => {
    if (!renderMenu) {
      return
    }

    // Escape closes as the toggle does: the menu unmounts, so the page scrolls again and focus returns.
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current()
    }

    const previousOverflow = document.body.style.overflow
    const previousPaddingRight = document.body.style.paddingRight
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth
    document.body.style.overflow = "hidden"
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`
    }
    window.addEventListener("keydown", handleKeyDown)

    return () => {
      document.body.style.overflow = previousOverflow
      document.body.style.paddingRight = previousPaddingRight
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [renderMenu])

  const onClose = () => {
    setOpen(false)
    setIsShown(false)
    setSettingsIntroActive(false)
    setView("root")
    setSheetClosing(false)
    window.setTimeout(() => {
      setRenderMenu(false)
      restoreFocusRef.current?.focus()
    }, 300)
  }
  onCloseRef.current = onClose

  const onOpen = () => {
    restoreFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : menuButtonRef.current
    setRenderMenu(true)
    window.requestAnimationFrame(() => {
      setOpen(true)
    })
  }

  const mainLinks = HEADER_NAV_LINKS

  const currentLanguage = LANGUAGE_OPTIONS.find((option) => option.code === language) ?? LANGUAGE_OPTIONS[0]
  const currentCurrency = CURRENCY_OPTIONS.find((option) => option.code === currency) ?? CURRENCY_OPTIONS[0]
  // With the network-mode rollout off there is nothing to switch, so the Network row is left out.
  const networkMode = useNetworkMode()
  const unreadNotifications = useUnreadNotifications()
  const darkModeEnabled = mounted ? resolvedTheme === "dark" : false
  const isVisible = open && isShown
  const isSelectorSheetOpen = view !== "root"

  const closeSelectorSheet = () => {
    if (sheetClosing) return
    setSheetClosing(true)
    window.setTimeout(() => {
      setView("root")
      setSheetClosing(false)
    }, 260)
  }
  const selectorSheet = useSheetDrag(closeSelectorSheet)
  // The menu itself is a bottom sheet: dragged down past its grabber's threshold, it closes.
  const menuSheet = useSheetDrag(() => onCloseRef.current())

  // The rows' icons are always cyan and never sit on a box; on hover (a pointer, not a tap) they move as the desktop
  // header's do: a small grow, the bell wiggles, the gear and the sun turn. Reduced motion keeps them still.
  const rootSettingsClass =
    "group/row flex w-full items-center justify-between gap-4 text-start text-[1.2rem] font-medium leading-[1.14] text-foreground"
  // The setting rows are 22px of text 20px apart: a 44px touch area fills the gap without changing their look.
  const rootSettingsButtonClass = `tap-area-y relative ${rootSettingsClass}`
  const rootSettingsLabelClass = "flex items-center gap-3"
  const rootSettingsIconClass = `h-[1.15rem] w-[1.15rem] stroke-[1.9] ${accentClass} transition-transform duration-200 ease-out motion-safe:group-hover/row:scale-[1.08]`
  const dividerClass = "border-brand/25 dark:border-brand/35"
  const introDelay = (index: number) => `${120 + index * 35}ms`
  const settingsIntroStyle = (index: number) =>
    settingsIntroActive
      ? {
          animationName: "mobile-menu-item-in",
          animationDuration: "300ms",
          animationTimingFunction: "ease-out",
          animationFillMode: "both" as const,
          animationDelay: introDelay(index),
        }
      : undefined

  function renderRootMenu() {
    return (
      <>
        <ol>
          {mainLinks.map((link, index) => {
            const isActive = isNavLinkActive(pathname, link)

            return (
              <li
                key={link.href}
                className={`border-b ${dividerClass} transition-all duration-300 ease-out ${
                  isVisible ? "translate-y-0 opacity-100" : "translate-y-4 opacity-0"
                }`}
                style={{ transitionDelay: introDelay(index) }}
              >
                <Link
                  href={link.href}
                  prefetch={prefetchNavigation(link.href)}
                  {...intentPrefetch(link.href)}
                  onClick={onClose}
                  className="flex items-end justify-between gap-5 py-2.5"
                >
                  <span
                    className={`text-[clamp(1.4rem,5.6vw,1.85rem)] font-normal leading-[1.04] tracking-[-0.04em] ${
                      isActive ? "text-foreground" : "text-foreground"
                    }`}
                  >
                    {t(link.label)}
                  </span>
                  <span
                    aria-hidden="true"
                    className="shrink-0 pb-0.5 text-[0.88rem] font-medium tracking-[-0.02em] text-[#01AACF]"
                  >
                    {String(index + 1).padStart(2, "0")}
                  </span>
                </Link>
              </li>
            )
          })}
        </ol>

        <ul className="mt-6 space-y-5">
          <li className="translate-y-0 opacity-100" style={settingsIntroStyle(mainLinks.length)}>
            <button type="button" onClick={() => setView("notifications")} className={rootSettingsButtonClass}>
              <span className={rootSettingsLabelClass}>
                <Bell className={`${rootSettingsIconClass} origin-top motion-safe:group-hover/row:animate-icon-wiggle`} />
                <span>{t("Notifications")}</span>
              </span>
              <span className="flex items-center gap-2 text-[1rem] text-muted-foreground">
                {unreadNotifications > 0 ? (
                  <span className="rounded-full bg-brand px-2 text-[0.8rem] text-brand-foreground">{unreadNotifications > 99 ? "99+" : unreadNotifications}</span>
                ) : null}
                <ChevronRight className="h-[1.1rem] w-[1.1rem] text-muted-foreground" />
              </span>
            </button>
          </li>
          {networkMode ? (
            <li className="translate-y-0 opacity-100" style={settingsIntroStyle(mainLinks.length + 1)}>
              {/* The header's two tabs instead of a list: Sandbox | chain mode, with the same in-place switch. */}
              <div className={rootSettingsClass} data-network-row="">
                <span className={rootSettingsLabelClass}>
                  <Globe2 className={rootSettingsIconClass} />
                  <span>{t("Network")}</span>
                </span>
                <NetworkModeSwitch variant="menu" />
              </div>
            </li>
          ) : null}
          <li className="translate-y-0 opacity-100" style={settingsIntroStyle(mainLinks.length + 2)}>
            <button type="button" onClick={() => setView("settings")} className={rootSettingsButtonClass}>
              <span className={rootSettingsLabelClass}>
                <Settings className={`${rootSettingsIconClass} motion-safe:group-hover/row:rotate-[60deg]`} />
                <span>{t("Settings")}</span>
              </span>
              <ChevronRight className="h-[1.1rem] w-[1.1rem] text-muted-foreground" />
            </button>
          </li>
          <li className="translate-y-0 opacity-100" style={settingsIntroStyle(mainLinks.length + 3)}>
            <button type="button" onClick={() => setView("language")} className={rootSettingsButtonClass}>
              <span className={rootSettingsLabelClass}>
                <GlobeOutline data-language-icon="" className={rootSettingsIconClass} />
                <span>{t("Language")}</span>
              </span>
              <span className="flex items-center gap-2 text-[1rem] text-muted-foreground">
                {currentLanguage.label}
                <ChevronRight className="h-[1.1rem] w-[1.1rem] text-muted-foreground" />
              </span>
            </button>
          </li>
          <li className="translate-y-0 opacity-100" style={settingsIntroStyle(mainLinks.length + 4)}>
            <button type="button" onClick={() => setView("currency")} className={rootSettingsButtonClass}>
              <span className={rootSettingsLabelClass}>
                <Coins className={rootSettingsIconClass} />
                <span>{t("Currency")}</span>
              </span>
              <span className="flex items-center gap-2 text-[1rem] text-muted-foreground">
                {currentCurrency.code}
                <ChevronRight className="h-[1.1rem] w-[1.1rem] text-muted-foreground" />
              </span>
            </button>
          </li>
          <li className="translate-y-0 opacity-100" style={settingsIntroStyle(mainLinks.length + 5)}>
            <div className={rootSettingsClass}>
              <span className={rootSettingsLabelClass}>
                {/* The current theme, as in the desktop header: CSS swaps sun and moon with the class set before paint. */}
                <SunMedium
                  aria-hidden
                  data-theme-icon="light"
                  className={`${rootSettingsIconClass} motion-safe:group-hover/row:rotate-45 dark:hidden`}
                />
                <Moon aria-hidden data-theme-icon="dark" className={`${rootSettingsIconClass} hidden dark:block`} />
                <span>{t("Dark Mode")}</span>
              </span>
              <Switch
                checked={darkModeEnabled}
                onCheckedChange={(checked) => setTheme(checked ? "dark" : "light")}
                aria-label={t("Dark Mode")}
                className="data-[state=checked]:bg-brand data-[state=unchecked]:bg-brand/35"
              />
            </div>
          </li>
        </ul>
        {/* Quick actions live in one place, the wallet's account panel (H16). */}
      </>
    )
  }

  // The app's one bottom sheet (globals.css `.app-sheet`): grabber only, no title row, no back arrow or X; drag it
  // down or tap the backdrop to close. Its name is for screen readers.
  function renderSelectorSheet(title: string, content: ReactNode) {
    const state = sheetClosing ? "closed" : "open"
    return (
      <>
        <button
          type="button"
          aria-label={t("Close {title} sheet").replace("{title}", title.toLowerCase())}
          onClick={closeSelectorSheet}
          data-state={state}
          className={`app-sheet-scrim absolute inset-0 ${OVERLAY_SCRIM_CLASS}`}
        />
        <div
          ref={(node) => {
            selectorSheet.sheetRef.current = node
          }}
          className={`app-sheet px-3 ${selectorSheet.dragging ? "app-sheet-dragging" : ""}`}
          style={selectorSheet.style}
          data-state={state}
          role="dialog"
          aria-modal="true"
          aria-label={t(title)}
        >
          <SheetHandle className="absolute inset-x-0 top-0 z-10" {...selectorSheet.handleProps} />
          {content}
        </div>
      </>
    )
  }

  function renderLanguageList() {
    return renderSelectorSheet(
      "Language",
      <ul className="space-y-1">
        {LANGUAGE_OPTIONS.map((option) => (
          <li key={option.code}>
            <button
              type="button"
              onClick={() => {
                setLanguage(option.code)
                closeSelectorSheet()
              }}
              className="flex w-full items-center justify-between gap-4 rounded-radius-lg px-3 py-3.5 text-start transition hover:bg-muted/60"
            >
              <span className="text-[16px] font-medium leading-tight text-foreground">{option.label}</span>
              {option.code === language ? <Check className="h-5 w-5 text-brand" /> : null}
            </button>
          </li>
        ))}
      </ul>,
    )
  }

  function renderCurrencyList() {
    return renderSelectorSheet(
      "Currency",
      <ul className="space-y-1">
        {CURRENCY_OPTIONS.map((option) => (
          <li key={option.code}>
            <button
              type="button"
              onClick={() => {
                setCurrency(option.code)
                closeSelectorSheet()
              }}
              className="flex w-full items-center justify-between gap-4 rounded-radius-lg px-3 py-3.5 text-start transition hover:bg-muted/60"
            >
              <span className="flex items-center gap-4">
                <CurrencyFlag code={option.code} className="h-6 w-6" />
                <span className="text-[16px] font-medium leading-tight text-foreground">{option.label}</span>
              </span>
              {option.code === currency ? <Check className="h-5 w-5 text-brand" /> : null}
            </button>
          </li>
        ))}
      </ul>,
    )
  }


  return (
    <>
      <button
        ref={menuButtonRef}
        type="button"
        className="inline-flex h-10 w-10 items-center justify-center text-foreground transition hover:text-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-95 [-webkit-tap-highlight-color:transparent] xl:hidden"
        aria-label={t("Toggle menu")}
        aria-expanded={open}
        aria-controls="mobile-site-nav"
        onClick={() => {
          if (open) {
            onClose()
            return
          }
          onOpen()
        }}
      >
        {/* Follows `isVisible` (a frame after mount), so a lazy first open still animates. */}
        <MenuToggleIcon open={isVisible} />
        <span className="sr-only">{t("Toggle menu")}</span>
      </button>

      {renderMenu ? (
        <div
          className={`fixed inset-x-0 bottom-0 top-14 z-[60] text-foreground xl:hidden ${
            isVisible ? "pointer-events-auto" : "pointer-events-none"
          }`}
          role="dialog"
          aria-label={t("Mobile menu")}
        >
          {/* The page stays in view behind a scrim, under the live header; a tap on it closes the menu. */}
          <button
            type="button"
            tabIndex={-1}
            aria-label={t("Close menu")}
            onClick={onClose}
            className={`absolute inset-0 ${OVERLAY_SCRIM_CLASS} transition-opacity duration-300 ease-out ${
              isVisible ? "opacity-100" : "opacity-0"
            }`}
          />
          {/* The menu rises from the bottom as a sheet, with a grabber to drag it closed. */}
          <div
            ref={(node) => {
              menuSheet.sheetRef.current = node
            }}
            data-mobile-menu-sheet=""
            className={`mobile-menu-sheet absolute inset-x-0 bottom-0 flex max-h-full flex-col overflow-hidden rounded-t-[28px] bg-background shadow-[0_-12px_48px_rgba(15,23,42,0.18)] sm:inset-x-3 ${
              menuSheet.dragging ? "mobile-menu-sheet-dragging" : ""
            }`}
            data-shown={isVisible ? "true" : "false"}
            style={menuSheet.style}
          >
            <SheetHandle className="absolute inset-x-0 top-0 z-10" {...menuSheet.handleProps} />
            <nav
              id="mobile-site-nav"
              aria-label={t("Mobile navigation")}
              className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-7 transition-[opacity,filter] duration-300 ease-out sm:px-6 ${
                isSelectorSheetOpen ? "pointer-events-none opacity-35 blur-[1px]" : ""
              }`}
            >
              {renderRootMenu()}
            </nav>
          </div>

          {view === "language" ? renderLanguageList() : null}
          {view === "currency" ? renderCurrencyList() : null}
          {view === "notifications"
            ? renderSelectorSheet(
                "Notifications",
                <div className="h-[calc(60dvh-3rem)]">
                  <Suspense fallback={null}>
                    <NotificationsPanel onClose={onClose} showHeader={false} />
                  </Suspense>
                </div>,
              )
            : null}
          {view === "settings"
            ? renderSelectorSheet(
                "Settings",
                <Suspense fallback={null}>
                  <SettingsSections />
                </Suspense>,
              )
            : null}
        </div>
      ) : null}
    </>
  )
}
