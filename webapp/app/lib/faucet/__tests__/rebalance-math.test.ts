import { describe, expect, it } from "vitest"
import {
  cappedInput,
  clSwapExactIn,
  clSwapToPrice,
  feedSqrtPriceX96,
  minOut,
  priceGapBps,
  priceOf,
  Q96,
  sqrtBig,
  v2AmountOut,
  v2SqrtPriceX96,
  v2SwapToPrice,
} from "../rebalance-math"
import { listedPools, planSwap } from "../rebalance"

/** Sepolia's case: WETH (18 decimals) at $1,592 on its feed, the pool trading it about 6 % lower against USDC (6 decimals). */
const WETH_FEED = { answer: 159_200_000_000n, decimals: 8 }
const USDC_FEED = { answer: 100_000_000n, decimals: 8 }
const E18 = 10n ** 18n
const E6 = 10n ** 6n

const near = (actual: number, expected: number, relative = 1e-9) => expect(Math.abs(actual - expected) / expected).toBeLessThan(relative)

describe("the feed price as a pool price", () => {
  it("prices token0 in token1 from the two USD feeds and the tokens' decimals", () => {
    near(priceOf(feedSqrtPriceX96(WETH_FEED, USDC_FEED, 18, 6), 18, 6), 1592)
    near(priceOf(feedSqrtPriceX96(USDC_FEED, WETH_FEED, 6, 18), 6, 18), 1 / 1592)
    near(priceOf(feedSqrtPriceX96(USDC_FEED, { answer: 99_950_000n, decimals: 8 }, 6, 6), 6, 6), 1 / 0.9995)
  })

  it("reads a v2 pair's price from its reserves", () => {
    near(priceOf(v2SqrtPriceX96(1_000n * E18, 1_494_000n * E6), 18, 6), 1494)
  })

  it("measures the gap in basis points of the target, negative below it", () => {
    const target = feedSqrtPriceX96(WETH_FEED, USDC_FEED, 18, 6)
    const pool = v2SqrtPriceX96(1_000n * E18, 1_494_000n * E6)
    expect(priceGapBps(pool, target)).toBeCloseTo((1494 / 1592 - 1) * 10_000, 3)
    expect(priceGapBps(target, target)).toBe(0)
  })

  it("refuses a feed with no price", () => {
    expect(() => feedSqrtPriceX96({ answer: 0n, decimals: 8 }, USDC_FEED, 18, 6)).toThrow()
  })
})

describe("a Uniswap v2 pair to the feed price", () => {
  const target = feedSqrtPriceX96(WETH_FEED, USDC_FEED, 18, 6)

  it("buys the cheap token with just enough of the other to land on the feed, the pair's fee on top", () => {
    const r0 = 1_000n * E18
    const r1 = 1_494_000n * E6
    const swap = v2SwapToPrice(r0, r1, target)
    // WETH is cheap in the pool: USDC (token1) goes in, WETH comes out.
    expect(swap.zeroForOne).toBe(false)
    expect(swap.amountOut).toBe(v2AmountOut(swap.amountIn, r1, r0))
    // The reserves after the swap, as the pair would hold them.
    const after = v2SqrtPriceX96(r0 - swap.amountOut, r1 + swap.amountIn)
    expect(after).toBe(swap.sqrtAfter)
    expect(Math.abs(priceGapBps(after, target))).toBeLessThan(2)
    // About 24,250 USDC for a pool of 1.49M: √(1592/1494) − 1 of its USDC, plus 0.3 %.
    near(Number(swap.amountIn) / 1e6, 1_494_000 * (Math.sqrt(1592 / 1494) - 1) / 0.997, 1e-3)
  })

  it("sells token0 when the pool prices it above the feed", () => {
    const swap = v2SwapToPrice(1_000n * E18, 1_700_000n * E6, target)
    expect(swap.zeroForOne).toBe(true)
    expect(Math.abs(priceGapBps(swap.sqrtAfter, target))).toBeLessThan(2)
  })

  it("does nothing for a pair already at the price", () => {
    const r0 = 1_000n * E18
    const r1 = 1_592_000n * E6
    expect(v2SwapToPrice(r0, r1, v2SqrtPriceX96(r0, r1)).amountIn).toBeLessThanOrEqual(1n)
  })
})

