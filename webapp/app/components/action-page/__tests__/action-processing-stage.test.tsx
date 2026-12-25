import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { ActionProcessingStage } from "@/app/components/action-page/action-processing-stage"
import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { reportChainProgress, resetChainProgress } from "@/app/lib/routers/wallet-steps"

const preview: ActionPreviewUi = {
  allowed: true,
  amountLabel: "1.5 WETH",
  amountUsdLabel: "≈ $4,500.00",
  rateLabel: "Net APY",
  rateValue: "8.10%",
  marketLabel: "Market",
  marketValue: "WETH · Core",
  balanceLabel: "Multiplier",
  balanceValue: "2.50x",
  maxAmount: 3,
  metrics: [],
  networkFeeLabel: "≈ $0.04",
  risk: null,
  blockedReason: null,
  validationErrors: [],
  warnings: [],
  executionSteps: [
    { id: "supply", label: "Supply initial collateral" },
    { id: "borrow", label: "Loop 1: Borrow" },
  ],
}

afterEach(cleanup)

describe("ActionProcessingStage", () => {

  // After signing, the button still read "Confirm in wallet" while the block was awaited, and
  // a batch's pending line had no hash.
  it("stops asking for the wallet once it has signed, and links the hash as soon as it is known", () => {
    render(<ActionProcessingStage verb="Deposit" preview={preview} closeHref="/earn" />)
    expect(screen.getByTestId("action-footer-primary").textContent).toContain("Confirm in wallet")

    act(() => reportChainProgress({ sentAt: Date.now(), chainId: 11155111 }))
    expect(screen.getByTestId("action-footer-primary").textContent).toContain("Depositing…")
    expect(screen.queryByText("Confirm in wallet")).toBeNull()
    expect(screen.getByText("Waiting for a block")).toBeInTheDocument()
    expect(screen.queryByRole("link")).toBeNull()

    act(() => reportChainProgress({ hash: `0x${"ab".repeat(32)}`, chainId: 11155111 }))
    expect(screen.getByRole("link").getAttribute("href")).toContain(`/tx/0x${"ab".repeat(32)}`)
    act(() => resetChainProgress())
  })
})
