"use client"

// One list drives both menus: the phone menu shows the desktop header's items, in its order.
import { HEADER_NAV_LINKS, isNavLinkActive } from "./site-chrome/site-links"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { useIntentPrefetch, useNavigationPrefetch } from "./navigation-prefetch"
import { MenuToggleIcon } from "./menu-toggle-icon"
import { useOneOverlay } from "./site-chrome/one-overlay"
import { ResourceLinkRows } from "./site-chrome/resource-links"

type MobileMenuProps = {
  initialOpen?: boolean
}

/**
 * Phone / tablet site menu: the pages only (Josue, 23 Dec). Notifications, network, theme, language, currency and
 * Settings live in the header's "⋯" sheet. It opens as a full page BELOW the real header (which stays visible and
 * live: search, Ask AI and the wallet control keep working), and its own toggle morphs from three bars to an X in
 * place — there is no second header or separate close button.
 */
export function MobileMenu({ initialOpen = false }: MobileMenuProps) {
  const { isSignedIn } = useSiweAuth()
  const prefetchNavigation = useNavigationPrefetch(isSignedIn)
  const intentPrefetch = useIntentPrefetch()
  const [open, setOpen] = useState(initialOpen)
  const [renderMenu, setRenderMenu] = useState(initialOpen)
  const [isShown, setIsShown] = useState(false)
  const menuButtonRef = useRef<HTMLButtonElement | null>(null)
  const menuPageRef = useRef<HTMLDivElement | null>(null)
  const restoreFocusRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef<() => void>(() => {})
  const pathname = usePathname()
  const previousPathnameRef = useRef(pathname)
  const { t } = useTranslation()

  useEffect(() => {
    // The lazy trigger mounts this component with initialOpen on the first tap.
    // Close only on an actual navigation, not on that initial mount.
    if (previousPathnameRef.current === pathname) return
    previousPathnameRef.current = pathname
    setOpen(false)
    setRenderMenu(false)
    setIsShown(false)
  }, [pathname])

  useEffect(() => {
    if (!open) {
      if (!renderMenu) setIsShown(false)
      return
    }
    const frame = window.requestAnimationFrame(() => setIsShown(true))
    return () => window.cancelAnimationFrame(frame)
  }, [open, renderMenu])

  useEffect(() => {
    if (!renderMenu) return

    // Escape closes the menu as the toggle does, so the page scrolls again and focus returns. A popover inside that
    // handled the key first (Radix prevents its default) keeps the menu open.
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) onCloseRef.current()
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
    window.setTimeout(() => {
      setRenderMenu(false)
      restoreFocusRef.current?.focus()
    }, 300)
  }
  onCloseRef.current = onClose

  // Another popup opening (search, the account sheet, "⋯") closes the menu in the same frame, with no fade-out.
  const closeNow = () => {
    setOpen(false)
    setRenderMenu(false)
    setIsShown(false)
  }
  useOneOverlay(renderMenu, closeNow)

  const onOpen = () => {
    restoreFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : menuButtonRef.current
    setRenderMenu(true)
    window.requestAnimationFrame(() => {
      setOpen(true)
    })
  }

  const isVisible = open && isShown

  // Focus moves into the menu when it opens (23 Dec review: it stayed on the page behind), so a keyboard or a screen
  // reader starts inside it.
  useEffect(() => {
    if (!isShown) return
    const frame = window.requestAnimationFrame(() => {
      const page = menuPageRef.current
      if (page && !page.contains(document.activeElement)) page.focus({ preventScroll: true })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [isShown])

  const introDelay = (index: number) => `${120 + index * 35}ms`

  return (
    <>
      <button
        ref={menuButtonRef}
        type="button"
        className="inline-flex h-10 w-10 items-center justify-center text-foreground transition hover:text-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-95 [-webkit-tap-highlight-color:transparent] xl:hidden"
        aria-label={t("Toggle menu")}
        aria-expanded={open}
        aria-controls="mobile-site-nav"
        onClick={() => (open ? onClose() : onOpen())}
      >
        {/* Follows `isVisible` (a frame after mount), so a lazy first open still animates. */}
        <MenuToggleIcon open={isVisible} />
        <span className="sr-only">{t("Toggle menu")}</span>
      </button>

      {renderMenu ? (
        <div
          className={`fixed inset-x-0 bottom-0 top-14 z-[60] bg-background text-foreground transition-opacity duration-300 ease-out xl:hidden ${
            isVisible ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"
          }`}
        >
          {/* The full-page menu under the live header (Josue, 23 Dec): it fades in and its list settles from just above. */}
          <div
            ref={menuPageRef}
            data-mobile-menu-page=""
            role="dialog"
            aria-label={t("Mobile menu")}
            tabIndex={-1}
            className="h-full outline-none"
          >
            <nav
              id="mobile-site-nav"
              aria-label={t("Mobile navigation")}
              className={`h-full overflow-y-auto overscroll-contain px-4 pb-[calc(2.5rem+env(safe-area-inset-bottom))] pt-8 transition-all duration-300 ease-out sm:px-6 ${
                isVisible ? "translate-y-0 opacity-100" : "-translate-y-3 opacity-0"
              }`}
            >
              <ol>
                {HEADER_NAV_LINKS.map((link, index) => {
                  const isActive = isNavLinkActive(pathname, link)
                  return (
                    <li
                      key={link.href}
                      className={`border-b border-border transition-[transform,opacity] duration-300 ease-out ${
                        isVisible ? "translate-y-0 opacity-100" : "translate-y-4 opacity-0"
                      }`}
                      style={{ transitionDelay: introDelay(index) }}
                    >
                      <Link
                        href={link.href}
                        prefetch={prefetchNavigation(link.href)}
                        {...intentPrefetch(link.href)}
                        onClick={onClose}
                        aria-current={isActive ? "page" : undefined}
                        className="flex items-end justify-between gap-5 py-2.5"
                      >
                        <span className="text-[clamp(1.4rem,5.6vw,1.85rem)] font-normal leading-[1.04] tracking-[-0.04em] text-foreground">
                          {t(link.label)}
                        </span>
                        <span
                          aria-hidden="true"
                          className="shrink-0 pb-0.5 text-[0.88rem] font-medium tracking-[-0.02em] text-foreground"
                        >
                          {String(index + 1).padStart(2, "0")}
                        </span>
                      </Link>
                    </li>
                  )
                })}
              </ol>

              {/* Lines and numbers in black and white, no cyan (Josue, 23 Dec). The reference links, small and muted under the pages (they were in Settings › Resources). */}
              <div
                data-mobile-menu-resources=""
                className={`-mx-3 mt-8 transition-opacity duration-300 ease-out [&_ul]:grid [&_ul]:grid-cols-2 ${
                  isVisible ? "opacity-100" : "opacity-0"
                }`}
                style={{ transitionDelay: introDelay(HEADER_NAV_LINKS.length) }}
              >
                <ResourceLinkRows />
              </div>
            </nav>
          </div>
        </div>
      ) : null}
    </>
  )
}
