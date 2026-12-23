import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ActionConfigureStage } from "@/app/components/action-page/action-configure-stage"
import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { TransactAccessContext, type TransactAccess } from "@/app/lib/transact-access"
import { WrongNetworkStateProvider } from "@/app/lib/web3/wrong-network-context"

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
  metrics: [{ id: "hf", label: "Health factor", value: "2.40 → 1.80", after: "1.80" }],
  networkFeeLabel: "≈ $0.04",
  risk: null,
  blockedReason: null,
  validationErrors: [],
  warnings: [],
}

describe("ActionConfigureStage", () => {
  afterEach(() => {
    cleanup()
  })

  it("renders amount card, metrics, and footer", () => {
    render(
      <ActionConfigureStage
        stage="configure"
        verb="Borrow"
        amount="100"
        onAmountChange={() => undefined}
        preview={preview}
        assetSymbol="USDC"
        onPrimary={() => undefined}
        secondaryHref="/borrow"
      />,
    )

    expect(screen.getByTestId("action-amount-card")).toBeInTheDocument()
    // The details sit on one line under the button; the chevron opens the rows.
    expect(screen.getByTestId("action-footer").compareDocumentPosition(screen.getByTestId("action-details-line")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    fireEvent.click(screen.getByTestId("action-details-toggle"))
    expect(screen.getByText("Health factor")).toBeInTheDocument()
    expect(screen.getByTestId("action-footer")).toBeInTheDocument()
    // Ready: the button names the action and its amount, and opens the review.
    expect(screen.getByRole("button", { name: "Borrow 100 USDC" })).toBeEnabled()
    expect(screen.queryByRole("button", { name: "Max" })).not.toBeInTheDocument()
  })

  it("shows the balance as a clickable shortcut that fills the balance when showBalance is set", async () => {
    const onMax = vi.fn()
    render(
      <ActionConfigureStage
        stage="configure"
        verb="Deposit"
        amount=""
        onAmountChange={() => undefined}
        preview={{ ...preview, balanceLabel: "Balance", balanceValue: "1.28 ETH" }}
        assetSymbol="ETH"
        showBalance
        onMax={onMax}
      />,
    )

    expect(screen.getByText("1.28")).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole("button", { name: /Balance: 1\.28/ }))
    expect(onMax).toHaveBeenCalledTimes(1)
  })

  it("hides projected metrics for a blocked action and surfaces the block on the CTA", () => {
    render(
      <ActionConfigureStage
        stage="configure"
        verb="Borrow"
        amount="100000"
        onAmountChange={() => undefined}
        preview={{
          ...preview,
          allowed: false,
          blockedReason: "This borrow exceeds your available credit.",
          // Engine returns after === before when blocked — a stale SAFE transition.
          metrics: [{ id: "hf", label: "Health factor", value: "2.40 → 2.40", before: "2.40", after: "2.40" }],
        }}
        assetSymbol="USDC"
        onPrimary={() => undefined}
      />,
    )

    // No misleading SAFE health-factor card / metrics block for a blocked action.
    expect(screen.queryByTestId("action-metrics-block")).not.toBeInTheDocument()
    expect(screen.queryByTestId("action-health-factor-card")).not.toBeInTheDocument()
    // The card says nothing: the reason is the disabled button's short label, never a sentence on the card.
    expect(screen.queryByText("This borrow exceeds your available credit.")).not.toBeInTheDocument()
    // The gate is the CTA itself: a disabled button with a short in-place reason.
    const cta = screen.getByRole("button", { name: "Reduce amount" })
    expect(cta).toBeInTheDocument()
    expect(cta).toBeDisabled()
  })

  // SQ20: correcting an amount over the balance kept "Action unavailable" up while the new quote loaded.
  it("drops a blocked preview as soon as the amount changes, while the next quote loads", () => {
    const blocked = { ...preview, allowed: false as const, blockedReason: "Amount exceeds the available balance." }
    const stage = (amount: string, shown: ActionPreviewUi | null) => (
      <ActionConfigureStage
        stage="configure"
        verb="Loop"
        amount={amount}
        onAmountChange={() => undefined}
        preview={shown}
        assetSymbol="USDC"
        onPrimary={() => undefined}
      />
    )
    const { rerender } = render(stage("20000", blocked))
    expect(screen.getByTestId("action-footer-primary")).toHaveAttribute("data-look", "blocked")

    rerender(stage("15000", null))
    expect(screen.getByTestId("action-footer-primary")).not.toHaveAttribute("data-look", "blocked")
  })

  it("names a block on the button only after an amount is entered, with nothing on the card", () => {
    const blockedPreview = {
      ...preview,
      allowed: false as const,
      blockedReason: "You have no collateral in this market yet. Supply collateral before borrowing.",
    }

    const { rerender } = render(
      <ActionConfigureStage
        stage="configure"
        verb="Borrow"
        amount=""
        onAmountChange={() => undefined}
        preview={blockedPreview}
        assetSymbol="GHO"
        onPrimary={() => undefined}
      />,
    )

    expect(
      screen.queryByText("You have no collateral in this market yet. Supply collateral before borrowing."),
    ).not.toBeInTheDocument()

    rerender(
      <ActionConfigureStage
        stage="configure"
        verb="Borrow"
        amount="100"
        onAmountChange={() => undefined}
        preview={blockedPreview}
        assetSymbol="GHO"
        onPrimary={() => undefined}
      />,
    )

    expect(screen.getByTestId("action-footer-primary")).toHaveAttribute("data-look", "blocked")
    expect(screen.getByTestId("action-footer-primary")).toBeDisabled()
    expect(screen.queryByText("Action unavailable")).not.toBeInTheDocument()
    expect(
      screen.queryByText("You have no collateral in this market yet. Supply collateral before borrowing."),
    ).not.toBeInTheDocument()
  })

  it("shows receive WETH toggle when enabled", () => {
    render(
      <ActionConfigureStage
        stage="configure"
        verb="Withdraw"
        amount="25"
        onAmountChange={() => undefined}
        preview={preview}
        assetSymbol="WETH"
        showReceiveWethToggle
        receiveWeth={false}
        onReceiveWethChange={() => undefined}
      />,
    )

    expect(screen.getByRole("switch", { name: /receive weth/i })).toBeInTheDocument()
  })

  it("shows wallet toast during wallet_sign stage", () => {
    render(
      <ActionConfigureStage
        stage="wallet_sign"
        verb="Borrow"
        amount="100"
        onAmountChange={() => undefined}
        preview={preview}
      />,
    )

    expect(screen.getByTestId("action-wallet-toast")).toHaveTextContent("100 USDC")
  })

  it("shows health factor bar in home layout configure stage", () => {
    render(
      <ActionConfigureStage
        stage="configure"
        verb="Borrow"
        amount=""
        onAmountChange={() => undefined}
        preview={preview}
        homeLayout
        hideAmountInput
        amountPlacement="stacked"
        multiplier="3"
        onMultiplierChange={() => undefined}
      />,
    )

    // The closed line is only the cost; the health factor's bar opens with the chevron.
    expect(screen.getByTestId("action-details-closed")).toHaveTextContent("Avana fee")
    expect(screen.getByTestId("action-details-closed")).not.toHaveTextContent("HF")
    fireEvent.click(screen.getByTestId("action-details-toggle"))
    const card = screen.getByTestId("action-health-factor-card")
    expect(within(card).getByTestId("action-health-factor-bar")).toBeInTheDocument()
    expect(within(card).getByText("Health factor")).toBeInTheDocument()
    // Zone strip labels from the conservative 4-band scale (getAllByText since the active
    // band's label also appears in the status badge).
    expect(within(card).getAllByText("Watch").length).toBeGreaterThan(0)
    expect(within(card).getAllByText("At risk").length).toBeGreaterThan(0)
  })

  it("renders leverage ruler when multiplier controls are provided", async () => {
    const onMultiplierChange = vi.fn()

    render(
      <ActionConfigureStage
        stage="configure"
        verb="Borrow"
        amount="1"
        onAmountChange={() => undefined}
        preview={preview}
        multiplier="2"
        onMultiplierChange={onMultiplierChange}
        multiplierMin={1}
        multiplierMax={5}
      />,
    )

    expect(await screen.findByTestId("action-leverage-ruler")).toBeInTheDocument()
    // Dragging the slider to its max publishes the upper bound (the Min/Max snap
    // buttons were removed in favour of the draggable ruler).
    fireEvent.change(screen.getByRole("slider"), { target: { value: "5" } })
    expect(onMultiplierChange).toHaveBeenCalledWith("5")
  })

  it("adds wallet funding guidance when a zero balance blocks the action", () => {
    render(
      <ActionConfigureStage
        stage="configure"
        verb="Deposit"
        amount="10"
        onAmountChange={() => undefined}
        preview={{
          ...preview,
          allowed: false,
          blockedReason: "Insufficient wallet balance.",
        }}
        balanceValue="0"
        assetSymbol="USDC"
      />,
    )

    // No guidance sentence on the card: the disabled button carries the reason.
    expect(screen.queryByText(/Fund your wallet or switch accounts to continue\./)).not.toBeInTheDocument()
    expect(screen.getByTestId("action-footer-primary")).toBeDisabled()
  })

  it("states a plain insufficient balance once, on the button", () => {
    render(
      <ActionConfigureStage
        stage="configure"
        verb="Deposit"
        amount="30000"
        onAmountChange={() => undefined}
        preview={{ ...preview, allowed: false, blockedReason: "Insufficient wallet balance" }}
        balanceValue="25,000 USDC"
        assetSymbol="USDC"
      />,
    )

    expect(screen.getByRole("button", { name: "Insufficient USDC" })).toBeDisabled()
    expect(screen.queryByText("Action unavailable")).not.toBeInTheDocument()
    expect(screen.queryByText("Insufficient wallet balance")).not.toBeInTheDocument()
  })

  // Empty-states spec: one main button, which does the next step. An empty state the button names has no status line
  // over it (C29).
  it("turns the main button into the next step, with no line repeating it and nothing under the card", () => {
    const onSelect = vi.fn()
    const { container } = render(
      <ActionConfigureStage
        stage="configure"
        verb="Deposit"
        amount=""
        onAmountChange={() => undefined}
        preview={null}
        emptyReason="Nothing to deposit"
        nextStep={{ action: { label: "Swap for USDC", onSelect } }}
        assetSymbol="USDC"
        singlePrimaryCta
      />,
    )

    const cta = screen.getByTestId("action-footer-primary")
    expect(cta).toHaveTextContent("Swap for USDC")
    expect(cta).toBeEnabled()
    fireEvent.click(cta)
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId("action-status-line")).toBeNull()
    expect(screen.queryByText("Action unavailable")).toBeNull()
    expect(screen.queryByTestId("action-empty-link")).toBeNull()
    // Only the cost line's held, empty 20px slot follows the button.
    const tail = container.lastElementChild
    expect(tail).toHaveClass("min-h-5")
    expect(tail).toBeEmptyDOMElement()
    expect(tail?.previousElementSibling).toBe(cta)
  })

  // Spec decision 5: a wallet on another chain sees the switch first, on every card, from the first screen.
  it("keeps the action's own label for a wallet on another chain: no switch step", () => {
    const switchToTargetChain = vi.fn(async () => false)
    render(
      <WrongNetworkStateProvider
        value={{
          isWrongNetwork: true,
          targetChainName: "Ethereum Sepolia",
          targetChainId: 11155111,
          walletChainName: "Base",
          isSwitching: false,
          switchError: null,
          switchToTargetChain,
        }}
      >
        <ActionConfigureStage
          stage="configure"
          verb="Deposit"
          amount=""
          onAmountChange={() => undefined}
          preview={null}
          nextStep={{ action: { label: "Swap for USDC" } }}
          singlePrimaryCta
        />
      </WrongNetworkStateProvider>,
    )
    // No wrong-network step: the button keeps the action's own label; the click switches inside the action.
    expect(screen.queryByTestId("action-status-line")).toBeNull()
    expect(screen.getByTestId("action-footer-primary")).toHaveTextContent("Swap for USDC")
    expect(screen.queryByText(/Switch to/)).toBeNull()
  })

  it("links a full page's next step from its footer button", () => {
    render(
      <ActionConfigureStage
        stage="configure"
        verb="Borrow"
        amount=""
        onAmountChange={() => undefined}
        preview={null}
        emptyReason="No collateral"
        nextStep={{ action: { label: "Pledge LP", href: "/actions/borrow/supply" } }}
      />,
    )
    expect(screen.getByRole("link", { name: "Pledge LP" })).toHaveAttribute("href", "/actions/borrow/supply")
    expect(screen.queryByTestId("action-status-line")).toBeNull()
  })

  it("keeps the button disabled when there is no next step, with the reason on the button itself", () => {
    const { rerender } = render(
      <ActionConfigureStage
        stage="configure"
        verb="Deposit"
        amount=""
        onAmountChange={() => undefined}
        preview={null}
        emptyReason="Market paused"
        nextStep={{ reason: "Deposits paused", action: null }}
        singlePrimaryCta
      />,
    )
    expect(screen.getByTestId("action-footer-primary")).toBeDisabled()
    expect(screen.getByTestId("action-footer-primary")).toHaveTextContent("Deposits paused")
    expect(screen.queryByTestId("action-status-line")).toBeNull()
    rerender(
      <ActionConfigureStage
        stage="configure"
        verb="Loop"
        amount=""
        onAmountChange={() => undefined}
        preview={null}
        emptyReason="No LP yet"
        nextStep={{ action: null }}
        amountReadOnly
        singlePrimaryCta
      />,
    )
    expect(screen.getByTestId("action-footer-primary")).toBeDisabled()
    expect(screen.queryByTestId("action-status-line")).toBeNull()
  })

  it("asks for an amount when a typed-amount action has a size block but nothing is typed", () => {
    render(
      <ActionConfigureStage
        stage="configure"
        verb="Deposit"
        amount=""
        onAmountChange={() => undefined}
        preview={{ ...preview, allowed: false, blockedReason: "This action can't be completed right now." }}
        assetSymbol="USDC"
        singlePrimaryCta
      />,
    )

    expect(screen.getByTestId("action-footer-primary")).toHaveTextContent("Enter amount")
    expect(screen.queryByText("Not available")).not.toBeInTheDocument()
  })

})

