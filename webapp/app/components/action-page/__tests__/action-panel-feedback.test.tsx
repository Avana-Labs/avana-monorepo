import { cleanup } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { actionSummaryRows } from "@/app/components/action-page/action-metrics"
import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { loopLeverageCap } from "@/app/lib/loop-system/leverage-limits"

const push = vi.fn()
const back = vi.fn()
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, back, replace: vi.fn() }),
}))

const preview: ActionPreviewUi = {
  allowed: true,
  amountLabel: "100 USDC",
  amountUsdLabel: "≈ $100.00",
  rateLabel: "Borrow APY",
  rateValue: "5.20%",
  marketLabel: "Market",
  marketValue: "USDC · Core",
  balanceLabel: "Available to Borrow",
  balanceValue: "$5,000.00",
  maxAmount: 5000,
  metrics: [
    { id: "total-debt", label: "Total debt", value: "$0 → $100", before: "$0", after: "$100" },
    { id: "health-factor", label: "Health factor", value: "∞ → 2.40", before: "∞", after: "2.40" },
  ],
  platformFeeLabel: "~ $0.10",
  risk: null,
  blockedReason: null,
  validationErrors: [],
  warnings: [],
}

afterEach(() => {
  cleanup()
  push.mockReset()
  back.mockReset()
  window.history.replaceState(null, "", "/")
})

describe("action summary rows", () => {

  it("states the fee even for a blocked action whose metrics are hidden", () => {
    const rows = actionSummaryRows(
      { ...preview, metrics: [...preview.metrics, { id: "costs", label: "Costs", value: "$1" }] },
      { showMetrics: false },
    )
    expect(rows.map((row) => row.id)).toContain("summary-fee")
  })
})

describe("loop leverage cap", () => {
  it("stops at the public maximum when the risk rules allow more", () => {
    expect(
      loopLeverageCap({ maxLeverage: 4, collateralFactor: 0.8, liquidationThreshold: 0.85, minHealthFactor: 1.05 }),
    ).toBe(4)
  })

  it("stops inside the leverage the health factor allows when it is below the public maximum", () => {
    // Health 0.85 × L / (L − 1) ≥ 1.2 → L ≤ 3.43; the ruler ends a step inside it.
    expect(
      loopLeverageCap({ maxLeverage: 5, collateralFactor: 0.9, liquidationThreshold: 0.85, minHealthFactor: 1.2 }),
    ).toBe(3.42)
  })
})
