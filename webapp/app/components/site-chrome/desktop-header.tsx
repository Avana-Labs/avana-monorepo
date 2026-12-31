"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useCallback, useLayoutEffect, useRef, useState } from "react"
import { Moon, SunMedium } from "@/app/components/icons"
import { BrandIcon } from "@/app/components/brand-logo"
import { LazySearchCommand } from "@/app/components/lazy-search-command"
import { useTheme } from "@/app/components/theme-provider"
import { WalletControl } from "@/app/components/wallet-control"
import { useIntentPrefetch, useNavigationPrefetch } from "@/app/components/navigation-prefetch"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useHydrated } from "@/app/lib/siwe/use-siwe-auth"
import { cn } from "@/lib/utils"
import { HEADER_ICON_BUTTON_CLASS } from "./chrome-styles"
import { DeferredLanguageMenu, NotificationsButton, RouterApprovalsWarmer } from "./deferred-panels"
import { NetworkModeSwitch } from "./network-switch"
import { VoiceLiveDot } from "@/app/components/voice-live-dot"
import { HEADER_NAV_LINKS, isNavLinkActive } from "./site-links"

// Under 1280px the links get 8px each side; at 1024px the longest labels (French, Portuguese, Spanish) only fit beside the Sandbox chip with 4px.
const NAV_LINK_CLASS =
  "relative inline-flex h-full shrink-0 items-center whitespace-nowrap px-2 text-[13px] leading-5 [&:lang(pt)]:px-1 [&:lang(fr)]:px-1 [&:lang(es)]:px-1 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40 xl:px-[9px] xl:text-[14px] xl:[&:lang(pt)]:px-[9px] xl:[&:lang(fr)]:px-[9px] xl:[&:lang(es)]:px-[9px]"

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

type Bar = { left: number; width: number; jump: boolean }

/** `labels` is the translator: the bar is measured again once the language's labels land, since they move every link. */
function useSlidingUnderline(pathname: string, labels: unknown) {
  const navRef = useRef<HTMLElement>(null)
  const [bar, setBar] = useState<Bar | null>(null)
  const lastPathname = useRef(pathname)
  const measure = useCallback((link: Element | null | undefined, jump: boolean) => {
    const nav = navRef.current
    if (!nav || !link) {
      setBar(null)
      return
    }
    const box = link.getBoundingClientRect()
    const navBox = nav.getBoundingClientRect()
    const inset = parseFloat(getComputedStyle(link).paddingInlineStart) || 0
    setBar({ left: box.left - navBox.left + inset, width: box.width - inset * 2, jump })
  }, [])
  const toCurrent = useCallback(
    (jump: boolean) => measure(navRef.current?.querySelector('[aria-current="page"]'), jump),
    [measure],
  )
  useLayoutEffect(() => {
    // Slides only to a new page; new labels on the same page put it in place at once.
    toCurrent(lastPathname.current === pathname)
    lastPathname.current = pathname
    const onResize = () => toCurrent(true)
    window.addEventListener("resize", onResize)
    const nav = navRef.current
    let first = true
    const observer =
      nav && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            if (first) first = false
            else onResize()
          })
        : null
    if (nav) observer?.observe(nav)
    const current = nav?.querySelector('[aria-current="page"]')
    if (current) observer?.observe(current)
    return () => {
      window.removeEventListener("resize", onResize)
      observer?.disconnect()
    }
  }, [pathname, labels, toCurrent])
  return { navRef, bar }
}

export function DesktopHeader({ isSignedIn }: { isSignedIn: boolean }) {
  const pathname = usePathname() || "/"
  const { t } = useTranslation()
  const prefetchNavigation = useNavigationPrefetch(isSignedIn)
  const intentPrefetch = useIntentPrefetch()
  const underline = useSlidingUnderline(pathname, t)

  return (
    <div className="hidden h-full min-w-0 flex-1 items-stretch gap-0 ps-3 pe-2 lg:flex xl:ps-5 xl:pe-3">
      <Link
        href="/"
        prefetch={prefetchNavigation("/")}
        aria-label={t("Home")}
        title={t("Home")}
        className="inline-flex shrink-0 items-center pe-2 xl:pe-3 [&_img]:h-[30px] [&_img]:w-auto"
      >
        <BrandIcon />
      </Link>

      {/* Sandbox | chain mode. Its size is fixed (see NetworkModeSwitch), so a switch never moves what follows. */}
      <div className="flex shrink-0 items-center pe-2 xl:pe-3" data-header-network>
        <NetworkModeSwitch />
      </div>

      <nav
        ref={underline.navRef}
        aria-label={t("Primary")}
        className="relative flex min-w-0 items-stretch ps-1 xl:ps-3"
      >
        {HEADER_NAV_LINKS.map((link) => {
          const active = isNavLinkActive(pathname, link)
          return (
            <Link
              key={link.href}
              href={link.href}
              prefetch={prefetchNavigation(link.href)}
              {...intentPrefetch(link.href)}
              aria-current={active ? "page" : undefined}
              className={cn(NAV_LINK_CLASS, active ? "text-foreground" : "text-muted-foreground hover:text-foreground")}
            >
              {t(link.label)}
              {link.href === "/ask" ? <VoiceLiveDot className="end-0 top-1/2 -translate-y-[9px]" /> : null}
              {active && !underline.bar ? (
                <span aria-hidden className="absolute inset-x-2 -bottom-px h-0.5 bg-brand [&:lang(pt)]:inset-x-1 [&:lang(fr)]:inset-x-1 [&:lang(es)]:inset-x-1 xl:inset-x-[9px] xl:[&:lang(pt)]:inset-x-[9px] xl:[&:lang(fr)]:inset-x-[9px] xl:[&:lang(es)]:inset-x-[9px]" />
              ) : null}
            </Link>
          )
        })}
        {underline.bar ? (
          <span
            aria-hidden
            data-nav-underline="current"
            className={cn(
              "pointer-events-none absolute -bottom-px left-0 h-0.5 bg-brand transition-[transform,width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
              underline.bar.jump && "transition-none",
            )}
            style={{ width: underline.bar.width, transform: `translateX(${underline.bar.left}px)` }}
          />
        ) : null}
      </nav>

      {/* When a language leaves the row short of room, this side gives way first, before the links: the Sandbox's chip
          takes its words onto two lines (see AccountTrigger). */}
      <div className="ms-auto flex shrink-[1000] items-center gap-0.5 ps-2 xl:gap-1" data-header-end>
        {/* A search field from 1440px, the icon below it: see SearchTrigger for the width it needs. */}
        <LazySearchCommand tone="header" />
        {/* The one-press theme button first, then the three that open a side panel (globe, bell, wallet) together
            at the end their panels slide in from, the bell's unread dot beside the account. */}
        <ThemeToggleButton />
        <DeferredLanguageMenu />
        <NotificationsButton />
        <RouterApprovalsWarmer />
        <div className="ms-1.5 flex xl:ms-2">
          <WalletControl size="desktop" />
        </div>
      </div>
    </div>
  )
}
