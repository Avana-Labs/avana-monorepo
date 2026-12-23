import { describe, expect, it } from "vitest"
import { ABOUT_TEMPLATES, aboutTemplateText, poolAboutKind } from "../about-description"

const english = (key: string) => key

describe("About templates", () => {
  it("fills each market type's template from the page's config", () => {
    expect(aboutTemplateText({ kind: "lend", name: "USD Coin", symbol: "USDC", chain: "Ethereum" }, english)).toMatch(
      /^USD Coin \(USDC\) is deposited in Avana's Hub on Ethereum\./,
    )
    expect(aboutTemplateText({ kind: "asset", name: "GHO", symbol: "GHO", chain: "Base" }, english)).toContain(
      "GHO (GHO) is a Hub asset you borrow on Avana on Base",
    )
    expect(
      aboutTemplateText({ kind: "pool", pair: "WETH / USDC", venue: "Uniswap v3 · 0.05%", chain: "Ethereum" }, english),
    ).toMatch(/^WETH \/ USDC liquidity on Uniswap v3 · 0\.05% can be pledged/)
    const loop = aboutTemplateText({ kind: "loop", pair: "UNI / USDC", venue: "Uniswap v4", debt: "USDC" }, english)
    expect(loop).toContain("borrows USDC against UNI / USDC liquidity on Uniswap v4")
    expect(loop).not.toMatch(/\{\w+\}/)
  })

  it("covers what the market is, how it earns or what you borrow, the key risk and what Avana does", () => {
    for (const text of Object.values(ABOUT_TEMPLATES)) {
      expect(text).toMatch(/risk/)
      expect(text).toMatch(/Avana/)
      // About four lines in the page's column.
      expect(text.length).toBeGreaterThan(380)
      expect(text.length).toBeLessThan(560)
    }
  })

  it("leaves the price-range risk out of a full-range venue", () => {
    expect(poolAboutKind("Uniswap v2")).toBe("poolFullRange")
    expect(poolAboutKind("Uniswap v3 · 0.05%")).toBe("pool")
    const text = aboutTemplateText({ kind: "poolFullRange", pair: "WBTC / WETH", venue: "Uniswap v2", chain: "Ethereum" }, english)
    expect(text).toMatch(/^WBTC \/ WETH liquidity on Uniswap v2/)
    expect(text).not.toMatch(/outside its range/)
  })
})
