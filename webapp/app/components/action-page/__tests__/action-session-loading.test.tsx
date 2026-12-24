import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import {
  ActionLoadingLabelContext,
  ActionLoadingPanel,
  ActionSessionLoading,
  ActionSessionUnavailable,
  shouldShowActionSessionLoading,
} from "@/app/components/action-page/action-session-loading"
import { loopTokensOfId } from "@/app/components/action-page/link-tokens"
import { DetailSidebarActionCard } from "@/app/components/action-page/detail-sidebar-action-card"
import { TransactAccessContext } from "@/app/lib/transact-access"

describe("ActionSessionLoading", () => {
  afterEach(cleanup)

  it("announces wallet hydration without rendering seeded position values", () => {
    render(<ActionSessionLoading />)
    expect(screen.getByRole("status")).toHaveTextContent("Loading wallet position")
  })

  // QA, 22 Dec: on Sepolia with no wallet the sidebar still said "Loading wallet position". A guest has none to wait
  // for: the form at rest with its connect button.
  it("waits on no wallet position for a guest", () => {
    render(
      <TransactAccessContext.Provider value="guest">
        <ActionSessionLoading />
      </TransactAccessContext.Provider>,
    )
    expect(screen.queryByText("Loading wallet position")).not.toBeInTheDocument()
    expect(screen.queryByRole("status")).not.toBeInTheDocument()
    expect(screen.getByTestId("action-footer-primary")).toHaveTextContent("Get Started")
  })

  // A13 (3 Dec 2026): the form waiting on its data is the form itself: its label, the amount at "0", "$0.00" and the
  // action's own button, disabled. No grey bars and no "Loading…" button.
  it("draws the form with 0, $0.00 and its own disabled button, never bars or Loading…", () => {
    render(
      <ActionLoadingLabelContext.Provider value="Deposit">
        <ActionSessionLoading />
      </ActionLoadingLabelContext.Provider>,
    )
    expect(screen.queryByTestId("action-amount-skeleton")).not.toBeInTheDocument()
    expect(screen.queryByTestId("action-usd-skeleton")).not.toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Deposit amount" })).toHaveAttribute("placeholder", "0")
    expect(screen.getByText("$0.00")).toBeInTheDocument()
    expect(screen.getByText("Deposit", { selector: "[data-testid='action-amount-card'] *" })).toBeInTheDocument()
    // The label the form reads at 0, so it never reads one word and then another (S7-103).
    expect(screen.getByTestId("action-footer-primary")).toHaveTextContent("Enter amount")
    expect(screen.getByTestId("action-footer-primary")).toBeDisabled()
    expect(screen.queryByRole("button", { name: "Loading…" })).not.toBeInTheDocument()
    // A13 part 2: the amount takes typing from the first paint.
    expect(screen.getByRole("textbox", { name: "Deposit amount" })).toBeEnabled()
    expect(document.querySelector(".animate-pulse")).toBeNull()
  })

  it("never offers the action's verb before there is an amount", () => {
    render(<ActionLoadingPanel label="Collateral" actionLabel="Loop" />)
    expect(screen.getByTestId("action-footer-primary")).toHaveTextContent("Enter amount")
    expect(screen.getByTestId("action-footer-primary")).toBeDisabled()
  })

  // T3 (3 Dec 2026): in a detail sidebar the loading card holds the loaded card's boxes, so nothing there moves when
  // the panel loads (the card dropped 12px under the spoken line and was 16px shorter without the token pill).
  it("keeps the loaded card's boxes in a detail sidebar: the card first, with the token pill's box", () => {
    render(
      <DetailSidebarActionCard>
        <ActionSessionLoading />
      </DetailSidebarActionCard>,
    )
    const panel = screen.getByTestId("action-session-loading")
    expect(panel.firstElementChild).toBe(screen.getByTestId("action-amount-card"))
    expect(panel.querySelector(".h-9.rounded-full")).not.toBeNull()
    expect(screen.queryByRole("button", { name: /Change asset/ })).not.toBeInTheDocument()
  })

  // B1t: every loaded card shows a pill, so the loading card keeps its box on full pages too.
  it("keeps the pill's place on a full page too, drawing no empty chip", () => {
    render(<ActionSessionLoading />)
    const panel = screen.getByTestId("action-session-loading")
    expect(panel.firstElementChild).toBe(screen.getByTestId("action-amount-card"))
    expect(panel.querySelector(".h-9.rounded-full")).toHaveClass("invisible")
  })

  it("names a loop's pool and debt from its link before the markets are read", () => {
    expect(loopTokensOfId("eth-gho--gho")).toEqual({ pair: ["ETH", "GHO"], debt: "GHO" })
    expect(loopTokensOfId("sepolia-market-3-105--usdc")).toEqual({ pair: null, debt: "USDC" })
    expect(loopTokensOfId("")).toEqual({ pair: null, debt: undefined })
  })

  // State 5: a failed read is the card's own state: no status line, the button says Try again.
  it("shows a read that failed inside the card, with Try again", () => {
    render(<ActionSessionUnavailable />)
    expect(screen.queryByTestId("action-status-line")).toBeNull()
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled()
  })

  it("never bypasses authoritative hydration for an open-gate action", () => {
    expect(shouldShowActionSessionLoading(false)).toBe(true)
    expect(shouldShowActionSessionLoading(true)).toBe(false)
    expect(shouldShowActionSessionLoading(undefined)).toBe(false)
  })
})
