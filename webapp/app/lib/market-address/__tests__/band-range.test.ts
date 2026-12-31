import { describe, expect, it } from "vitest"
import { bandRangeLabel } from "@/app/lib/market-address/band-range"
import { SEPOLIA_MARKET_ADDRESSES } from "@/app/lib/market-address/sepolia-addresses"

describe("a band's name in action addresses", () => {
  it("is full for a Full range band", () => {
    expect(bandRangeLabel({ kind: "full-range", bandLower: -887272, bandUpper: 887272, tokenDecimals: [6, 6] })).toBe("full")
  })

  it("is custom with its price range in words for a Custom range band", () => {
    // USDC / USDT 0.01%: the narrow band and the wide one.
    expect(bandRangeLabel({ kind: "custom-range", bandLower: -92, bandUpper: 109, tokenDecimals: [6, 6] })).toBe("custom-0.99-1.01")
    expect(bandRangeLabel({ kind: "custom-range", bandLower: -10635, bandUpper: 10649, tokenDecimals: [6, 6] })).toBe("custom-0.35-2.9")
    // USDC / WETH: token1 per token0 across 6 and 18 decimals, never in exponent form.
    expect(bandRangeLabel({ kind: "custom-range", bandLower: 192040, bandUpper: 213330, tokenDecimals: [6, 18] })).toMatch(/^custom-0\.000\d+-0\.00\d+$/)
  })

  it("is custom alone when its price range cannot be read", () => {
    expect(bandRangeLabel({ kind: "custom-range", bandLower: -92, bandUpper: 109 })).toBe("custom")
  })

  it("is held for every Sepolia pool the app ships with", () => {
    const pools = SEPOLIA_MARKET_ADDRESSES.filter((entry) => entry.kind === "pool")
    expect(pools.length).toBeGreaterThan(0)
    for (const pool of pools) expect(pool.range, pool.id).toMatch(/^(full|custom(-[0-9.]+-[0-9.]+)?)$/)
  })
})
