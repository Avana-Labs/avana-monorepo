import { describe, expect, it } from "vitest"
import { lendSparklinePath } from "@/app/lib/lend-system/read-model"
import { sandboxFeaturedReferenceSeries } from "../featured-reference-paths"

describe("sandboxFeaturedReferenceSeries", () => {
  it("draws each market its own line, ending at its figure", () => {
    const markets = [
      "sandbox:uniswap-v4-loop-stable/usdc-usdt",
      "sandbox:uniswap-v4-loop-blue-chip/eth-usdt",
      "sandbox:uniswap-v4-loop-smart/reth-eth",
      "sandbox:uniswap-v4-loop-blue-chip/eth-gho",
      "gho-usdc",
      "usdt-weth",
      "usdc-usdt",
    ]
    const paths = markets.map((market, index) => {
      const values = sandboxFeaturedReferenceSeries(index, 12.5, { smooth: false, market })
      expect(values.at(-1)).toBeCloseTo(12.5, 9)
      return lendSparklinePath(values)
    })
    expect(new Set(paths).size).toBe(markets.length)
  })

  it("keeps the three reference lines when no market is named", () => {
    const first = lendSparklinePath(sandboxFeaturedReferenceSeries(0, 5, { smooth: false }))
    expect(lendSparklinePath(sandboxFeaturedReferenceSeries(3, 9, { smooth: false }))).toBe(first)
  })
})
