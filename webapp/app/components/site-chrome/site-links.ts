import { AVANA_EXTERNAL_LINKS } from "@/app/components/external-links"

export type HeaderNavLink = {
  href: string
  label: string
  alsoActiveOn?: readonly string[]
}

export const HEADER_NAV_LINKS: readonly HeaderNavLink[] = [
  { href: "/", label: "Trade", alsoActiveOn: ["/actions/swap"] },
  { href: "/earn", label: "Earn" },
  { href: "/borrow", label: "Borrow" },
  { href: "/loop", label: "Loop" },
  { href: "/portfolio", label: "Portfolio", alsoActiveOn: ["/dashboard"] },
  { href: "/rewards", label: "Rewards" },
  { href: "/umbrella", label: "Umbrella" },
  { href: "/ask", label: "Ask AI" },
]

export function isNavLinkActive(pathname: string, link: Pick<HeaderNavLink, "href" | "alsoActiveOn">): boolean {
  const matches = (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`))
  return matches(link.href) || (link.alsoActiveOn ?? []).some(matches)
}

export const SITE_LINKS = {
  home: "https://avana.cc",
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
  /** The deployed contracts, listed on the docs site. */
  contractAddresses: "https://www.avana.cc/developers/reference/addresses",
} as const

export type ResourceLink = {
  label: string
  href: string | "explorer"
  external: boolean
}

export const RESOURCE_LINKS: readonly ResourceLink[] = [
  { label: "Explore", href: SITE_LINKS.home, external: true },
  { label: "Contract addresses", href: SITE_LINKS.contractAddresses, external: true },
  { label: "Developers", href: SITE_LINKS.developers, external: true },
  { label: "GitHub", href: SITE_LINKS.github, external: true },
  { label: "Newsroom", href: SITE_LINKS.newsroom, external: true },
  { label: "FAQ", href: SITE_LINKS.faq, external: true },
  { label: "Brand Kit", href: SITE_LINKS.brand, external: true },
]
