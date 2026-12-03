import { describe, expect, it } from "vitest"
import { pnlDirection } from "@/app/dashboard/dashboard-wallet-tab"

const usd = (value: number) => `$${value.toFixed(2)}`

describe("pnlDirection", () => {
  // QA on a814c4d0: a drift of a fraction of a cent read "-$0.00" in red on Portfolio's Wallet tab.
  it("reads a P/L that rounds to $0.00 as neutral, never negative", () => {
    expect(pnlDirection(-0.001, usd)).toBe(0)
    expect(pnlDirection(0.004, usd)).toBe(0)
    expect(pnlDirection(0, usd)).toBe(0)
    expect(pnlDirection(Number.NaN, usd)).toBe(0)
  })

  it("keeps the sign of a P/L that shows at least a cent", () => {
    expect(pnlDirection(-0.006, usd)).toBe(-1)
    expect(pnlDirection(12.5, usd)).toBe(1)
  })
})
