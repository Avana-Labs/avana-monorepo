import { describe, expect, it } from "vitest"
import { HEADER_NAV_LINKS, isNavLinkActive, RESOURCE_LINKS } from "@/app/components/site-chrome/site-links"

describe("desktop header links", () => {
  it("orders the menu: products, Portfolio, Rewards, Umbrella, Ask AI", () => {
    expect(HEADER_NAV_LINKS.map((link) => link.label)).toEqual([
      "Trade",
      "Earn",
      "Borrow",
      "Loop",
      "Portfolio",
      "Rewards",
      "Umbrella",
      "Ask AI",
    ])
    expect(HEADER_NAV_LINKS.map((link) => link.href)).toEqual([
      "/",
      "/earn",
      "/borrow",
      "/loop",
      "/portfolio",
      "/rewards",
      "/umbrella",
      "/ask",
    ])
  })

  it("marks Trade current on the home page and on /swap only", () => {
    const trade = HEADER_NAV_LINKS[0]!
    expect(isNavLinkActive("/", trade)).toBe(true)
    expect(isNavLinkActive("/swap", trade)).toBe(true)
    expect(isNavLinkActive("/earn", trade)).toBe(false)
    expect(isNavLinkActive("/borrow/x", HEADER_NAV_LINKS[2]!)).toBe(true)
  })

  it("marks Earn current on its list and on a Hub asset's page", () => {
    const earn = HEADER_NAV_LINKS[1]!
    expect(isNavLinkActive("/earn", earn)).toBe(true)
    expect(isNavLinkActive("/earn/assets/sepolia-ethereum-usde", earn)).toBe(true)
    expect(isNavLinkActive("/borrow/collateral/sepolia-market-3-11", earn)).toBe(false)
  })

  // Josue, 2 Dec 2026: Ask AI is a plain menu item, like Trade.
  it("gives Ask AI no icon and no colour of its own", () => {
    const ask = HEADER_NAV_LINKS.find((link) => link.label === "Ask AI")!
    expect(ask).toEqual({ href: "/ask", label: "Ask AI" })
  })

  // Josue, 2 Dec 2026: /audits is gone; the links go to the contract addresses on the docs site instead. The More
  // menu is gone too: these links are the Settings panel's Resources section, on desktop and on phones.
  it("lists the Resources links in order, every one opening outside the app", () => {
    expect(RESOURCE_LINKS.map((item) => item.label)).toEqual([
      "Explore",
      "Read the ARFC",
      "Contract addresses",
      "Developers",
      "GitHub",
      "Newsroom",
      "FAQ",
      "Brand Kit",
    ])
    expect(RESOURCE_LINKS.filter((item) => !item.external)).toEqual([])
    expect(RESOURCE_LINKS.find((item) => item.label === "Contract addresses")?.href).toBe(
      "https://www.avana.cc/developers/reference/addresses",
    )
  })
})
