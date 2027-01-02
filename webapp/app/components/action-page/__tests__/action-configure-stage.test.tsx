import type { ComponentProps } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ActionConfigureStage } from "@/app/components/action-page/action-configure-stage"
import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { TransactAccessContext, type TransactAccess } from "@/app/lib/transact-access"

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

  // Correcting an amount over the balance kept "Action unavailable" up while the new quote loaded.
  it("drops a blocked preview as soon as the amount changes, while the next quote loads", () => {
    const blocked = { ...preview, allowed: false as const, blockedReason: "Amount exceeds the available balance." }
    const stage = (amount: string, shown: ActionPreviewUi | null) => (
      <ActionConfigureStage
        stage="configure"
        verb="Leverage"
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
    // A refused amount sends nothing: no "Avana fee $0.00" under "Insufficient USDC".
    expect(screen.queryByText(/Avana fee/)).not.toBeInTheDocument()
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
        verb="Leverage"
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
  ])("starts Get Started for a guest from the %s CTA", (_layout, props) => {
    window.sessionStorage.clear()
    const onPrimary = renderWith("guest", props)
    const cta = screen.getByTestId("action-footer-primary")
    expect(cta).toHaveTextContent("Get Started")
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
    expect(screen.getByTestId("action-footer-primary")).toHaveTextContent("Get Started")
  })

  it("keeps the normal action CTA for a ready wallet", () => {
    renderWith("ready")
    expect(screen.getByRole("button", { name: "Borrow 100 USDC" })).toBeEnabled()
  })

  // A frozen band's Pledge form looked normal. Connecting would not make it possible, so the reason
  // comes before Get Started, and a ready wallet cannot press it either.
  it.each([["guest"], ["ready"]] as const)("says Market frozen on a frozen band, disabled, for a %s wallet", (access) => {
    const onPrimary = renderWith(access, { unavailableReason: "Market frozen" })
    const cta = screen.getByTestId("action-footer-primary")
    expect(cta).toHaveTextContent("Market frozen")
    expect(cta).toBeDisabled()
    fireEvent.click(cta)
    expect(onPrimary).not.toHaveBeenCalled()
  })
})

describe("ActionConfigureStage amount decimals", () => {
  afterEach(() => cleanup())

  const typed = `0.${"1".repeat(18)}`
  function typeInto(props: Partial<ComponentProps<typeof ActionConfigureStage>>) {
    cleanup()
    const onAmountChange = vi.fn()
    render(
      <ActionConfigureStage stage="configure" verb="Deposit" amount="" onAmountChange={onAmountChange} preview={null} {...props} />,
    )
    fireEvent.change(screen.getByLabelText("Deposit amount"), { target: { value: typed } })
    return onAmountChange.mock.calls.at(-1)?.[0]
  }

  it("stops a token's field at the places the token holds", () => {
    expect(typeInto({ assetSymbol: "USDC" })).toBe("0.111111")
    expect(typeInto({ assetSymbol: "WBTC" })).toBe("0.11111111")
    expect(typeInto({ assetSymbol: "GHO" })).toBe(typed)
  })

  it("keeps the places a page states, and a pool's or a unit's figure as typed", () => {
    expect(typeInto({ assetSymbol: "USDC", amountDecimals: 2 })).toBe("0.11")
    expect(typeInto({ assetSymbol: "USDC", borrowSymbol: "USDe" })).toBe(typed)
    expect(typeInto({ assetSymbol: "USDC", amountUnitLabel: "USD" })).toBe(typed)
  })
})

// No fee or gas line under the button until there is an amount: its room is held so the button never moves.
describe("the line under an action's button", () => {
  afterEach(cleanup)
  const stage = (amount: string, shown: ActionPreviewUi | null) =>
    render(
      <ActionConfigureStage
        stage="configure"
        verb="Borrow"
        amount={amount}
        onAmountChange={() => undefined}
        preview={shown}
        assetSymbol="USDC"
        networkCost="borrow"
        onPrimary={() => undefined}
      />,
    )

  it("is empty before an amount", () => {
    stage("", null)
    expect(screen.queryByText(/Avana fee/)).toBeNull()
    expect(screen.queryByTestId("action-details-line")).toBeNull()
  })

  it("is empty before an amount even when the form is quoted at rest", () => {
    stage("", { ...preview, platformFeeLabel: "$0.00" })
    expect(screen.queryByText(/Avana fee/)).toBeNull()
    expect(screen.queryByTestId("action-details-line")).toBeNull()
  })

  it("is empty while there is nothing to send, quoted or not", () => {
    render(
      <ActionConfigureStage
        stage="configure"
        verb="Collect"
        amount=""
        onAmountChange={() => undefined}
        preview={{ ...preview, platformFeeLabel: "$0.00" }}
        emptyReason="No fees yet"
        networkCost="borrow-claim"
        hideAmountInput
        onPrimary={() => undefined}
      />,
    )
    expect(screen.queryByText(/Avana fee/)).toBeNull()
  })

  // Collect on a pool page with nothing pledged read "Avana fee $0.00 · ~$0.40" under its disabled button.
  it("is empty when the button states why nothing can be sent", () => {
    render(
      <ActionConfigureStage
        stage="configure"
        verb="Collect"
        amount=""
        onAmountChange={() => undefined}
        preview={{ ...preview, platformFeeLabel: "$0.00" }}
        nextStep={{ reason: "No LP pledged" }}
        networkCost="borrow-claim"
        hideAmountInput
        amountRequired={false}
        onPrimary={() => undefined}
      />,
    )
    expect(screen.getByTestId("action-footer-primary")).toHaveTextContent("No LP pledged")
    expect(screen.queryByText(/Avana fee/)).toBeNull()
  })

  it("states the fee once the amount is quoted", () => {
    stage("100", { ...preview, platformFeeLabel: "$0.10" })
    expect(screen.getByTestId("action-details-line")).toHaveTextContent("Avana fee")
  })
})
