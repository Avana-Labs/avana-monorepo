import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

describe("PoolHero share actions", () => {
  it("P2-16: the hero's round links come from the shared learn-more links, on the back row below lg (C40)", () => {
    const source = readFileSync(resolve(__dirname, "../PoolHero.tsx"), "utf8")
    expect(source).not.toMatch(/hidden shrink-0 items-center gap-2 self-center pl-5 lg:flex/)
    // C40 (Josue, 7 Dec 2026, replacing C20's desktop-only rule): below lg the page puts the same links at the end of
    // its back row; from lg the identity row shows them.
    expect(source).not.toMatch(/linksFrom/)
    const page = readFileSync(resolve(__dirname, "../../../collateral/[marketId]/pool-detail-client.tsx"), "utf8")
    expect(page).toMatch(/crumbLinks=\{<PoolHeroLinks detail=\{detail\} \/>\}/)
    expect(source).not.toMatch(/google\.com\/search/)
    expect(source).not.toMatch(/x\.com\/search/)
    // C36 (Josue, 7 Dec 2026): the three links are the shared learn-more links (the pool's DEX, X on the pair,
    // DeFiLlama), built in lib/detail-page/learn-links.ts, with no menu.
    expect(source).toMatch(/poolLearnLinks\(/)
    expect(source).not.toMatch(/HeroDexMenu|onShare/)
  })
})
