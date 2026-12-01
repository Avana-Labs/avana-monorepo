"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { desktopPrimaryLinks } from "@/app/components/header-desktop-menu-data"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNavigationPrefetch } from "./navigation-prefetch"
import { NavIndicator } from "@/app/components/morph"

const PILL_CLASS =
  "site-header-nav-pill inline-flex shrink-0 items-center rounded-full font-sans text-[15px] font-normal leading-5 transition-colors px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background"

function isActiveHref(pathname: string, href: string) {
  if (href === "/") return pathname === "/" || pathname === "/swap"
  return pathname === href || pathname.startsWith(`${href}/`)
}

/** The desktop header's product links, each a plain link to its page; the active one carries the gliding underline. */
export default function HeaderDesktopNavigation({ isSignedIn = false }: { isSignedIn?: boolean }) {
  const prefetchNavigation = useNavigationPrefetch(isSignedIn)
  const { t } = useTranslation()
  const pathname = usePathname() || "/"

  return (
    <nav aria-label={t("Primary")} className="flex items-center gap-0.5 whitespace-nowrap">
      {desktopPrimaryLinks.map((link) => {
        const isSection = isActiveHref(pathname, link.href)
        return (
          <Link
            key={link.href}
            href={link.href}
            prefetch={prefetchNavigation(link.href)}
            className={`relative ${PILL_CLASS} ${isSection ? "text-foreground" : "text-muted-foreground hover:text-foreground"}`}
          >
            <span className="whitespace-nowrap">{t(link.label)}</span>
            {isSection ? <NavIndicator /> : null}
          </Link>
        )
      })}
    </nav>
  )
}
