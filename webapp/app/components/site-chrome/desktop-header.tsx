"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useCallback, useLayoutEffect, useRef, useState } from "react"
import { Moon, SunMedium } from "@/app/components/icons"
import { BrandIcon, BrandLogo } from "@/app/components/brand-logo"
import { LazySearchCommand } from "@/app/components/lazy-search-command"
import { useTheme } from "@/app/components/theme-provider"
import { WalletControl } from "@/app/components/wallet-control"
import { useIntentPrefetch, useNavigationPrefetch } from "@/app/components/navigation-prefetch"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useHydrated } from "@/app/lib/siwe/use-siwe-auth"
import { cn } from "@/lib/utils"
import { HEADER_ICON_BUTTON_CLASS } from "./chrome-styles"
import { DeferredLanguageMenu, DeferredSettingsMenu, NotificationsButton } from "./deferred-panels"
import { NetworkModeSwitch } from "./network-switch"
import { HEADER_NAV_LINKS, isNavLinkActive } from "./site-links"

/**
 * A menu link. Its side padding (4px, 9px from xl) is the most the header can give: with the network switch, the "+"
 * and every icon, the longest menus (Portuguese, Hindi) fill it to within ~10px at 1024 and 1280px.
 */
const NAV_LINK_CLASS =
  "relative inline-flex h-full shrink-0 items-center whitespace-nowrap px-1 text-[13px] leading-5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40 xl:px-[9px] xl:text-[14px]"

export function ThemeToggleButton() {
  const { t } = useTranslation()
  const { resolvedTheme, setTheme } = useTheme()
  const hydrated = useHydrated()
  const dark = hydrated && resolvedTheme === "dark"
  const label = dark ? t("Switch to light mode") : t("Switch to dark mode")
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(HEADER_ICON_BUTTON_CLASS, "group/theme")}
      onClick={() => setTheme(dark ? "light" : "dark")}
    >
      {/* The icon shows the current theme: a sun in light mode, a moon in dark mode. CSS picks it from the class
          the theme script sets on <html> before paint, so the right one shows on the first frame. On hover the sun
          turns and the moon tilts (motion-safe only). */}
      <SunMedium
        aria-hidden
        data-theme-icon="light"
        className="size-[18px] motion-safe:group-hover/theme:rotate-45 dark:hidden"
      />
      <Moon
        aria-hidden
        data-theme-icon="dark"
        className="hidden size-[18px] motion-safe:group-hover/theme:-rotate-12 dark:block"
      />
    </button>
  )
}

type Bar = { left: number; width: number }

/**
 * The menu's brand underline as one bar under the current page. It moves only when a link is clicked (it glides to
 * the new page); hovering a link only darkens its text (Josue, 22 Dec). Until it has measured, the current link keeps
 * its own underline, so the first frame already shows it.
 */
function useSlidingUnderline(pathname: string) {
  const navRef = useRef<HTMLElement>(null)
  const [bar, setBar] = useState<Bar | null>(null)
  const measure = useCallback((link: Element | null | undefined) => {
    const nav = navRef.current
    if (!nav || !link) {
      setBar(null)
      return
    }
    const box = link.getBoundingClientRect()
    const navBox = nav.getBoundingClientRect()
    const inset = parseFloat(getComputedStyle(link).paddingInlineStart) || 0
    setBar({ left: box.left - navBox.left + inset, width: box.width - inset * 2 })
  }, [])
  const toCurrent = useCallback(() => measure(navRef.current?.querySelector('[aria-current="page"]')), [measure])
  useLayoutEffect(() => {
    toCurrent()
    window.addEventListener("resize", toCurrent)
    return () => window.removeEventListener("resize", toCurrent)
  }, [pathname, toCurrent])
  return { navRef, bar }
}

/**
 * The desktop header (lg and up): 48px, a solid full-width bottom line. Wordmark, the Sandbox | chain network switch
 * (its grey track sets it apart from the menu, so no divider follows it), the product menu with a 2px brand underline
 * on the current page, then the icon buttons and the wallet control.
 */
export function DesktopHeader({ isSignedIn }: { isSignedIn: boolean }) {
  const pathname = usePathname() || "/"
  const { t } = useTranslation()
  const prefetchNavigation = useNavigationPrefetch(isSignedIn)
  const intentPrefetch = useIntentPrefetch()
  const underline = useSlidingUnderline(pathname)

  return (
    <div className="hidden h-full min-w-0 flex-1 items-stretch gap-0 ps-3 pe-2 lg:flex xl:ps-5 xl:pe-3">
      <Link
        href="/"
        prefetch={prefetchNavigation("/")}
        aria-label={t("Home")}
        title={t("Home")}
        className="inline-flex shrink-0 items-center pe-3 [&_img]:h-[30px] [&_img]:w-auto"
      >
        <BrandLogo className="hidden xl:inline-flex" visibleFrom="xl" />
        <BrandIcon className="xl:hidden" />
      </Link>

      {/* Sandbox | chain mode. Its size is fixed (see NetworkModeSwitch), so a switch never moves what follows. */}
      <div className="flex shrink-0 items-center pe-3" data-header-network>
        <NetworkModeSwitch />
      </div>

      <nav
        ref={underline.navRef}
        aria-label={t("Primary")}
        className="relative flex min-w-0 items-stretch ps-1 xl:ps-3"
      >
        {HEADER_NAV_LINKS.map((link) => {
          const active = isNavLinkActive(pathname, link)
          const CompactIcon = link.compactIcon
          return (
            <Link
              key={link.href}
              href={link.href}
              prefetch={prefetchNavigation(link.href)}
              {...intentPrefetch(link.href)}
              aria-current={active ? "page" : undefined}
              title={CompactIcon ? t(link.label) : undefined}
              className={cn(NAV_LINK_CLASS, active ? "text-foreground" : "text-muted-foreground hover:text-foreground")}
            >
              {CompactIcon ? <CompactIcon className="size-[18px] xl:hidden" aria-hidden /> : null}
              {/* Below xl a link with a compact icon shows the icon alone; the label stays for screen readers. */}
              <span className={CompactIcon ? "sr-only xl:not-sr-only" : undefined}>{t(link.label)}</span>
              {active && !underline.bar ? (
                <span aria-hidden className="absolute inset-x-1 -bottom-px h-0.5 bg-brand xl:inset-x-[9px]" />
              ) : null}
            </Link>
          )
        })}
        {underline.bar ? (
          <span
            aria-hidden
            data-nav-underline="current"
            className="pointer-events-none absolute -bottom-px left-0 h-0.5 bg-brand transition-[transform,width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
            style={{ width: underline.bar.width, transform: `translateX(${underline.bar.left}px)` }}
          />
        ) : null}
      </nav>

      <div className="ms-auto flex shrink-0 items-center gap-0.5 ps-2 xl:gap-1" data-header-end>
        {/* A search field from 1440px, the icon below it: see SearchTrigger for the width it needs. */}
        <LazySearchCommand tone="header" />
        <NotificationsButton />
        <ThemeToggleButton />
        <DeferredLanguageMenu />
        <DeferredSettingsMenu />
        <div className="ms-1.5 flex shrink-0 xl:ms-2">
          <WalletControl size="desktop" />
        </div>
      </div>
    </div>
  )
}
