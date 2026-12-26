import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { ActionProcessingStage } from "@/app/components/action-page/action-processing-stage"
import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { reportChainProgress, reportWalletStep, resetChainProgress, resetWalletStepProgress } from "@/app/lib/routers/wallet-steps"

const GHO = "0x00000000000000000000000000000000000000c2" as const
const APPROVE_HASH = `0x${"aa".repeat(32)}`
const TX_HASH = `0x${"bb".repeat(32)}`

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
  afterEach(() => {
    resetWalletStepProgress()
    resetChainProgress()
  })

  it("lists every step from the start and keeps the rows while they move on; the button says whose turn it is", () => {
    const planned: ActionPreviewUi = {
      ...preview,
      amountLabel: "1,000 GHO",
      walletSteps: [{ kind: "approve", token: GHO, symbol: "GHO" }, { kind: "transaction" }],
    }
    render(<ActionProcessingStage verb="Deposit" preview={planned} closeHref="/earn" />)
    const rows = () => screen.getAllByTestId("processing-step")
    expect(rows().map((row) => row.textContent)).toEqual(["Approve GHOConfirm in wallet", "Deposit 1,000 GHOWaiting"])
    expect(screen.getByTestId("action-footer-primary").textContent).toContain("Confirm in wallet")

    act(() => reportWalletStep({ kind: "approve", token: GHO, phase: "waiting" }))
    act(() => reportChainProgress({ hash: APPROVE_HASH, chainId: 11155111 }))
    expect(rows()).toHaveLength(2)
    expect(rows()[0]!.dataset.state).toBe("confirming")
    expect(screen.getByRole("link").getAttribute("href")).toContain(`/tx/${APPROVE_HASH}`)
    expect(screen.getByTestId("action-footer-primary").textContent).toContain("Confirming…")

    act(() => reportWalletStep({ kind: "approve", token: GHO, phase: "done" }))
    act(() => reportWalletStep({ kind: "transaction", phase: "waiting" }))
    expect(rows().map((row) => row.dataset.state)).toEqual(["done", "wallet"])
    expect(screen.getByTestId("action-footer-primary").textContent).toContain("Confirm in wallet")

    act(() => reportChainProgress({ hash: TX_HASH, chainId: 11155111 }))
    act(() => reportWalletStep({ kind: "transaction", phase: "done" }))
    expect(rows().map((row) => row.dataset.state)).toEqual(["done", "confirming"])
    act(() => reportChainProgress({ block: 123n }))
    expect(rows().map((row) => row.dataset.state)).toEqual(["done", "done"])
    expect(screen.getByTestId("action-footer-primary").textContent).not.toContain("Depositing")
    expect(screen.queryByText("Waiting for a block")).toBeNull()
  })

  it("names the position manager's approval and a pledge sent first by what they do", () => {
    const planned: ActionPreviewUi = {
      ...preview,
      amountLabel: "1,000 GHO",
      walletSteps: [{ kind: "approve", purpose: "manager" }, { kind: "transaction", purpose: "pledge" }, { kind: "transaction" }],
    }
    render(<ActionProcessingStage verb="Borrow" preview={planned} closeHref="/borrow" />)
    expect(screen.getAllByTestId("processing-step").map((row) => row.textContent)).toEqual([
      "Allow AvanaConfirm in wallet",
      "PledgeWaiting",
      "Borrow 1,000 GHOWaiting",
    ])
  })
})
