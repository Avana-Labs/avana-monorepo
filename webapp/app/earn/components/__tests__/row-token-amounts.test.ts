import { describe, expect, it } from "vitest"
import { rowTokenAmounts } from "../lend-asset-spokes"

// QA 22 Dec (F1): a live stock quote landed after the server priced the row: 15.76K GOOGL at $289.23 read $5.2M.
describe("an Earn row's token amounts", () => {
  const googl = {
    symbol: "GOOGL",
    unitPriceUsd: 332.12,
    totalDepositsPrimary: "15.76K GOOGL",
    totalDepositsLabel: "15.76K GOOGL",
    totalDepositsValue: 5_234_993,
    totalDepositsSortValue: 5_234_993,
    availableLiquidityPrimary: "6.53K GOOGL",
    availableLiquidityLabel: "6.53K GOOGL",
    availableLiquidityValue: 2_167_287,
    availableLiquiditySortValue: 2_167_287,
  }

  it("keep the server's amounts at the server's price", () => {
    expect(rowTokenAmounts(googl, 332.12)).toEqual({ deposits: "15.76K GOOGL", available: "6.53K GOOGL" })
    expect(rowTokenAmounts(googl, undefined)).toEqual({ deposits: "15.76K GOOGL", available: "6.53K GOOGL" })
  })

  it("are the USD totals at the price the row shows, so amount × price = USD", () => {
    const { deposits, available } = rowTokenAmounts(googl, 289.23)
    expect(deposits).toBe("18.10K GOOGL")
    expect(available).toBe("7.49K GOOGL")
  })

  it("leave an unpriced row as the server wrote it", () => {
    expect(rowTokenAmounts({ ...googl, unitPriceUsd: undefined }, 289.23).deposits).toBe("15.76K GOOGL")
    expect(rowTokenAmounts(googl, Number.NaN).deposits).toBe("15.76K GOOGL")
  })
})
