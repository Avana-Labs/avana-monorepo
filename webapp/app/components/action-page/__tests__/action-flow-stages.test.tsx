import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"

const preview: ActionPreviewUi = {
  allowed: true,
  amountLabel: "1,000 USDC",
  amountUsdLabel: "≈ $1,000.00",
  rateLabel: "Borrow APY",
  rateValue: "5.20%",
  marketLabel: "Market",
  marketValue: "USDC · Core",
  balanceLabel: "Available to Borrow",
  balanceValue: "$5,000.00",
  maxAmount: 5000,
  metrics: [{ id: "hf", label: "Health factor", value: "2.40 → 1.80" }],
  networkFeeLabel: "≈ $0.04",
  risk: null,
  blockedReason: null,
  validationErrors: [],
  warnings: [],
}

afterEach(() => {
  cleanup()
})

describe("action stage flow UI", () => {

  it("requires explicit confirmation for a gated review", async () => {
    const user = userEvent.setup()
    const onPrimary = vi.fn()
    const onCheckedChange = vi.fn()
    render(
      <ActionReviewStage
        title="Review swap"
        preview={preview}
        primaryLabel="Swap"
        onPrimary={onPrimary}
        confirmationGate={{
          checked: false,
          onCheckedChange,
          label: "I understand this swap may result in a significant loss of value.",
        }}
      />,
    )

    expect(screen.getByRole("button", { name: "Swap" })).toBeDisabled()
    await user.click(screen.getByRole("checkbox"))
    expect(onCheckedChange).toHaveBeenCalledWith(true)
  })
})
