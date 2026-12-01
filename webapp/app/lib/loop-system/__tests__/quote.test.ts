import { describe, expect, it } from "vitest"
import {
  LOOP_MAX_STEPS,
  healthFactorWad,
  looseLoopLimits,
  looseUnwindParams,
  quoteLoop,
  quoteUnwind,
  sqrtPriceLimit,
  tightenLoopQuote,
  tightenUnwindParams,
  REPAY_ALL,
} from "@/app/lib/loop-system/quote"
import { deserializeLoopValue, serializeLoopValue } from "@/app/lib/loop-system/codec"

const Q96 = 2n ** 96n
const sqrtX96AtTick = (tick: number) => BigInt(Math.floor(Math.pow(1.0001, tick / 2) * 2 ** 96))

// A USDC/USDT NFT on [-100, 100] at price 1 holds ≈4,988 of each token per 1e12 liquidity.
const position = {
  liquidity: 1_000_000_000_000n,
  tickLower: -100,
  tickUpper: 100,
  collateralValueUsd: 9_976,
  debtValueUsd: 0,
  debtUnits: 0n,
  collateralFactor: 0.9,
}
const pool = { sqrtPriceX96: Q96, feePips: 100, debtIsToken0: true, debtDecimals: 6, otherDecimals: 6 }
const prices = { debtUsd: 1, otherUsd: 1 }

