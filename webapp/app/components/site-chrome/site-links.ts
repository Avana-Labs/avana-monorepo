import type { IconComponent } from "@/app/components/icons"
import { Umbrella } from "@/app/components/icons"
import { AVANA_EXTERNAL_LINKS } from "@/app/components/external-links"

export type HeaderNavLink = {
  href: string
  /** Translated at the call site. */
  label: string
  /** Other paths that make this link current. */
  alsoActiveOn?: readonly string[]
  /** Shown instead of the label below xl, so the menu stays one calm line on smaller laptops. */
  compactIcon?: IconComponent
}

/** The desktop header's menu, left to right. Every item looks the same: Ask AI is a plain item too. */
export const HEADER_NAV_LINKS: readonly HeaderNavLink[] = [
  { href: "/", label: "Trade", alsoActiveOn: ["/swap"] },
  // Also current on a Hub asset's page (/hub/assets/<id>), Earn's detail page.
  { href: "/lend", label: "Earn", alsoActiveOn: ["/hub"] },
  { href: "/borrow", label: "Borrow" },
  { href: "/loop", label: "Loop" },
  // Also current at /dashboard, the old address next.config.mjs rewrites to the Portfolio.
  { href: "/portfolio", label: "Portfolio", alsoActiveOn: ["/dashboard"] },
  { href: "/rewards", label: "Rewards" },
  { href: "/umbrella", label: "Umbrella", compactIcon: Umbrella },
  { href: "/ask", label: "Ask AI" },
]

export function isNavLinkActive(pathname: string, link: Pick<HeaderNavLink, "href" | "alsoActiveOn">): boolean {
  const matches = (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`))
  return matches(link.href) || (link.alsoActiveOn ?? []).some(matches)
}

export const SITE_LINKS = {
  home: "https://avana.cc",
  arfc: "https://governance.aave.com/",
  github: "https://github.com/Avana-Labs",
  newsroom: "https://avana.cc/newsroom",
  brand: "https://avana.cc/brand",
  status: "https://status.avana.cc",
  x: "https://twitter.com/avana_labs",
  docs: AVANA_EXTERNAL_LINKS.developers,
  developers: AVANA_EXTERNAL_LINKS.developers,
  faq: AVANA_EXTERNAL_LINKS.faq,
  terms: AVANA_EXTERNAL_LINKS.terms,
  privacy: AVANA_EXTERNAL_LINKS.privacy,
  support: "/support-center",
  /** The deployed contracts, listed on the docs site; /audits redirects here (next.config.mjs). */
  contractAddresses: "https://www.avana.cc/developers/reference/addresses",
} as const

export type ResourceLink = {
  /** Translated at the call site. */
  label: string
  /** `explorer` resolves to the current network's block explorer. */
  href: string | "explorer"
  external: boolean
}

/**
 * The Settings panel's Resources section, before its Ask AI section. The desktop gear panel and the phone menu's
 * Settings sheet both render it from this one list, so they always show the same links.
 */
export const RESOURCE_LINKS: readonly ResourceLink[] = [
  // First: Avana's own site (Josue, 21 Dec 2026). It replaced the block-explorer row, which every receipt links already.
  { label: "Explore", href: SITE_LINKS.home, external: true },
  { label: "Read the ARFC", href: SITE_LINKS.arfc, external: true },
  { label: "Contract addresses", href: SITE_LINKS.contractAddresses, external: true },
  { label: "Developers", href: SITE_LINKS.developers, external: true },
  { label: "GitHub", href: SITE_LINKS.github, external: true },
  { label: "Newsroom", href: SITE_LINKS.newsroom, external: true },
  { label: "FAQ", href: SITE_LINKS.faq, external: true },
  { label: "Brand Kit", href: SITE_LINKS.brand, external: true },
]
