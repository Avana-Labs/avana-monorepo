import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { SITE_STATIC_ROUTES } from "@/app/lib/site-static-routes"

describe("nav and runtime routes", () => {
  it("links desktop Swap to the homepage and keeps the standalone Swap route", () => {
    const nav = readFileSync(resolve(__dirname, "../site-nav.ts"), "utf8")
    const runtime = readFileSync(resolve(__dirname, "../product-runtime-providers.tsx"), "utf8")
    const nextConfig = readFileSync(resolve(__dirname, "../../../next.config.mjs"), "utf8")

    expect(nav).toMatch(/\{ href: "\/", label: "Swap" \}/)
    expect(nav).toMatch(/\{ href: "\/swap", label: "Swap" \}/)
    expect(SITE_STATIC_ROUTES.some((route) => route.route === "/swap")).toBe(true)
    // /express stays retired (404) — no edge redirect back to home.
    expect(nextConfig).not.toMatch(/source:\s*"\/express"/)
    expect(runtime).not.toMatch(/"\/rewards"/)
  })
})
