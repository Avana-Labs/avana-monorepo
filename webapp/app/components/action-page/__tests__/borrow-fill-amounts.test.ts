import { describe, expect, it } from "vitest"
import {
  debtUnitPriceUsd6,
  pledgeAmountUsd6,
  pledgeFillAmount,
  repayMaxFillAmount,
  repayUsdForTokenAmount,
  samePairSupplyItem,
} from "@/app/components/action-page/borrow-action-selection"

describe("Borrow fill amounts (M26)", () => {
  // The float floor of 570.67 × 100 is 57066.99999999999, which filled 570.66.
  it("fills a picked LP's whole value to the cent, never a cent low", () => {
    expect(String(Math.floor(570.67 * 100) / 100)).toBe("570.66")
    expect(pledgeFillAmount(570_670_000n)).toBe("570.67")
    expect(pledgeFillAmount(0n)).toBe("")
  })

  // Portfolio read $10,316.21 and Pledge $10,316.20 for one LP (24 Dec).
  it("fills the LP's value rounded as Portfolio shows it, and pledges no more than the wallet holds", () => {
    const held = 10_316_206_400n
    expect(pledgeFillAmount(held)).toBe("10316.21")
    expect(pledgeAmountUsd6(10_316_210_000n, held)).toBe(held)
    expect(pledgeAmountUsd6(10_316_200_000n, held)).toBe(held)
    expect(pledgeAmountUsd6(10_316_220_000n, held)).toBe(10_316_220_000n)
    expect(pledgeAmountUsd6(5_000_000_000n, held)).toBe(5_000_000_000n)
  })

  // Repay's Max is cut from the raw USD6 debt and price, not from a float quotient.
  it("fills Repay's Max with the exact debt in tokens, never above it", () => {
    expect(repayMaxFillAmount(944_830_000n, 1_000_000n)).toBe("944.83")
    // $0.30 owed at $0.10 is 3 tokens; the float quotient is 2.9999999999999996.
    expect(0.3 / 0.1).toBe(2.9999999999999996)
    expect(repayMaxFillAmount(300_000n, 100_000n)).toBe("3")
    // $1,000 owed at $3,000: floored at 6 decimals.
    expect(repayMaxFillAmount(1_000_000_000n, 3_000_000_000n)).toBe("0.333333")
    // Without a price, the debt in USD.
    expect(repayMaxFillAmount(944_830_000n, 0n)).toBe("944.83")
    expect(repayMaxFillAmount(0n, 1_000_000n)).toBe("0")
  })

  // S7-37: Max reads "500", not "500.001215", and still repays the rest of that cent, so no dust is owed.
  it("repays the whole debt for an amount within a cent of it, and only what is typed otherwise", () => {
    const state = { assets: { "s:gho": { snapshot: { priceUsd6: 1_000_000n } } } } as never
    const position = { assetId: "s:gho" }
    const debt = 500_001_215n
    expect(repayMaxFillAmount(debt, 1_000_000n)).toBe("500")
    expect(repayUsdForTokenAmount(state, position, 500, debt)?.amountUsd).toBe(500.001215)
    expect(repayUsdForTokenAmount(state, position, 499.98, debt)?.amountUsd).toBe(499.98)
    expect(repayUsdForTokenAmount(state, position, 501, debt)?.amountUsd).toBe(501)
  })

  // Debt is kept in token units: 1 stETH borrowed at $2,112.30 reads 1 stETH owed after the price moves, and Max repays
  // exactly the booked USD, so it clears.
  it("reads and repays debt in the tokens borrowed, whatever the price did since", () => {
    const state = { assets: { "s:steth": { snapshot: { priceUsd6: 2_108_200_000n } } } } as never
    const position = { assetId: "s:steth", priceAtBorrowUsd6: 2_112_300_000n }
    expect(debtUnitPriceUsd6(state, position)).toBe(2_112_300_000n)
    expect(repayMaxFillAmount(2_112_300_000n, debtUnitPriceUsd6(state, position))).toBe("1")
    expect(repayUsdForTokenAmount(state, position, 1)?.amountUsd).toBeCloseTo(2112.3, 6)
    // A position stored before the price was kept falls back to the live price.
    expect(debtUnitPriceUsd6(state, { assetId: "s:steth" })).toBe(2_108_200_000n)
  })
})

// S7-13: USDC / USDT opened from "Uniswap v4 Stable LPs" was reviewed under "Uniswap v4 Loop Smart".
describe("the wallet's LP of the opened pool, when the opened market holds none", () => {
  const market = (spokeId: string, name = "USDC / USDT") => ({ spokeId, display: { name } })
  const markets = {
    opened: market("stable"),
    "other-spoke": market("dynamic-stable"),
    "same-spoke-band": market("stable"),
    "another-pool": market("stable", "DAI / USDC"),
  }

  it("takes the LP on the opened market's own Spoke before one on another Spoke", () => {
    const items = [{ id: "another-pool" }, { id: "other-spoke" }, { id: "same-spoke-band" }]
    expect(samePairSupplyItem("opened", items, markets)).toBe("same-spoke-band")
  })

  it("falls back to the pool's LP on another Spoke, and to nothing for another pool", () => {
    expect(samePairSupplyItem("opened", [{ id: "another-pool" }, { id: "other-spoke" }], markets)).toBe("other-spoke")
    expect(samePairSupplyItem("opened", [{ id: "another-pool" }], markets)).toBeNull()
    expect(samePairSupplyItem("unknown", [{ id: "other-spoke" }], markets)).toBeNull()
  })
})
