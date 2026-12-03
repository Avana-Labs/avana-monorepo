import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import {
  ActionSessionLoading,
  ActionSessionUnavailable,
  shouldShowActionSessionLoading,
} from "@/app/components/action-page/action-session-loading"
import { DetailSidebarActionCard } from "@/app/components/action-page/detail-sidebar-action-card"

describe("ActionSessionLoading", () => {
  afterEach(cleanup)

  it("announces wallet hydration without rendering seeded position values", () => {
    render(<ActionSessionLoading />)
    expect(screen.getByRole("status")).toHaveTextContent("Loading wallet position")
  })

  // Empty-states spec, state 4 (Josue, 2 Dec 2026): loading never looks like a loaded empty form.
  it("draws grey bars for the values and a disabled Loading button, never 0, $0.00 or Enter an amount", () => {
    render(<ActionSessionLoading />)
    expect(screen.getByTestId("action-amount-skeleton")).toBeInTheDocument()
    expect(screen.getByTestId("action-usd-skeleton")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Loading…" })).toBeDisabled()
    expect(screen.queryByText("$0.00")).not.toBeInTheDocument()
    expect(screen.queryByText("Enter an amount")).not.toBeInTheDocument()
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument()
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
    expect(panel.querySelector(".h-11.rounded-full")).not.toBeNull()
    expect(screen.queryByRole("button", { name: /Change asset/ })).not.toBeInTheDocument()
  })

  it("leaves the pill out elsewhere, with the card still first", () => {
    render(<ActionSessionLoading />)
    const panel = screen.getByTestId("action-session-loading")
    expect(panel.firstElementChild).toBe(screen.getByTestId("action-amount-card"))
    expect(panel.querySelector(".h-11.rounded-full")).toBeNull()
  })

  // State 5: a failed read is the card's own state, with one status line and Try again.
  it("shows a read that failed inside the card, with Try again", () => {
    render(<ActionSessionUnavailable />)
    expect(screen.getByTestId("action-status-line")).toHaveTextContent(/^Can't load$/)
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled()
    expect(screen.queryByText("$0.00")).not.toBeInTheDocument()
  })

  it("never bypasses authoritative hydration for an open-gate action", () => {
    expect(shouldShowActionSessionLoading(false)).toBe(true)
    expect(shouldShowActionSessionLoading(true)).toBe(false)
    expect(shouldShowActionSessionLoading(undefined)).toBe(false)
  })
})