describe("a concentrated-liquidity pool (Uniswap v3 and v4) to the feed price", () => {
  const target = feedSqrtPriceX96(WETH_FEED, USDC_FEED, 18, 6)
  const below = feedSqrtPriceX96({ answer: 149_400_000_000n, decimals: 8 }, USDC_FEED, 18, 6)
  const liquidity = 3n * 10n ** 15n

  it("moves √P up by the input over the active liquidity, landing on the feed", () => {
    const swap = clSwapToPrice(below, target, liquidity, 500)
    expect(swap.zeroForOne).toBe(false)
    expect(Math.abs(priceGapBps(swap.sqrtAfter, target))).toBeLessThan(0.01)
    // SqrtPriceMath: Δ√P = Δtoken1 · 2^96 / L, the fee kept from the input.
    const net = (swap.amountIn * 999_500n) / 1_000_000n
    expect(below + (net * Q96) / liquidity).toBe(swap.sqrtAfter)
    // Δtoken0 = L · (1/√P − 1/√P') · 2^96
    near(Number(swap.amountOut), Number(liquidity) * (2 ** 96 / Number(below) - 2 ** 96 / Number(swap.sqrtAfter)), 1e-6)
  })

  it("moves 1/√P up when the pool prices token0 above the feed", () => {
    const above = feedSqrtPriceX96({ answer: 170_000_000_000n, decimals: 8 }, USDC_FEED, 18, 6)
    const swap = clSwapToPrice(above, target, liquidity, 3_000)
    expect(swap.zeroForOne).toBe(true)
    expect(Math.abs(priceGapBps(swap.sqrtAfter, target))).toBeLessThan(0.01)
    near(Number(swap.amountOut), (Number(liquidity) * (Number(above) - Number(swap.sqrtAfter))) / 2 ** 96, 1e-6)
  })

  it("stops part way with a smaller input, never past the feed", () => {
    const full = clSwapToPrice(below, target, liquidity, 500)
    const half = clSwapExactIn(below, liquidity, 500, false, full.amountIn / 2n)
    expect(half.sqrtAfter > below && half.sqrtAfter < target).toBe(true)
    expect(half.amountOut < full.amountOut).toBe(true)
  })

  it("refuses a pool with no liquidity at its price", () => {
    expect(() => clSwapToPrice(below, target, 0n, 500)).toThrow()
  })
})

describe("the caps on one swap", () => {
  it("cuts the input to the USD cap and to what the wallet holds", () => {
    // 1 raw unit of USDC is $0.000001.
    expect(cappedInput(50_000n * E6, 1e-6, 25_000, 10n ** 30n)).toBe(25_000n * E6)
    expect(cappedInput(50_000n * E6, 1e-6, 100_000, 10_000n * E6)).toBe(10_000n * E6)
    expect(cappedInput(50_000n * E6, 1e-6, 0, 10n ** 30n)).toBe(0n)
  })

  it("asks at least the output less the slippage", () => {
    expect(minOut(10_000n, 100)).toBe(9_900n)
  })

  it("plans the swap with half the faucet wallet's stock at most", () => {
    const usdc = { address: "0x0000000000000000000000000000000000000002" as const, symbol: "USDC", decimals: 6, feed: USDC_FEED }
    const weth = { address: "0x0000000000000000000000000000000000000001" as const, symbol: "WETH", decimals: 18, feed: WETH_FEED }
    const state = {
      id: "0x01",
      market: "uni-v2-WETH-USDC",
      venue: "uniswap-v2" as const,
      token0: weth,
      token1: usdc,
      reserves: [1_000n * E18, 1_494_000n * E6] as const,
      sqrtPrice: v2SqrtPriceX96(1_000n * E18, 1_494_000n * E6),
      feePips: 3_000,
    }
    const target = feedSqrtPriceX96(WETH_FEED, USDC_FEED, 18, 6)
    const plenty = planSwap(state, target, () => 10n ** 30n, 1_000_000)
    expect(plenty.sell.symbol).toBe("USDC")
    expect(plenty.swap).toBe(plenty.ideal)
    const short = planSwap(state, target, () => 2_000n * E6, 1_000_000)
    expect(short.swap.amountIn).toBe(1_000n * E6)
    expect(priceGapBps(short.swap.sqrtAfter, target)).toBeLessThan(0)
  })
})

describe("the pools a rebalance looks at", () => {
  it("lists each Uniswap pool of the manifest once, whatever its markets, and leaves other venues out", () => {
    const market = (name: string, integrationId: number, pool: string) =>
      ({ marketId: "1", name, integrationId, kind: "custom-range", pool, tokens: [], bandLower: 0, bandUpper: 0 }) as never
    const vault = (n: number) => `0x${String(n).padStart(40, "0")}`
    const pools = listedPools({
      integrations: [
        { integrationId: 1, kind: "uniswap-v3", lpVault: vault(1) },
        { integrationId: 3, kind: "uniswap-v4", lpVault: vault(3) },
        { integrationId: 9, kind: "slipstream", lpVault: vault(9) },
      ],
      markets: [market("uni-USDC-WETH-500", 1, "0xaa"), market("uni-USDC-WETH-500 full", 1, "0xAA"), market("univ4-USDC-DAI", 3, "0xbb"), market("slip-USDC-USDT", 9, "0xcc")],
    })
    expect(pools.map((p) => [p.venue, p.market])).toEqual([
      ["uniswap-v3", "uni-USDC-WETH-500"],
      ["uniswap-v4", "univ4-USDC-DAI"],
    ])
  })
})

describe("sqrtBig", () => {
  it("is the floor of the square root", () => {
    expect(sqrtBig(0n)).toBe(0n)
    expect(sqrtBig(15n)).toBe(3n)
    expect(sqrtBig(16n)).toBe(4n)
    expect(sqrtBig(Q96 * Q96)).toBe(Q96)
  })
})
