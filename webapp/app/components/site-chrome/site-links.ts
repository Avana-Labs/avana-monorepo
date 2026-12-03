import type { IconComponent } from "@/app/components/icons"
import {
  CircleHelp,
  Code2,
  Sparkles,
  Umbrella,
  Github,
  Landmark,
  Newspaper,
  Palette,
  SearchList,
  ShieldCheck,
} from "@/app/components/icons"
import { AVANA_EXTERNAL_LINKS } from "@/app/components/external-links"

export type HeaderNavLink = {
  href: string
  /** Translated at the call site. */
  label: string
  /** Other paths that make this link current. */
  alsoActiveOn?: readonly string[]
  tone?: "brand"
  /** Shown instead of the label below xl, so the menu stays one calm line on smaller laptops. */
  compactIcon?: IconComponent
}

/** The desktop header's menu, left to right (More follows). */
export const HEADER_NAV_LINKS: readonly HeaderNavLink[] = [
  { href: "/", label: "Trade", alsoActiveOn: ["/swap"] },
  { href: "/lend", label: "Earn" },
  { href: "/borrow", label: "Borrow" },
  { href: "/loop", label: "Loop" },
  { href: "/dashboard", label: "Portfolio" },
  { href: "/rewards", label: "Rewards" },
  { href: "/umbrella", label: "Umbrella", compactIcon: Umbrella },
  { href: "/ask", label: "Ask AI", tone: "brand", compactIcon: Sparkles },
]

export function isNavLinkActive(pathname: string, link: Pick<HeaderNavLink, "href" | "alsoActiveOn">): boolean {
  const matches = (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`))
  return matches(link.href) || (link.alsoActiveOn ?? []).some(matches)
}

export const SITE_LINKS = {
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

export type MoreMenuItem = {
  label: string
  icon: IconComponent
  /** `explorer` resolves to the current network's block explorer. */
  href: string | "explorer"
  external: boolean
}

/** The More menu: flat, no group headings. */
export const MORE_MENU_ITEMS: readonly MoreMenuItem[] = [
  { label: "Read the ARFC", icon: Landmark, href: SITE_LINKS.arfc, external: true },
  { label: "Contract addresses", icon: ShieldCheck, href: SITE_LINKS.contractAddresses, external: true },
  { label: "Explorer", icon: SearchList, href: "explorer", external: true },
  { label: "Developers", icon: Code2, href: SITE_LINKS.developers, external: true },
  { label: "GitHub", icon: Github, href: SITE_LINKS.github, external: true },
  { label: "Newsroom", icon: Newspaper, href: SITE_LINKS.newsroom, external: true },
  { label: "FAQ", icon: CircleHelp, href: SITE_LINKS.faq, external: true },
  { label: "Brand Kit", icon: Palette, href: SITE_LINKS.brand, external: true },
]
