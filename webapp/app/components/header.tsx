"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { AskAssistantTrigger } from "./ask-assistant-trigger"
import { MobileHeaderBrand } from "./header-brand"
import { LazyMobileMenu } from "./lazy-mobile-menu"
import { LazySearchCommandIconOnly } from "./lazy-search-command"
import { WalletControl } from "@/app/components/wallet-control"
import { cn } from "@/lib/utils"
import { useNavigationPrefetch } from "./navigation-prefetch"
import { takeEarlyPress } from "./site-chrome/early-press"
import { DesktopHeader } from "./site-chrome/desktop-header"
import { LazyHeaderMore } from "./lazy-header-more"
import { useRememberMarketVisits } from "@/app/lib/search/recent-markets"

/** The phone header's round buttons: each icon in a 36px circle with the hairline border, black in light mode and white in dark, like the Connect pill beside them. */
const ROUND_ICON =
  "inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-border text-foreground [&>button]:size-full [&>button]:rounded-full [&_svg]:size-[18px] [&>button:hover]:bg-hover"

export function Header({ desktopOnly = false }: { desktopOnly?: boolean } = {}) {
  const { t } = useTranslation()
  const { isSignedIn } = useSiweAuth()
  const prefetchNavigation = useNavigationPrefetch(isSignedIn)
  // On Ask AI the logo sits over the icon rail, so their centres match.
  const overRail = usePathname() === "/ask"
  useRememberMarketVisits()
  const [mounted, setMounted] = useState(false)
  const [showDivider, setShowDivider] = useState(false)
  const headerRef = useRef<HTMLElement | null>(null)
  const renderMobileBrand = () => <MobileHeaderBrand />
  // Ask AI, "⋯" (network, theme, Settings), the wallet, Search, then the menu at the far end. Below 360px Ask AI gives way (the menu lists it), so the row never wraps.
  const renderMobileActions = () => (
    <>
      <span className={cn(ROUND_ICON, "max-[359px]:hidden")}>
        <AskAssistantTrigger iconOnly tone="brand" />
      </span>
      <LazyHeaderMore />
      <span className="flex items-center">
        <WalletControl size="mobile" />
      </span>
      <span className={ROUND_ICON}>
        <LazySearchCommandIconOnly tone="brand" />
      </span>
      <span className={ROUND_ICON}>
        <LazyMobileMenu />
      </span>
    </>
  )

  useEffect(() => {
    setMounted(true)
  }, [])

  // A press made before the page's code took over: `mounted` is the first render where every control is live.
  useEffect(() => {
    if (mounted) takeEarlyPress()?.click()
  }, [mounted])

  // Phone chrome: divider only after the page scrolls past the header (desktop always shows it).
  useEffect(() => {
    if (!mounted) return

    const header = headerRef.current
    const observed = typeof ResizeObserver !== "undefined" ? header : null
    // With a ResizeObserver its first callback reads the height and the scroll offset, after the browser's own layout:
    // reading them here forced a layout of the whole page right after hydration.
    let threshold = observed ? 56 : (header?.offsetHeight ?? 56)
    let pendingOffset = 0
    let frame: number | null = null

    const readScrollOffset = (target?: EventTarget | null) => {
      if (target instanceof HTMLElement) {
        return target.scrollTop
      }

      return Math.max(window.scrollY, document.documentElement.scrollTop, document.body.scrollTop)
    }

    const commitDivider = () => {
      frame = null
      setShowDivider(pendingOffset > threshold)
    }

    const updateDivider = (event?: Event) => {
      pendingOffset = readScrollOffset(event?.target)
      if (frame === null) frame = window.requestAnimationFrame(commitDivider)
    }

    if (!observed) updateDivider()
    const resizeObserver = observed
      ? new ResizeObserver(() => {
          threshold = observed.offsetHeight
          updateDivider()
        })
      : null
    if (resizeObserver && observed) resizeObserver.observe(observed)
    window.addEventListener("scroll", updateDivider, { passive: true })
    document.addEventListener("scroll", updateDivider, { capture: true, passive: true })

    return () => {
      resizeObserver?.disconnect()
      if (frame !== null) window.cancelAnimationFrame(frame)
      window.removeEventListener("scroll", updateDivider)
      document.removeEventListener("scroll", updateDivider, true)
    }
  }, [mounted])

  return (
    <header
      ref={headerRef}
      data-site-header=""
      className={cn(
        "sticky top-0 z-40 flex h-14 items-center border-b bg-background text-foreground transition-[border-color] duration-200 lg:h-12 lg:border-border",
        desktopOnly && "hidden lg:flex",
        mounted && showDivider ? "border-border" : "border-transparent",
      )}
    >
      <DesktopHeader isSignedIn={isSignedIn} />

      {/* Phone / portrait tablet */}
      <div className="h-full min-w-0 flex-1 lg:hidden">
        {/* No local bg — the sticky header already paints background; a fill here
            would cover the shared inset divider that desktop uses after scroll. */}
        <div className={cn("relative flex h-full w-full items-center justify-between gap-2 px-3 text-foreground max-[359px]:gap-1 max-[359px]:px-2 sm:px-6", overRail && "md:ps-2.5")}>
          <div className="flex min-w-0 items-center">
            <Link
              href="/"
              prefetch={prefetchNavigation("/")}
              aria-label={t("Home")}
              title={t("Home")}
              className="inline-flex shrink-0 items-center"
            >
              {renderMobileBrand()}
            </Link>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 max-[359px]:gap-1">{renderMobileActions()}</div>
        </div>
      </div>
    </header>
  )
}
