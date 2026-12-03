import { describe, expect, it } from "vitest"
import { mobileHeaderLinks } from "@/app/components/site-nav"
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

  it("lists the More menu flat, with internal Audits & Proofs", () => {
    expect(MORE_MENU_ITEMS.map((item) => item.label)).toEqual([
      "Read the ARFC",
      "Audits & Proofs",
      "Explorer",
      "Developers",
      "GitHub",
      "Newsroom",
      "FAQ",
      "Brand Kit",
    ])
    expect(MORE_MENU_ITEMS.filter((item) => !item.external).map((item) => item.href)).toEqual(["/audits"])
  })

  it("keeps the mobile menu order and adds Rewards", () => {
    expect(mobileHeaderLinks.map((link) => link.label)).toEqual(["Dashboard", "Earn", "Borrow", "Swap", "Umbrella", "Rewards"])
  })
})
