import { describe, expect, it } from "vitest"
import { lendDepositMax } from "@/app/lib/action-system/adapters/lend-preview-mapper"
import { withdrawEarnedRows } from "@/app/components/action-page/lend-action-page-client"
import { frontendFeeUsd } from "@/app/lib/fees/front-end-fee"

// The receipt says what the wallet received, the fee and what the deposit earned; the review's other rows stay there.
describe("withdrawEarnedRows", () => {
  it("freezes the live accrued earnings at submit time", () => {
    const year = 365 * 24 * 3600 * 1000
    const rows = withdrawEarnedRows(
      [
        {
          id: "earnings",
          label: "Accrued earnings",
          value: "$0.00 → $0.00",
          liveUsd: {
            anchorMs: 0,
            before: { baseUsd: 0, ratePerYearUsd: 3.65 },
            after: { baseUsd: 0, ratePerYearUsd: 3.4 },
          },
        },
      ],
      year / 12,
    )
    expect(rows).toEqual([{ id: "earned", label: "Earned", value: "$0.30" }])
  })

  it("has no row without earnings (S7-46)", () => {
    expect(withdrawEarnedRows([{ id: "supplied-remaining", label: "Supplied", value: "25,896.1 GHO" }])).toEqual([])
  })
})

// The fee is pulled on top of a deposit: Max on the whole balance reverted on chain.
describe("lendDepositMax", () => {
  it("leaves the fee in the wallet", () => {
    const max = lendDepositMax(1_000, 1)
    expect(max).toBeLessThan(1_000)
    expect(max + frontendFeeUsd("supply", max)).toBeLessThanOrEqual(1_000)
    expect(max).toBeGreaterThan(998.9)
  })
})
