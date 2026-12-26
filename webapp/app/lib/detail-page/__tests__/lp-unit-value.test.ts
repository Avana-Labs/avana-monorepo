import { describe, expect, it } from "vitest"
import { lpUnitValueUsd } from "../lp-unit-value"

const FULL = { tickLower: -887270, tickUpper: 887270 }

describe("lpUnitValueUsd", () => {
  it("values a USDT / WETH vault token whose unit is not the tokens' mean decimals", () => {
    // WETH (18) is token0 and USDT (6) token1 here; the vault's unit is 10^11 liquidity, which holds ~$7.98.
    const value = lpUnitValueUsd({ decimals: 11, tokenDecimals: [18, 6], ...FULL }, 1592.0007, 0.99943562)
    expect(value).toBeCloseTo(7.9777, 3)
  })

  it("values a GHO / USDC vault token at about two dollars", () => {
    expect(lpUnitValueUsd({ decimals: 12, tokenDecimals: [18, 6], ...FULL }, 0.99953, 0.99988)).toBeCloseTo(1.9994, 3)
  })

  it("holds a single token once the price leaves the band", () => {
    // A band entirely above the price: all of it sits in token0.
    const value = lpUnitValueUsd({ decimals: 12, tokenDecimals: [6, 6], tickLower: 100, tickUpper: 200 }, 1, 1)
    const amount0 = 10 ** 12 * (1 / 1.0001 ** 50 - 1 / 1.0001 ** 100)
    expect(value).toBeCloseTo(amount0 / 1e6, 6)
  })

  it("has no value without both prices", () => {
    expect(lpUnitValueUsd({ decimals: 12, tokenDecimals: [6, 6], ...FULL }, 0, 1)).toBeNull()
  })
})
