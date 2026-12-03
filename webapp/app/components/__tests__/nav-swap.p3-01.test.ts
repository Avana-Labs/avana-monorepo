import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { HEADER_NAV_LINKS } from "@/app/components/site-chrome/site-links"
import { SITE_STATIC_ROUTES } from "@/app/lib/site-static-routes"

describe("nav and runtime routes", () => {
  it("links desktop Trade (Swap) to the homepage and keeps the standalone Swap route", () => {
    const nav = readFileSync(resolve(__dirname, "../site-nav.ts"), "utf8")
    const runtime = readFileSync(resolve(__dirname, "../product-runtime-providers.tsx"), "utf8")
    const nextConfig = readFileSync(resolve(__dirname, "../../../next.config.mjs"), "utf8")

    // The desktop header's first link opens the homepage swap and stays current on /swap.
    expect(HEADER_NAV_LINKS[0]).toMatchObject({ href: "/", label: "Trade", alsoActiveOn: ["/swap"] })
    expect(nav).toMatch(/\{ href: "\/swap", label: "Swap" \}/)
    expect(SITE_STATIC_ROUTES.some((route) => route.route === "/swap")).toBe(true)
    // /express stays retired (404) — no edge redirect back to home.
    expect(nextConfig).not.toMatch(/source:\s*"\/express"/)
    expect(runtime).not.toMatch(/"\/express"/)
    // The Rewards page reads the wallet session, so it runs inside the product runtime.
    expect(runtime).toMatch(/"\/rewards"/)
  })
})
