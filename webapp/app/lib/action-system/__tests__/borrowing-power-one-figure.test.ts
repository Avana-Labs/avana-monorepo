import { describe, expect, it } from "vitest"
import {
  mapBorrowRemovePreviewToActionUi,
  mapBorrowTransactionPreviewToActionUi,
} from "@/app/lib/action-system/adapters/borrow-preview-mapper"
import { borrowLimits, SAFE_BORROW_HEALTH_FACTOR } from "@/app/lib/borrow-system/borrow-limits"

// A position with $3,997.54 of collateral, $3,198.03 of liquidation value (collateral × collateral factor, 80%) and
// $452.58 of debt. The full capacity left is $2,745.45 (a health factor of 1.00); the safe maximum, the Borrow page's
// "Available" and the Borrow form's Max, stops at the Max LTV shown, 72% (80% / 1.10 rounded down):
// $3,997.54 × 72% − $452.58 = $2,425.65. Remove printed the first under "Borrowing power".
const LIQUIDATION_VALUE_USD6 = 3_198_030_000n
const DEBT_USD6 = 452_580_000n
const hfWad = (liquidationUsd6: bigint, debtUsd6: bigint) => (debtUsd6 > 0n ? (liquidationUsd6 * 10n ** 18n) / debtUsd6 : null)

const snapshot = (liquidationUsd6: bigint, debtUsd6: bigint) => ({
  collateralValueUsd6: (liquidationUsd6 * 10n) / 8n,
  borrowCapacityUsd6: liquidationUsd6,
  availableBorrowCapacityUsd6: liquidationUsd6 - debtUsd6,
  totalBorrowedUsd6: debtUsd6,
  healthFactorWad: hfWad(liquidationUsd6, debtUsd6),
  currentLtvWad: 0n,
})

const preview = (before: ReturnType<typeof snapshot>, after: ReturnType<typeof snapshot>) =>
  ({ intent: { id: "x" }, allowed: true, before, after, validationErrors: [], warnings: [] }) as never

const metric = (ui: { metrics: ReadonlyArray<{ id: string; before?: string; after?: string }> }, id: string) =>
  ui.metrics.find((row) => row.id === id)

const removeOptions = { percent: 25, safePercent: 100, removeUsd: 999.38, marketLabel: "WBTC / USDC", poolLabel: "WBTC / USDC" }

describe("Borrowing power is one figure on every form", () => {
  it("Remove names the safe maximum, as Borrow's Available, never the full capacity", () => {
    const before = snapshot(LIQUIDATION_VALUE_USD6, DEBT_USD6)
    const after = snapshot((LIQUIDATION_VALUE_USD6 * 3n) / 4n, DEBT_USD6)
    const ui = mapBorrowRemovePreviewToActionUi(preview(before, after), removeOptions)
    expect(metric(ui, "borrowing-power")?.before).toBe("$2,425.65")
    expect(metric(ui, "borrowing-power")?.before).not.toBe("$2,745.45")
    // After removing a quarter of the collateral: $2,998.15 × 72% − $452.58 = $1,706.09.
    expect(metric(ui, "borrowing-power")?.after).toBe("$1,706.09")
  })

  it("Remove and Borrow state the same Borrowing power for the same account", () => {
    const account = snapshot(LIQUIDATION_VALUE_USD6, DEBT_USD6)
    const remove = mapBorrowRemovePreviewToActionUi(preview(account, account), removeOptions)
    const borrow = mapBorrowTransactionPreviewToActionUi(preview(account, account), {
      symbol: "USDC",
      amountUsd: 0,
      priceUsd: 1,
      marketLabel: "WBTC / USDC",
      ratePct: 5,
      balanceLabel: "Available to borrow",
      balanceUsd: 10_000,
    })
    expect(metric(remove, "borrowing-power")?.before).toBe(metric(borrow, "borrowing-power")?.before)
    // The Borrow page's Available (`availableToBorrowUsd`) is the same `borrowLimits` safe maximum.
    const available = borrowLimits({ liquidationValueUsd: 3_198.03, debtUsd: 452.58, borrowPowerUsd: 2_745.45, liquidityUsd: null, collateralUsd: 3_997.5375 })
    expect(available.safeUsd).toBeCloseTo(3_997.5375 * 0.72 - 452.58, 6)
    expect(available.safeUsd).toBeLessThan(3_198.03 / SAFE_BORROW_HEALTH_FACTOR - 452.58)
    expect(metric(borrow, "borrowing-power")?.before).toBe("$2,425.65")
  })

  it("Remove states the balance once, with no collateral row beside it", () => {
    const account = snapshot(LIQUIDATION_VALUE_USD6, 0n)
    const ui = mapBorrowRemovePreviewToActionUi(preview(account, account), removeOptions)
    const labels = ui.metrics.map((row) => row.label)
    expect(labels.filter((label) => label === "Net balance")).toHaveLength(1)
    expect(labels).not.toContain("Net collateral")
  })
})
