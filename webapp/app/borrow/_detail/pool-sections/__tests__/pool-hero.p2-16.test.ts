import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

describe("PoolHero share actions", () => {
  it("P2-16: keeps the hero's round links on desktop only and drops Google/X search fallbacks", () => {
    const source = readFileSync(resolve(__dirname, "../PoolHero.tsx"), "utf8")
    expect(source).not.toMatch(/hidden shrink-0 items-center gap-2 self-center pl-5 lg:flex/)
    // C20 (Josue, 7 Dec 2026): social icons are a desktop thing. The identity row shows them from `lg` up, like every
    // other detail page, and phones get no second copy on the breadcrumb row (M5's, 3 Dec, is gone).
    expect(source).not.toMatch(/linksFrom/)
    const page = readFileSync(resolve(__dirname, "../../../markets/[marketId]/pool-detail-client.tsx"), "utf8")
    expect(page).not.toMatch(/crumbLinks|PoolHeroLinks/)
    expect(source).not.toMatch(/google\.com\/search/)
    expect(source).not.toMatch(/x\.com\/search/)
    // C36 (Josue, 7 Dec 2026): the three links are the shared learn-more links (the pool's DEX, X on the pair,
    // DeFiLlama), built in lib/detail-page/learn-links.ts, with no menu.
    expect(source).toMatch(/poolLearnLinks\(/)
    expect(source).not.toMatch(/HeroDexMenu|onShare/)
  })
})
