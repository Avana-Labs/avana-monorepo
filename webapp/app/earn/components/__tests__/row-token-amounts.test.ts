import { describe, expect, it } from "vitest"
import { shownSuppliedUsd } from "@/app/lib/lend-system/read-model"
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

  // The cbBTC row read $5.55M beside its page's $5.54M: the Sandbox states USD totals, never token counts.
  it("move with the price, not the USD, on a row that states USD totals only", () => {
    const priced = { ...googl, totalDepositsTokens: 15_762, availableLiquidityTokens: 6_525 }
    expect(rowTokenAmounts({ ...priced, usdTotals: true }, 289.23)).toEqual({ deposits: "18.10K GOOGL", available: "7.49K GOOGL" })
    expect(rowTokenAmounts(priced, 289.23).depositsUsd).toBeCloseTo(15_762 * 289.23, 2)
    const market = { totalSuppliedUsd: 5_541_919, totalSupplied: 112.227, assetPriceUsd: 49_381.26 }
    expect(shownSuppliedUsd({ ...market, usdTotals: true }, 49_426.74)).toBe(5_541_919)
    expect(shownSuppliedUsd(market, 49_426.74)).toBeCloseTo(112.227 * 49_426.74, 2)
  })

  it("leave an unpriced row as the server wrote it", () => {
    expect(rowTokenAmounts({ ...googl, unitPriceUsd: undefined }, 289.23).deposits).toBe("15.76K GOOGL")
    expect(rowTokenAmounts(googl, Number.NaN).deposits).toBe("15.76K GOOGL")
  })
})
