import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ActionSuccessUi } from "@/app/lib/action-system/contracts"
import { mapBorrowSuccessToActionUi } from "@/app/lib/action-system/adapters/borrow-preview-mapper"

// Capture the platform fee the success stage hands to the receipt without depending
// on currency formatting.
vi.mock("@/app/components/action-page/transaction-receipt", () => ({
  TransactionReceipt: ({ data }: { data: { platformFeeUsd?: number | null; networkCostLabel?: string | null } }) => (
    <>
      <div data-testid="platform-fee">{String(data.platformFeeUsd)}</div>
      <div data-testid="network-cost">{String(data.networkCostLabel)}</div>
    </>
  ),
}))

// The Network cost label Configure and Review read for an action (gas × ETH price, or Sandbox's flat cost).
vi.mock("@/app/lib/action-system/network-cost", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/action-system/network-cost")>()),
  useNetworkCostLabel: (action: string | undefined) => (action ? `~ $0.42 (${action})` : undefined),
}))

import { ActionSuccessStage } from "@/app/components/action-page/action-success-stage"

const base: ActionSuccessUi = {
  title: "Deposit successful",
  description: "processed",
  receiptHash: "sim-xyz",
  metrics: [],
  primaryCtaLabel: "View",
  primaryCtaHref: "/earn",
  secondaryCtaLabel: "Done",
}

const preview = {
  quoteId: "q",
  amountLabel: "1000 USDC",
  amountUsd: 1000,
  rateLabel: "Supply APY",
  rateValue: "5.00%",
  marketValue: "USDC · Core",
}

afterEach(cleanup)

describe("ActionSuccessStage platform fee", () => {
  it("shows the Q-409 front-end fee of the action (10 bps by default) on the receipt", () => {
    const success = mapBorrowSuccessToActionUi({
      ...base,
      href: "/earn",
      preview,
      verb: "Deposit",
      feeAction: "supply",
    })
    expect(success.receiptContext?.platformFeeUsd).toBe(1)
    render(<ActionSuccessStage closeHref="/earn" success={{ ...success, receiptHash: "sim-xyz" }} />)
    expect(screen.getByTestId("platform-fee").textContent).toBe("1")
  })

  // SQ24: the Lend receipt dropped the Network cost row Review showed; every action receipt now repeats it.
  it("repeats the review's Network cost on the receipt", () => {
    const success = mapBorrowSuccessToActionUi({ ...base, href: "/earn", preview, verb: "Deposit", feeAction: "supply" })
    render(<ActionSuccessStage closeHref="/earn" networkCost="lend-deposit" success={{ ...success, receiptHash: "sim-xyz" }} />)
    expect(screen.getByTestId("network-cost").textContent).toBe("~ $0.42 (lend-deposit)")
  })

  it("leaves the Network cost row out when the action states none", () => {
    const success = mapBorrowSuccessToActionUi({ ...base, href: "/earn", preview, verb: "Deposit", feeAction: "supply" })
    render(<ActionSuccessStage closeHref="/earn" success={{ ...success, receiptHash: "sim-xyz" }} />)
    expect(screen.getByTestId("network-cost").textContent).toBe("null")
  })

  it("charges no front-end fee for claim, which is not a Q-409 action", () => {
    const success = mapBorrowSuccessToActionUi({ ...base, href: "/borrow", preview, verb: "Claim", feeAction: null })
    expect(success.receiptContext?.platformFeeUsd).toBe(0)
  })

  it("keeps the fee a swap receipt carries", () => {
    render(
      <ActionSuccessStage
        closeHref="/actions/swap"
        success={{
          ...base,
          title: "Swap successful.",
          receiptContext: {
            verb: "Sold",
            amountLabel: "1 WETH",
            rateLabel: "Received",
            rateValue: "1900 USDC",
            marketValue: "Uniswap",
            platformFeeUsd: 0.24,
          },
        }}
      />,
    )
    expect(screen.getByTestId("platform-fee").textContent).toBe("0.24")
  })
})
