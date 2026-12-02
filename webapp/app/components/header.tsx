"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { AskAssistantTrigger } from "./ask-assistant-trigger"
import { HeaderBrand, MobileHeaderBrand } from "./header-brand"
import HeaderDesktopNavigation from "./header-desktop-navigation"
import { LazyMobileMenu } from "./lazy-mobile-menu"
import { LazySearchCommand, LazySearchCommandIconOnly } from "./lazy-search-command"
import { personalDesktopHeaderLinks, PRIMARY_HEADER_LINK_COUNT } from "./site-nav"
import { WalletControl } from "@/app/components/wallet-control"
import { DesktopPreferenceControls } from "./desktop-preference-trigger"
import { cn } from "@/lib/utils"
import { useNavigationPrefetch } from "./navigation-prefetch"

export function Header() {
  const pathname = usePathname()
  const { t } = useTranslation()
  // Warm eligible routes only after the current page loads and the connection allows it.
  const { isSignedIn } = useSiweAuth()
  const prefetchNavigation = useNavigationPrefetch(isSignedIn)
  const desktopLinks = personalDesktopHeaderLinks
  const [mounted, setMounted] = useState(false)
  const [showDivider, setShowDivider] = useState(false)
  const headerRef = useRef<HTMLElement | null>(null)
  const renderMobileBrand = () => <MobileHeaderBrand />
  const renderMobileActions = () => (
    <>
      <span className="flex items-center">
        <LazySearchCommandIconOnly tone="brand" />
      </span>
      <span className="-me-1 flex items-center">
        <AskAssistantTrigger iconOnly tone="brand" />
      </span>
      <span className="flex items-center">
        <WalletControl size="mobile" />
      </span>
    </>
  )

  useEffect(() => {
    setMounted(true)
  }, [])

  // Main chrome: divider only after the page scrolls past the header.
  // Ask / action flow headers keep a permanent border-b on their own sticky bars.
  // Use border-b (not inset shadow) so the line stays visible above the inner
  // chrome rows on mobile — inset shadows paint under descendant content.
  useEffect(() => {
    if (!mounted) return

    const header = headerRef.current
    let threshold = header?.offsetHeight ?? 56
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

    updateDivider()
    const resizeObserver =
      header && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            threshold = header.offsetHeight
            updateDivider()
          })
        : null
    if (resizeObserver && header) resizeObserver.observe(header)
    window.addEventListener("scroll", updateDivider, { passive: true })
    document.addEventListener("scroll", updateDivider, { capture: true, passive: true })

    return () => {
      resizeObserver?.disconnect()
      if (frame !== null) window.cancelAnimationFrame(frame)
      window.removeEventListener("scroll", updateDivider)
      document.removeEventListener("scroll", updateDivider, true)
    }
  }, [mounted])

  const renderUtilityLinks = () =>
    desktopLinks.slice(PRIMARY_HEADER_LINK_COUNT).map((link) => {
      const isActive = pathname === link.href || pathname.startsWith(`${link.href}/`)
      const Icon = link.icon

      return (
        <Link
          key={link.href}
          href={link.href}
          prefetch={prefetchNavigation(link.href)}
          aria-label={t(link.label)}
          title={t(link.label)}
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-2 font-sans text-[15px] font-normal leading-5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${isActive ? "text-brand" : "text-muted-foreground hover:text-brand"}`}
        >
          {Icon ? (
            <span className="inline-flex h-5 w-5 items-center justify-center text-current">
              <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={2} />
            </span>
          ) : null}
          <span className="hidden whitespace-nowrap min-[1600px]:inline">{t(link.label)}</span>
        </Link>
      )
    })

  return (
    <header
      ref={headerRef}
      className={cn(
        "sticky top-0 z-40 flex h-14 items-center border-b bg-background text-foreground transition-[border-color] duration-200",
        // Desktop keeps a clean header with no line (the Uniswap pattern); narrow screens show it once scrolled.
        mounted && showDivider ? "border-border lg:border-transparent" : "border-transparent",
      )}
    >
      <div className="hidden h-full min-w-0 flex-1 lg:block">
        <div className="grid h-full w-full grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 px-4 sm:px-6 lg:px-5 xl:px-6 2xl:px-8">
          <div className="flex min-w-0 items-center gap-2 xl:gap-4 2xl:gap-5">
            <Link
              href="/"
              prefetch={prefetchNavigation("/")}
              aria-label={t("Home")}
              title={t("Home")}
              className="inline-flex min-w-0 shrink-0 items-center"
            >
              <span className="hidden xl:inline-flex">
                <HeaderBrand />
              </span>
              <span className="inline-flex xl:hidden">
                <MobileHeaderBrand />
              </span>
            </Link>

            <HeaderDesktopNavigation isSignedIn={isSignedIn} />
          </div>

          <div className="flex min-w-0 justify-center" data-header-search>
            <div className="w-[clamp(190px,calc(100vw-800px),380px)] min-w-0">
              <LazySearchCommand />
            </div>
          </div>

          <div className="flex min-w-0 items-center justify-end gap-1.5 min-[1440px]:gap-2">
            <nav aria-label={t("More products")} className="flex shrink-0 items-center gap-0.5">
              {renderUtilityLinks()}
            </nav>
            <DesktopPreferenceControls />
            <div className="flex shrink-0">
              <WalletControl size="desktop" />
            </div>
          </div>
        </div>
      </div>

      {/* Phone / portrait tablet */}
      <div className="h-full min-w-0 flex-1 lg:hidden">
        {/* No local bg — the sticky header already paints background; a fill here
            would cover the shared inset divider that desktop uses after scroll. */}
        <div className="relative flex h-full w-full items-center justify-between px-4 text-foreground sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              prefetch={prefetchNavigation("/")}
              aria-label={t("Home")}
              title={t("Home")}
              className="inline-flex items-center"
            >
              {renderMobileBrand()}
            </Link>

            <LazyMobileMenu />
          </div>

          <div className="flex items-center gap-0.5">{renderMobileActions()}</div>
        </div>
      </div>
    </header>
  )
}
