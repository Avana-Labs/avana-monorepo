import { describe, expect, it } from "vitest"
import {
  CONVEX_PRICE_INVALID_AFTER_MS,
  isUsableConvexPrice,
  liveConvexPriceMap,
  validatedConvexPriceMap,
} from "@/app/lib/prices/validated-convex-price"

const now = 2_000_000_000_000

describe("validated Convex prices", () => {
  it("accepts current positive high-confidence rows", () => {
    expect(
      isUsableConvexPrice(
        {
          symbol: "AAVE",
          priceUsd: 126,
          confidence: 0.99,
          status: "fresh",
          updatedAt: now - 60_000,
        },
        now,
      ),
    ).toBe(true)
  })

  it("rejects invalid, expired, low-confidence, and non-positive rows", () => {
    const base = { symbol: "USDC", priceUsd: 1, confidence: 0.99, status: "fresh" as const, updatedAt: now }
    expect(isUsableConvexPrice({ ...base, status: "invalid" }, now)).toBe(false)
    expect(isUsableConvexPrice({ ...base, updatedAt: now - CONVEX_PRICE_INVALID_AFTER_MS }, now)).toBe(false)
    expect(isUsableConvexPrice({ ...base, confidence: 0.4 }, now)).toBe(false)
    expect(isUsableConvexPrice({ ...base, priceUsd: 0 }, now)).toBe(false)
  })

  it("builds an overlay only from usable Convex rows", () => {
    expect(
      validatedConvexPriceMap(
        [
          { symbol: "AAVE", priceUsd: 126, status: "fresh", updatedAt: now },
          { symbol: "USDC", priceUsd: 0.3, status: "fresh", updatedAt: now },
          { symbol: "WETH", priceUsd: 1900, status: "fresh", updatedAt: now - CONVEX_PRICE_INVALID_AFTER_MS },
        ],
        now,
      ),
    ).toEqual({ aave: 126 })
  })
})

describe("live Convex prices as the screens read them", () => {
  const rows = [
    { symbol: "ETH", priceUsd: 1577, status: "fresh" as const, updatedAt: now - 60_000 },
    { symbol: "WETH", priceUsd: 1578.52, status: "fresh" as const, updatedAt: now - 60_000 },
    { symbol: "GHO", priceUsd: 0.999042, status: "fresh" as const, updatedAt: now - 60_000 },
  ]

  it("prices WETH as ETH and GHO at $1 in the Sandbox, as its engine does", () => {
    expect(liveConvexPriceMap(rows, now, undefined, true)).toEqual({ eth: 1577, weth: 1577, gho: 1 })
  })

  it("keeps each token's own quote on a chain network", () => {
    expect(liveConvexPriceMap(rows, now)).toEqual({ eth: 1577, weth: 1578.52, gho: 0.999042 })
  })
})
