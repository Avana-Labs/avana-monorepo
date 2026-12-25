import { describe, expect, it } from "vitest"
import { planRoutedTopUp } from "@/app/lib/loop-system/quote"

describe("routed debt (GHO) top-up", () => {
  it("splits the borrow into two legs by the NFT's ratio, net of the route cost, with per-leg minimums", () => {
    // USDC/USDT NFT centred on price 1 holds about half of each; GHO, USDC and USDT at $1.
    const plan = planRoutedTopUp({
      borrowAmount: 1_000n * 10n ** 18n,
      sqrtPriceX96: 2n ** 96n,
      tickLower: -100,
      tickUpper: 100,
      debt: { usd: 1, decimals: 18 },
      token0: { usd: 1, decimals: 6 },
      token1: { usd: 1, decimals: 6 },
      routeCostBps: 30,
      slippageBps: 50,
    })
    const [leg0, leg1] = plan.legs
    expect(leg0.amountIn + leg1.amountIn).toBe(1_000n * 10n ** 18n)
    expect(Number(leg0.amountIn) / 1e18).toBeCloseTo(500, 0)
    expect(Number(leg0.estAmountOut) / 1e6).toBeCloseTo(500 * 0.997, 0)
    expect(leg0.minAmountOut).toBe((leg0.estAmountOut * 9_950n) / 10_000n)
    expect(plan.routeCostUsd).toBeCloseTo(3, 6)
  })
})
