import { act, cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ActionConfigureStage } from "@/app/components/action-page/action-configure-stage"
import { ActionProcessingStage } from "@/app/components/action-page/action-processing-stage"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { reportActionFailure, reportWalletCancelled } from "@/app/lib/routers/wallet-steps"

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
  it("P1-18 uses FX and APY-specific help for swap rates and the market breakdown", async () => {
    const user = userEvent.setup()
    const swapPreview = {
      ...preview,
      rateLabel: "Rate",
      rateValue: "1 USDC = 0.00031 WETH",
      marketValue: "Ethereum",
    }
    const { unmount } = render(
      <ActionConfigureStage
        stage="configure"
        verb="Swap"
        amount="1000"
        onAmountChange={() => undefined}
        preview={swapPreview}
        assetSymbol="USDC"
      />,
    )

    // Configure leads its one line with the rate; its help shows where the rows are listed (Review).
    expect(screen.getByTestId("action-details-closed")).toHaveTextContent("1 USDC = 0.00031 WETH")
    unmount()

    render(
      <ActionReviewStage
        title="Review borrow"
        preview={{
          ...preview,
          rateLabel: "",
          rateValue: "",
          marketBreakdown: {
            collateral: { symbol: "ETH", apy: "3.10%" },
            borrow: { symbol: "USDC", apy: "5.20%" },
          },
        }}
      />,
    )

    // The two market APY rows show flat: two extra lines do not earn "Show more" (A14).
    expect(screen.queryByTestId("action-summary-more-toggle")).toBeNull()
    await user.click(screen.getByRole("button", { name: "More information about Collateral APY" }))
    expect(screen.getByRole("tooltip")).toHaveTextContent("Annualized yield earned by the collateral asset")
    await user.click(screen.getByRole("button", { name: "More information about Borrow APY" }))
    expect(screen.getByRole("tooltip")).toHaveTextContent("Annualized cost to borrow")
    expect(screen.queryByText(/market this action applies to/i)).not.toBeInTheDocument()
  })

  it("configure stage offers Review then review stage offers confirm verb", async () => {
    const user = userEvent.setup()
    const onPrimary = vi.fn()
    const onBack = vi.fn()

    const { rerender } = render(
      <ActionConfigureStage
        stage="configure"
        verb="Borrow"
        amount="1000"
        onAmountChange={() => undefined}
        preview={preview}
        assetSymbol="USDC"
        onPrimary={onPrimary}
        onSecondary={onBack}
        canGoBack
      />,
    )

    expect(screen.getByRole("button", { name: /^Borrow/ })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /^Borrow/ }))
    expect(onPrimary).toHaveBeenCalledTimes(1)

    rerender(
      <ActionReviewStage
        title="Review borrow"
        preview={preview}
        primaryLabel="Borrow"
        onPrimary={() => undefined}
        onSecondary={onBack}
      />,
    )

    expect(screen.getByTestId("action-review-stage")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Borrow" })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it("shows the risk message once on review when the Note warning duplicates it", () => {
    const message = "This leverage reduces your safety buffer."
    render(
      <ActionReviewStage
        title="Review borrow"
        preview={{
          ...preview,
          rateLabel: "",
          rateValue: "",
          risk: { level: "warning", title: "Review leverage carefully", message },
          warnings: [message],
        }}
        primaryLabel="Borrow"
        onPrimary={() => undefined}
        onSecondary={() => undefined}
      />,
    )

    // The risk banner shows the message; the duplicate "Note" row is suppressed.
    expect(screen.getByTestId("action-risk-banner")).toHaveTextContent(message)
    expect(screen.queryByText("Note")).not.toBeInTheDocument()
    expect(screen.getAllByText(message)).toHaveLength(1)
  })

  // #18, #32 (Josue 12-15): no "Note" box on a review, whatever the warning says.
  it("shows every failure as one notice under the review's buttons, a cancel in the wallet too", () => {
    const { unmount } = render(
      <ActionReviewStage title="Review deposit" preview={preview} primaryLabel="Deposit" onPrimary={() => undefined} onSecondary={() => undefined} />,
    )
    expect(screen.queryByTestId("action-failure-notice")).toBeNull()

    act(() => reportWalletCancelled(true))
    const notice = screen.getByTestId("action-failure-notice")
    expect(notice.textContent).toBe("Something went wrongTransaction was cancelled")
    // Under the buttons, and the amounts stay.
    const button = screen.getByRole("button", { name: "Deposit" })
    expect(button.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByTestId("action-review-cancelled")).toBeNull()

    act(() => reportActionFailure("Transaction reverted"))
    expect(screen.getByTestId("action-failure-notice").textContent).toBe("Something went wrongTransaction reverted")

    // Leaving the review clears the notice.
    unmount()
    render(
      <ActionReviewStage title="Review deposit" preview={preview} primaryLabel="Deposit" onPrimary={() => undefined} onSecondary={() => undefined} />,
    )
    expect(screen.queryByTestId("action-failure-notice")).toBeNull()
  })

  it("shows no Note box on review", () => {
    const note = "Cooldown applies to your full staking balance. Stake remains slashable during cooldown."
    render(
      <ActionReviewStage
        title="Review start cooldown"
        preview={{ ...preview, warnings: [note] }}
        primaryLabel="Start cooldown"
        onPrimary={() => undefined}
        onSecondary={() => undefined}
      />,
    )
    expect(screen.queryByTestId("action-review-note")).toBeNull()
    expect(screen.queryByText(note)).toBeNull()
  })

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

  it("processing stage has no status badge", () => {
    render(<ActionProcessingStage verb="Deposit" preview={preview} closeHref="/earn" />)
    expect(screen.getByTestId("action-processing-stage")).toBeInTheDocument()
    expect(screen.queryByText("Pending")).not.toBeInTheDocument()
  })
})
