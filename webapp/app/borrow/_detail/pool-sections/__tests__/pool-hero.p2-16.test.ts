import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

describe("PoolHero share actions", () => {
  it("P2-16: exposes hero share actions on mobile and drops Google/X search fallbacks", () => {
    const source = readFileSync(resolve(__dirname, "../PoolHero.tsx"), "utf8")
    expect(source).not.toMatch(/hidden shrink-0 items-center gap-2 self-center pl-5 lg:flex/)
    // The identity row shows the round links from `sm` up (DetailHeroLayout.tsx)...
    expect(source).toMatch(/^\s+linksFrom="sm"$/m)
    // ...and phones show the same links at the end of the breadcrumb row (M5, 3 Dec 2026), not on a row of their own.
    const page = readFileSync(resolve(__dirname, "../../../markets/[marketId]/pool-detail-client.tsx"), "utf8")
    expect(page).toMatch(/crumbLinks=\{<PoolHeroLinks detail=\{detail\} \/>\}/)
    expect(source).not.toMatch(/google\.com\/search/)
    expect(source).not.toMatch(/x\.com\/search/)
    // D6: the header's links are the pool's address chips, from its own contract rows.
    expect(source).toMatch(/<HeroAddressChips rows=\{detail\.about\?\.stats\} \/>/)
  })
})