describe("quoteLoop", () => {
  it("splits each borrow at the price its own swap leaves in a thin pool", () => {
    // The pool's in-range liquidity is barely more than the NFT's: selling USDC moves the price down, so the top-up
    // needs more USDC and less USDT than at the starting price.
    const thin = { ...pool, activeLiquidity: 1_600_000_000_000n }
    const deep = quoteLoop({ position, pool, prices, targetLeverage: 3, minHealthFactor: 1.05, maxLeverage: 7 })
    const quote = quoteLoop({ position, pool: thin, prices, targetLeverage: 3, minHealthFactor: 1.05, maxLeverage: 7 })

    expect(quote.errors).toEqual([])
    expect(quote.reachedTarget).toBe(true)
    const first = quote.steps[0]!
    expect(Number(first.swapAmount) / Number(first.borrowAmount)).toBeLessThan(0.45)
    expect(Number(deep.steps[0]!.swapAmount) / Number(deep.steps[0]!.borrowAmount)).toBeCloseTo(0.5, 2)
    // Each step's price limit sits past the price that step should leave, so later steps are not held to the start.
    const limits = quote.steps.map((step) => step.sqrtPriceLimitX96)
    expect(limits[0]!).toBeLessThan(Q96)
    expect(limits[1]!).toBeLessThan(limits[0]!)
    // A loan of N USDC still buys about N of liquidity value: the swap output matches what the top-up uses.
    const creditPerLiquidity = position.collateralValueUsd / Number(position.liquidity)
    const addedUsd = Number(first.estLiquidityAdded) * creditPerLiquidity
    expect(addedUsd / (Number(first.borrowAmount) / 1e6)).toBeGreaterThan(0.98)
  })

  it("reaches the target in a few steps, each borrowing what the account can carry", () => {
    const quote = quoteLoop({ position, pool, prices, targetLeverage: 3, minHealthFactor: 1.05, maxLeverage: 7 })

    expect(quote.errors).toEqual([])
    expect(quote.reachedTarget).toBe(true)
    expect(quote.steps.length).toBeGreaterThan(1)
    expect(quote.steps.length).toBeLessThanOrEqual(LOOP_MAX_STEPS)
    expect(quote.after.leverage).toBeCloseTo(3, 1)
    expect(quote.after.healthFactor!).toBeGreaterThanOrEqual(1.05)

    // In range: part of each loan is swapped into USDT, about half at price 1.
    let value = position.collateralValueUsd
    let debt = 0
    for (const step of quote.steps) {
      expect(step.swapAmount).toBeGreaterThan(0n)
      expect(step.swapAmount).toBeLessThan(step.borrowAmount)
      expect(Number(step.swapAmount) / Number(step.borrowAmount)).toBeCloseTo(0.5, 2)
      // Loose until the chain simulates the plan.
      expect(step.minSwapOut).toBe(1n)
      expect(step.minLiquidityAdded).toBe(1n)
      // No step borrows past the market's minimum health factor at the collateral it started with.
      debt += Number(step.borrowAmount) / 1e6
      expect((value * 0.9) / debt).toBeGreaterThanOrEqual(1.05)
      value += (Number(step.estLiquidityAdded) * position.collateralValueUsd) / Number(position.liquidity)
    }
    expect(quote.totals.borrowed).toBe(quote.steps.reduce((sum, step) => sum + step.borrowAmount, 0n))
    expect(quote.costs.swapFeesUsd).toBeGreaterThan(0)
    expect(quote.costs.swapFeesUsd).toBeLessThan(quote.totals.borrowedUsd * 0.0001)
  })

  it("refuses a target above the market maximum or below the current leverage", () => {
    expect(
      quoteLoop({ position, pool, prices, targetLeverage: 8, minHealthFactor: 1.05, maxLeverage: 7 }).errors[0],
    ).toMatch(/above the market's maximum/)
    const levered = { ...position, collateralValueUsd: 30_000, debtValueUsd: 20_000 }
    expect(
      quoteLoop({ position: levered, pool, prices, targetLeverage: 2, minHealthFactor: 1.05, maxLeverage: 7 })
        .errors[0],
    ).toMatch(/above the position's current leverage/)
  })

  it("refuses a target that needs more than eight steps instead of lowering it", () => {
    const quote = quoteLoop({ position, pool, prices, targetLeverage: 6.95, minHealthFactor: 1.05, maxLeverage: 7 })
    expect(quote.reachedTarget).toBe(false)
    expect(quote.steps).toHaveLength(LOOP_MAX_STEPS)
    expect(quote.errors).toContain("This leverage needs more than 8 loop steps. Lower the target.")
  })

  it("tops up an out-of-range NFT with one token: no swap when it holds only the debt token", () => {
    const below = { ...pool, sqrtPriceX96: sqrtX96AtTick(-200) }
    const quote = quoteLoop({
      position,
      pool: below,
      prices,
      targetLeverage: 1.5,
      minHealthFactor: 1.05,
      maxLeverage: 7,
    })
    expect(quote.errors).toEqual([])
    for (const step of quote.steps) {
      expect(step.swapAmount).toBe(0n)
      expect(step.minSwapOut).toBe(0n)
      expect(step.sqrtPriceLimitX96).toBe(0n)
    }
    const swapAll = quoteLoop({
      position,
      pool: { ...below, debtIsToken0: false },
      prices,
      targetLeverage: 1.5,
      minHealthFactor: 1.05,
      maxLeverage: 7,
    })
    for (const step of swapAll.steps) expect(step.swapAmount).toBe(step.borrowAmount)
  })

  it("fails closed without prices", () => {
    const quote = quoteLoop({
      position,
      pool,
      prices: { debtUsd: 0, otherUsd: 1 },
      targetLeverage: 2,
      minHealthFactor: 1.05,
      maxLeverage: 7,
    })
    expect(quote.steps).toEqual([])
    expect(quote.errors[0]).toMatch(/Prices/)
  })

  it("keeps the price limit inside the v4 bounds on the swap's side", () => {
    expect(sqrtPriceLimit(Q96, true, 50)).toBeLessThan(Q96)
    expect(sqrtPriceLimit(Q96, false, 50)).toBeGreaterThan(Q96)
    expect(sqrtPriceLimit(4_295_128_740n, true, 5_000)).toBe(4_295_128_740n)
  })
})

describe("tightenLoopQuote", () => {
  it("signs the simulated result less slippage, with an interest buffer on the final debt", () => {
    const quote = quoteLoop({ position, pool, prices, targetLeverage: 2, minHealthFactor: 1.05, maxLeverage: 7 })
    const simulated = {
      liquidityAdded: (quote.totals.estLiquidityAdded * 99n) / 100n,
      finalDebt: quote.totals.borrowed,
      healthFactor: healthFactorWad(1.8),
      swappedOut: quote.totals.estSwappedOut,
    }
    const { steps, limits } = tightenLoopQuote(quote, simulated, { minHealthFactor: 1.05, deadline: 1_700_000_600 })

    expect(steps).toHaveLength(quote.steps.length)
    // Per-step minimums allow the 50 bps slippage once per step; the totals allow it once.
    const stepKeep = BigInt(10_000 - 50 * quote.steps.length)
    steps.forEach((step, index) => {
      const planned = quote.steps[index]!
      expect(step.borrowAmount).toBe(planned.borrowAmount)
      expect(step.swapAmount).toBe(planned.swapAmount)
      expect(step.minSwapOut).toBe((planned.estSwapOut * stepKeep) / 10_000n)
      // Scaled to the simulated 99% of the estimate, then the per-step slippage.
      expect(step.minLiquidityAdded).toBe(
        (((planned.estLiquidityAdded * simulated.liquidityAdded) / quote.totals.estLiquidityAdded) * stepKeep) / 10_000n,
      )
    })
    expect(limits.minTotalLiquidityAdded).toBe((simulated.liquidityAdded * 9_950n) / 10_000n)
    expect(limits.maxFinalDebt).toBeGreaterThan(simulated.finalDebt)
    expect(limits.maxFinalDebt - simulated.finalDebt).toBeLessThanOrEqual(simulated.finalDebt / 1_000n + 1n)
    expect(limits.minHealthFactor).toBe((healthFactorWad(1.8) * 9_950n) / 10_000n)
    expect(limits.deadline).toBe(1_700_000_600)
  })

  it("never signs a health factor under the market floor", () => {
    const quote = quoteLoop({ position, pool, prices, targetLeverage: 2, minHealthFactor: 1.05, maxLeverage: 7 })
    const { limits } = tightenLoopQuote(
      quote,
      { liquidityAdded: quote.totals.estLiquidityAdded, finalDebt: 1n, healthFactor: healthFactorWad(1.051) },
      { minHealthFactor: 1.05, deadline: 1 },
    )
    expect(limits.minHealthFactor).toBe(healthFactorWad(1.05))
    expect(looseLoopLimits(1.05, 1).minHealthFactor).toBe(healthFactorWad(1.05))
  })
})

describe("quoteUnwind", () => {
  const levered = {
    ...position,
    liquidity: 3_000_000_000_000n,
    collateralValueUsd: 30_000,
    debtValueUsd: 20_000,
    debtUnits: 20_000_000_000n,
  }

  it("removes the share of liquidity that brings the position to the target", () => {
    const quote = quoteUnwind({
      kind: "deleverage",
      position: levered,
      pool,
      prices,
      targetLeverage: 2,
      minHealthFactor: 1.05,
    })
    expect(quote.errors).toEqual([])
    expect(quote.liquidityToRemove).toBeGreaterThan(0n)
    expect(quote.liquidityToRemove).toBeLessThan(levered.liquidity)
    expect(quote.after.leverage).toBeCloseTo(2, 1)
    // The flash loan repays only what the proceeds cover at full slippage, premium included.
    expect(quote.repayAmount).toBeGreaterThan(0n)
    expect(quote.repayAmount).toBeLessThan(levered.debtUnits)
    expect(quote.estFinalDebt).toBeLessThan(levered.debtUnits - quote.repayAmount)
    expect(quote.costs.swapFeesUsd).toBeGreaterThan(0)
  })

  it("closes by repaying all of the debt and releasing the NFT with the rest", () => {
    const quote = quoteUnwind({ kind: "close", position: levered, pool, prices, minHealthFactor: 1.05 })
    expect(quote.errors).toEqual([])
    expect(quote.liquidityToRemove).toBeGreaterThan(0n)
    expect(quote.liquidityToRemove).toBeLessThan(levered.liquidity)
    // The only NFT of the account: Close repays all of it.
    expect(quote.repayAmount).toBe(REPAY_ALL)
    expect(quote.estFinalDebt).toBe(0n)
    expect(quote.after.debtValueUsd).toBe(0)
    // Equity comes back: the NFT's remaining liquidity plus leftover tokens, less fees and the premium.
    expect(quote.estReturnedUsd).toBeGreaterThan(9_800)
    expect(quote.estReturnedUsd).toBeLessThan(10_000)

    const loose = looseUnwindParams(quote, pool, 1.05, 1_700_000_600)
    expect(loose.maxFinalDebt).toBe(0n)
    expect(loose.minSwapOut).toBe(1n)
    expect(loose.sqrtPriceLimitX96).toBeGreaterThan(0n)
    const tight = tightenUnwindParams(
      quote,
      loose,
      { swappedIn: quote.swapAmount, swappedOut: quote.estSwapOut, finalDebt: 0n, healthFactor: 2n ** 256n - 1n },
      { minHealthFactor: 1.05, debtIsToken0: true },
    )
    expect(tight.maxFinalDebt).toBe(0n)
    expect(tight.minHealthFactor).toBe(healthFactorWad(1.05))
    expect(tight.amount1Min).toBe((quote.swapAmount * 9_950n) / 10_000n)
    expect(tight.amount0Min).toBe((quote.estAmount0 * 9_950n) / 10_000n)
    expect(tight.minSwapOut).toBe((quote.estSwapOut * 9_950n) / 10_000n)
  })

  it("repays only what releasing the NFT needs when the account's debt is shared", () => {
    const quote = quoteUnwind({
      kind: "close",
      position: levered,
      pool,
      prices,
      minHealthFactor: 1.05,
      otherCollateralUsd: 10_000,
    })
    expect(quote.errors).toEqual([])
    expect(quote.repayAmount).toBeLessThan(levered.debtUnits)
    expect(quote.repayAmount).toBeGreaterThan(0n)
    expect(quote.estFinalDebt).toBe(levered.debtUnits - quote.repayAmount)
    expect(quote.warnings[0]).toMatch(/shared across its NFTs/)
    const loose = looseUnwindParams(quote, pool, 1.05, 1)
    expect(loose.maxFinalDebt).toBe(2n ** 256n - 1n)
  })

  it("tightens a deleverage's final debt with the interest buffer", () => {
    const quote = quoteUnwind({
      kind: "deleverage",
      position: levered,
      pool,
      prices,
      targetLeverage: 2,
      minHealthFactor: 1.05,
    })
    const loose = looseUnwindParams(quote, pool, 1.05, 1)
    expect(loose.maxFinalDebt).toBe(2n ** 256n - 1n)
    const tight = tightenUnwindParams(
      quote,
      loose,
      {
        swappedIn: quote.swapAmount,
        swappedOut: quote.estSwapOut,
        finalDebt: quote.estFinalDebt,
        healthFactor: healthFactorWad(1.8),
      },
      { minHealthFactor: 1.05, debtIsToken0: true },
    )
    expect(tight.maxFinalDebt).toBeGreaterThan(quote.estFinalDebt)
    expect(tight.maxFinalDebt - quote.estFinalDebt).toBeLessThanOrEqual(quote.estFinalDebt / 1_000n + 1n)
    expect(tight.minHealthFactor).toBe((healthFactorWad(1.8) * 9_950n) / 10_000n)
    expect(tight.liquidity).toBe(quote.liquidityToRemove)
    expect(tight.repayAmount).toBe(quote.repayAmount)
  })

  it("deleverages to 1x by repaying all debt and keeping the rest of the NFT", () => {
    const quote = quoteUnwind({
      kind: "deleverage",
      position: levered,
      pool,
      prices,
      targetLeverage: 1,
      minHealthFactor: 1.05,
    })
    expect(quote.errors).toEqual([])
    expect(quote.liquidityToRemove).toBeLessThan(levered.liquidity)
    expect(quote.after.leverage).toBeCloseTo(1, 1)
  })

  it("sends a target that needs all of the liquidity to Close", () => {
    const underwater = { ...levered, debtValueUsd: 29_990, debtUnits: 29_990_000_000n }
    const quote = quoteUnwind({
      kind: "deleverage",
      position: underwater,
      pool,
      prices,
      targetLeverage: 1,
      minHealthFactor: 1.05,
    })
    expect(quote.errors[0]).toMatch(/full close/)
  })
})

describe("loop codec", () => {
  it("round-trips the reviewed arguments exactly", () => {
    const quote = quoteLoop({ position, pool, prices, targetLeverage: 2, minHealthFactor: 1.05, maxLeverage: 7 })
    const reviewed = { steps: quote.steps, limits: looseLoopLimits(1.05, 1_700_000_600) }
    const decoded = deserializeLoopValue<typeof reviewed>(serializeLoopValue(reviewed))
    expect(decoded).toEqual(reviewed)
    expect(typeof decoded.limits.maxFinalDebt).toBe("bigint")
    expect(typeof decoded.limits.deadline).toBe("number")
  })
})

describe("routed debt (GHO)", () => {
  // GHO (18 decimals) borrowed into a USDC/USDT NFT through routes that cost 20 bps.
  const routed = { token0: { usd: 1, decimals: 6 }, token1: { usd: 1, decimals: 6 }, routeCostBps: 20 }
  const ghoPool = { ...pool, debtIsToken0: false, debtDecimals: 18 }

  it("swaps all of each loan into both tokens by two legs, none through the pool's own swap", () => {
    const quote = quoteLoop({ position, pool: ghoPool, prices, targetLeverage: 3, minHealthFactor: 1.05, maxLeverage: 7, routed })
    expect(quote.errors).toEqual([])
    for (const step of quote.steps) {
      expect([step.swapAmount, step.minSwapOut, step.sqrtPriceLimitX96]).toEqual([0n, 0n, 0n])
      expect(step.legs![0].amountIn + step.legs![1].amountIn).toBe(step.borrowAmount)
      // A centered range takes about half of each token.
      expect(Number(step.legs![0].amountIn) / Number(step.borrowAmount)).toBeCloseTo(0.5, 1)
      expect(step.legs![0].minAmountOut).toBeLessThan(step.legs![0].estAmountOut)
    }
    expect(quote.costs.swapFeesUsd).toBeCloseTo(quote.totals.borrowedUsd * 0.002, 6)
  })

  it("signs each leg at what the chain returned less slippage", () => {
    const quote = quoteLoop({ position, pool: ghoPool, prices, targetLeverage: 2, minHealthFactor: 1.05, maxLeverage: 7, routed })
    const est0 = quote.steps.reduce((sum, step) => sum + step.legs![0].estAmountOut, 0n)
    const tight = tightenLoopQuote(
      quote,
      { liquidityAdded: quote.totals.estLiquidityAdded, finalDebt: 1n, healthFactor: 2n * 10n ** 18n, routedOut: [est0 / 2n, 10n ** 30n] },
      { slippageBps: 50, minHealthFactor: 1.05, deadline: 1 },
    )
    const leg0 = tight.steps[0]!.legs![0]
    const stepKeep = BigInt(10_000 - 50 * quote.steps.length)
    // Half of the estimate came back on token0's legs: each minimum is scaled to it, less 50 bps per step.
    expect(leg0.minAmountOut).toBe((((quote.steps[0]!.legs![0].estAmountOut * (est0 / 2n)) / est0) * stepKeep) / 10_000n)
    // More than the estimate never raises a minimum above the estimate less slippage.
    expect(tight.steps[0]!.legs![1].minAmountOut).toBe((quote.steps[0]!.legs![1].estAmountOut * stepKeep) / 10_000n)
  })

  it("lets a later step's legs return less than the loop's average", () => {
    // Each step's GHO sale moves the route pool, so the last step gets less than the average the totals show.
    const quote = quoteLoop({ position, pool: ghoPool, prices, targetLeverage: 3, minHealthFactor: 1.05, maxLeverage: 7, routed })
    expect(quote.steps.length).toBeGreaterThan(1)
    const est0 = quote.steps.reduce((sum, step) => sum + step.legs![0].estAmountOut, 0n)
    const tight = tightenLoopQuote(
      quote,
      { liquidityAdded: quote.totals.estLiquidityAdded, finalDebt: 1n, healthFactor: 2n * 10n ** 18n, routedOut: [est0, 10n ** 30n] },
      { slippageBps: 50, minHealthFactor: 1.05, deadline: 1 },
    )
    const last = quote.steps.length - 1
    // The last leg returning 0.6% under its estimate (more than one slippage) still meets its minimum.
    const lastOut = (quote.steps[last]!.legs![0].estAmountOut * 9_940n) / 10_000n
    expect(lastOut).toBeGreaterThanOrEqual(tight.steps[last]!.legs![0].minAmountOut)
    // The whole loop is still held to one slippage.
    expect(tight.limits.minTotalLiquidityAdded).toBe((quote.totals.estLiquidityAdded * 9_950n) / 10_000n)
  })

  it("unwinds both tokens into the debt by legs, with the removal minimums from what the legs swapped", () => {
    const levered = { ...position, liquidity: 3_000_000_000_000n, collateralValueUsd: 30_000, debtValueUsd: 20_000, debtUnits: 20_000n * 10n ** 18n }
    const quote = quoteUnwind({ kind: "deleverage", position: levered, pool: ghoPool, prices, targetLeverage: 2, minHealthFactor: 1.05, routed })
    expect(quote.errors).toEqual([])
    expect(quote.swapAmount).toBe(0n)
    expect(quote.legs!.map((leg) => leg.amountIn)).toEqual([quote.estAmount0, quote.estAmount1])
    const loose = looseUnwindParams(quote, ghoPool, 1.05, 1)
    expect([loose.minSwapOut, loose.sqrtPriceLimitX96]).toEqual([0n, 0n])
    expect(loose.legs!.map((leg) => leg.minAmountOut)).toEqual([1n, 1n])
    const tight = tightenUnwindParams(
      quote,
      loose,
      { swappedIn: 0n, swappedOut: 0n, finalDebt: 1n, healthFactor: 2n * 10n ** 18n, routedIn: [1_000n, 2_000n], routedOut: [10n ** 21n, 2n * 10n ** 21n] },
      { slippageBps: 50, minHealthFactor: 1.05, debtIsToken0: false },
    )
    expect([tight.amount0Min, tight.amount1Min]).toEqual([995n, 1_990n])
    expect(tight.legs!.map((leg) => leg.minAmountOut)).toEqual([995n * 10n ** 18n, 1_990n * 10n ** 18n])
  })
})
