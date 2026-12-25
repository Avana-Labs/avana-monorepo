import { describe, expect, it } from "vitest"
import { formatBorrowPairLabel, formatLtvPct, normalizeBorrowTokenSymbol } from "@/app/lib/borrow-market-rows"

describe("formatLtvPct (G2 — single LTV precision)", () => {
  it("keeps one decimal of precision, matching the collateral factor", () => {
    expect(formatLtvPct(79.5)).toBe("79.5%")
    expect(formatLtvPct(63.5)).toBe("63.5%")
  })

  it("trims a trailing .0 so whole-number factors read cleanly", () => {
    expect(formatLtvPct(80)).toBe("80%")
    expect(formatLtvPct(65)).toBe("65%")
    expect(formatLtvPct(78)).toBe("78%")
  })
})

describe("normalizeBorrowTokenSymbol (G3 — WETH naming drift)", () => {
  it("canonicalizes native ETH to WETH", () => {
    expect(normalizeBorrowTokenSymbol("ETH")).toBe("WETH")
  })
})

describe("formatBorrowPairLabel (G3 — normalized pair labels)", () => {
  it("uses the token symbols when a listing carries a technical market name", () => {
    expect(formatBorrowPairLabel({ name: "uni-USDC-USDT-100", visuals: [{ symbol: "USDC" }, { symbol: "USDT" }] }))
      .toBe("USDC / USDT")
  })
  it("normalizes ETH to WETH inside a pool name", () => {
    expect(formatBorrowPairLabel({ name: "WBTC / ETH" })).toBe("WBTC / WETH")
    expect(formatBorrowPairLabel({ name: "ETH / stETH" })).toBe("WETH / stETH")
  })

  it("preserves multi-token names so same-pair pools stay distinguishable", () => {
    expect(formatBorrowPairLabel({ name: "USDC / WBTC / ETH" })).toBe("USDC / WBTC / WETH")
  })
})
