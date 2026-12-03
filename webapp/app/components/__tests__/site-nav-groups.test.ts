import { describe, expect, it } from "vitest"
import { HEADER_NAV_LINKS, isNavLinkActive, MORE_MENU_ITEMS } from "@/app/components/site-chrome/site-links"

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
      "/lend",
      "/borrow",
      "/loop",
      "/dashboard",
      "/rewards",
      "/umbrella",
      "/ask",
    ])
  })

  it("marks Trade current on the home page and on /swap only", () => {
    const trade = HEADER_NAV_LINKS[0]!
    expect(isNavLinkActive("/", trade)).toBe(true)
    expect(isNavLinkActive("/swap", trade)).toBe(true)
    expect(isNavLinkActive("/lend", trade)).toBe(false)
    expect(isNavLinkActive("/borrow/x", HEADER_NAV_LINKS[2]!)).toBe(true)
  })

  // Josue, 2 Dec 2026: /audits is gone; More links to the contract addresses on the docs site instead.
  it("lists the More menu flat, every item opening outside the app", () => {
    expect(MORE_MENU_ITEMS.map((item) => item.label)).toEqual([
      "Read the ARFC",
      "Contract addresses",
      "Explorer",
      "Developers",
      "GitHub",
      "Newsroom",
      "FAQ",
      "Brand Kit",
    ])
    expect(MORE_MENU_ITEMS.filter((item) => !item.external)).toEqual([])
    expect(MORE_MENU_ITEMS.find((item) => item.label === "Contract addresses")?.href).toBe(
      "https://www.avana.cc/developers/reference/addresses",
    )
  })
})
