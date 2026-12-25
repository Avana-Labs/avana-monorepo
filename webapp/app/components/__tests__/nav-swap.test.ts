import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { QUICK_ACTIONS } from "@/app/components/site-chrome/header-actions"
import { HEADER_NAV_LINKS } from "@/app/components/site-chrome/site-links"
import { SITE_STATIC_ROUTES } from "@/app/lib/site-static-routes"

describe("nav and runtime routes", () => {
  it("links desktop Trade (Swap) to the homepage and keeps the standalone Swap route", () => {
    const runtime = readFileSync(resolve(__dirname, "../product-runtime-providers.tsx"), "utf8")

    // The desktop header's first link opens the homepage swap and stays current on /actions/swap.
    expect(HEADER_NAV_LINKS[0]).toMatchObject({ href: "/", label: "Trade", alsoActiveOn: ["/actions/swap"] })
    // The standalone Swap page stays one tap away: the account panel's Swap quick action (both menus read
    // site-links.ts).
    expect(QUICK_ACTIONS).toContainEqual(expect.objectContaining({ label: "Swap", href: "/actions/swap" }))
    expect(SITE_STATIC_ROUTES.some((route) => route.route === "/actions/swap")).toBe(true)
    // The Rewards page reads the wallet session, so it runs inside the product runtime.
    expect(runtime).toMatch(/"\/rewards"/)
  })
})
