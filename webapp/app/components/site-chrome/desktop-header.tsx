"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { MoonStar, Sparkles, SunMedium } from "@/app/components/icons"
import { BrandIcon, BrandLogo } from "@/app/components/brand-logo"
import { LazySearchCommandIconOnly } from "@/app/components/lazy-search-command"
import { useTheme } from "@/app/components/theme-provider"
import { WalletControl } from "@/app/components/wallet-control"
import { useNavigationPrefetch } from "@/app/components/navigation-prefetch"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useHydrated } from "@/app/lib/siwe/use-siwe-auth"
import { cn } from "@/lib/utils"
import { HEADER_DIVIDER_CLASS, HEADER_ICON_BUTTON_CLASS } from "./chrome-styles"
import {
  DeferredLanguageMenu,
  DeferredMoreMenu,
  DeferredNetworkPicker,
  DeferredSettingsMenu,
  NotificationsButton,
} from "./deferred-panels"
import { HEADER_NAV_LINKS, isNavLinkActive } from "./site-links"

const NAV_LINK_CLASS =
  "relative inline-flex h-full shrink-0 items-center whitespace-nowrap px-2 text-[14px] leading-5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40 xl:px-2.5"

function ThemeToggleButton() {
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
      className={HEADER_ICON_BUTTON_CLASS}
      onClick={() => setTheme(dark ? "light" : "dark")}
    >
      {dark ? <SunMedium className="size-[18px]" /> : <MoonStar className="size-[18px]" />}
    </button>
  )
}

/**
 * The desktop header (lg and up): 48px, a solid full-width bottom line. Wordmark, the network picker between two
 * full-height dividers, the product menu with a 2px brand underline on the current page, then the icon buttons and
 * the wallet control.
 */
export function DesktopHeader({ isSignedIn }: { isSignedIn: boolean }) {
  const pathname = usePathname() || "/"
  const { t } = useTranslation()
  const prefetchNavigation = useNavigationPrefetch(isSignedIn)

  return (
    <div className="hidden h-full min-w-0 flex-1 items-stretch gap-0 ps-4 pe-3 lg:flex xl:ps-5">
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

      <span aria-hidden className={HEADER_DIVIDER_CLASS} />
      <DeferredNetworkPicker />
      <span aria-hidden className={HEADER_DIVIDER_CLASS} />

      <nav aria-label={t("Primary")} className="flex min-w-0 items-stretch ps-2 xl:ps-3">
        {HEADER_NAV_LINKS.map((link) => {
          const active = isNavLinkActive(pathname, link)
          return (
            <Link
              key={link.href}
              href={link.href}
              prefetch={prefetchNavigation(link.href)}
              aria-current={active ? "page" : undefined}
              className={cn(
                NAV_LINK_CLASS,
                link.tone === "brand"
                  ? "gap-1 text-brand hover:text-brand/80"
                  : active
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground",
              )}
            >
              {link.tone === "brand" ? <Sparkles className="size-4" aria-hidden /> : null}
              {t(link.label)}
              {active ? (
                <span aria-hidden className="absolute inset-x-2 -bottom-px h-0.5 bg-brand xl:inset-x-2.5" />
              ) : null}
            </Link>
          )
        })}
        <DeferredMoreMenu linkClassName={cn(NAV_LINK_CLASS, "text-muted-foreground hover:text-foreground")} />
      </nav>

      <div className="ms-auto flex shrink-0 items-center gap-1">
        <LazySearchCommandIconOnly tone="header" />
        <NotificationsButton />
        <ThemeToggleButton />
        <DeferredLanguageMenu />
        <DeferredSettingsMenu />
        <div className="ms-2 flex shrink-0">
          <WalletControl size="desktop" />
        </div>
      </div>
    </div>
  )
}
