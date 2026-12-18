import { act, cleanup, render, screen, within } from "@testing-library/react"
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
  it("renders pending hero with amount context", async () => {
    render(<ActionProcessingStage verb="Deposit" preview={preview} closeHref="/lend" />)

    expect(screen.getByTestId("action-processing-stage")).toBeInTheDocument()
    expect(screen.queryByText("Pending")).not.toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "Depositing WETH" })).toBeInTheDocument()
    expect(screen.getByTestId("processing-narration")).toBeInTheDocument()
    expect(screen.getByText("Confirm in wallet")).toBeInTheDocument()
    // The redundant executionSteps list is intentionally NOT rendered — the narration
    // animation above already conveys the per-verb steps (was duplicated on every action).
    expect(screen.queryByRole("list", { name: "Execution steps" })).not.toBeInTheDocument()
    expect(screen.queryByText("Loop 1: Borrow")).not.toBeInTheDocument()
    // One pending screen everywhere (#14): no "Wallet steps" list and no "Keep running" button.
    expect(screen.queryByText("Wallet steps")).toBeNull()
    expect(screen.queryByText("Keep running")).toBeNull()
  })

  // M19 (3 Dec 2026): a Loop's amount is in dollars, and the icon circle drew "$1," from "$1,000.00". An LP pair's
  // action shows the pair's two icons, as its receipt does.
  it("shows an LP pair's two icons, not a placeholder cut from its dollar amount", () => {
    const { container } = render(
      <ActionProcessingStage
        verb="Loop"
        preview={{ ...preview, amountLabel: "$1,000.00", assetSymbol: "ETH", borrowSymbol: "USDT" }}
        closeHref="/loop"
      />,
    )

    expect(container.querySelector(".w-\\[72px\\]")?.children).toHaveLength(2)
    expect(within(container).queryByText("$1,")).toBeNull()
  })

  // 17 Dec Sepolia run: after signing, the button still read "Confirm in wallet" while the block was awaited, and
  // a batch's pending line had no hash.
  it("stops asking for the wallet once it has signed, and links the hash as soon as it is known", () => {
    render(<ActionProcessingStage verb="Deposit" preview={preview} closeHref="/lend" />)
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

  it("uses the correct verb inflection for remove flows", () => {
    render(<ActionProcessingStage verb="Remove" preview={{ ...preview, amountLabel: "25%" }} closeHref="/portfolio" />)

    expect(screen.getByRole("heading", { name: "Removing 25%" })).toBeInTheDocument()
  })
})