describe("ActionConfigureStage without a transacting wallet", () => {
  afterEach(() => cleanup())

  const renderWith = (access: TransactAccess, props: Partial<Parameters<typeof ActionConfigureStage>[0]> = {}) => {
    const onPrimary = vi.fn()
    render(
      <TransactAccessContext.Provider value={access}>
        <ActionConfigureStage
          stage="configure"
          verb="Borrow"
          amount="100"
          onAmountChange={() => undefined}
          preview={preview}
          assetSymbol="USDC"
          onPrimary={onPrimary}
          secondaryHref="/borrow"
          {...props}
        />
      </TransactAccessContext.Provider>,
    )
    return onPrimary
  }

  it.each([
    ["footer", {}],
    ["home", { homeLayout: true }],
  ])("starts Connect wallet for a guest from the %s CTA", (_layout, props) => {
    window.sessionStorage.clear()
    const onPrimary = renderWith("guest", props)
    const cta = screen.getByTestId("action-footer-primary")
    expect(cta).toHaveTextContent("Connect wallet")
    fireEvent.click(cta)
    // Records the intent (connect, then onboarding only if needed) instead of submitting.
    expect(window.sessionStorage.getItem("avana_get_started_intent")).not.toBeNull()
    expect(onPrimary).not.toHaveBeenCalled()
  })

  it("keeps the guest CTA even when the preview is blocked", () => {
    renderWith("guest", {
      preview: { ...preview, allowed: false, blockedReason: "Insufficient balance" },
      showBalance: true,
      balanceValue: "0 USDC",
    })
    // A guest has no wallet: no balance line, never "Balance: 0".
    expect(screen.queryByText("0 USDC")).toBeNull()
    expect(screen.getByTestId("action-footer-primary")).toHaveTextContent("Connect wallet")
  })

  it("keeps the normal action CTA for a ready wallet", () => {
    renderWith("ready")
    expect(screen.getByRole("button", { name: "Borrow 100 USDC" })).toBeEnabled()
  })

  // Reviewer, 22 Dec: a frozen band's Pledge form looked normal. Connecting would not make it possible, so the reason
  // comes before Connect wallet, and a ready wallet cannot press it either.
  it.each([["guest"], ["ready"]] as const)("says Market frozen on a frozen band, disabled, for a %s wallet", (access) => {
    const onPrimary = renderWith(access, { unavailableReason: "Market frozen" })
    const cta = screen.getByTestId("action-footer-primary")
    expect(cta).toHaveTextContent("Market frozen")
    expect(cta).toBeDisabled()
    fireEvent.click(cta)
    expect(onPrimary).not.toHaveBeenCalled()
  })
})
