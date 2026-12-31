import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"

const gas = vi.hoisted(() => ({ short: false }))

vi.mock("@/app/lib/action-system/network-cost", async (original) => ({
  ...(await original<typeof import("@/app/lib/action-system/network-cost")>()),
  useEthShortfall: (action: string | undefined) => Boolean(action) && gas.short,
}))

import { ActionConfigureStage } from "@/app/components/action-page/action-configure-stage"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"

const preview: ActionPreviewUi = {
  allowed: true,
  amountLabel: "100 USDC",
  amountUsdLabel: "$100.00",
  rateLabel: "Borrow APY",
  rateValue: "5.20%",
  marketLabel: "Market",
  marketValue: "USDC · Core",
  balanceLabel: "Available to Borrow",
  balanceValue: "$5,000.00",
  maxAmount: 5000,
  metrics: [],
  platformFeeLabel: "$0.00",
  risk: null,
  blockedReason: null,
  validationErrors: [],
  warnings: [],
}

afterEach(() => {
  cleanup()
  gas.short = false
})

describe("too little ETH for the gas", () => {
  it("turns the form's button into the Swap form's Insufficient ETH, and opens nothing", () => {
    gas.short = true
    const onPrimary = vi.fn()
    render(
      <ActionConfigureStage stage="configure" verb="Borrow" amount="100" onAmountChange={() => undefined} preview={preview} assetSymbol="USDC" networkCost="borrow" onPrimary={onPrimary} />,
    )
    const button = screen.getByTestId("action-footer-primary")
    expect(button).toHaveTextContent("Insufficient ETH")
    expect(button).toBeDisabled()
  })

  it("turns Confirm on the review into Insufficient ETH, disabled", () => {
    gas.short = true
    render(<ActionReviewStage title="Review" preview={preview} networkCost="borrow" onPrimary={() => undefined} />)
    const button = screen.getByTestId("action-footer-primary")
    expect(button).toHaveTextContent("Insufficient ETH")
    expect(button).toBeDisabled()
  })

  it("leaves both buttons alone when the ETH covers the gas", () => {
    render(
      <ActionConfigureStage stage="configure" verb="Borrow" amount="100" onAmountChange={() => undefined} preview={preview} assetSymbol="USDC" networkCost="borrow" onPrimary={() => undefined} />,
    )
    expect(screen.getByTestId("action-footer-primary")).toHaveTextContent("Borrow 100 USDC")
    cleanup()
    render(<ActionReviewStage title="Review" preview={preview} networkCost="borrow" onPrimary={() => undefined} />)
    expect(screen.getByTestId("action-footer-primary")).toHaveTextContent("Confirm")
    expect(screen.getByTestId("action-footer-primary")).not.toBeDisabled()
  })
})
