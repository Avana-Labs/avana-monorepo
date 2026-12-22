import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

const navigation = vi.hoisted(() => ({ pathname: "/lend/markets/gho" }))
vi.mock("next/navigation", () => ({ usePathname: () => navigation.pathname }))

import { ActionAmountCard } from "@/app/components/action-page/action-amount-card"
import { ActionLoadingPanel } from "@/app/components/action-page/action-session-loading"
import { clearPendingAmounts, PendingAmountScopeContext } from "@/app/components/action-page/pending-amount"
import { useDetailRailTab } from "@/app/borrow/_detail/sidebars/SidebarShell"

afterEach(() => {
  cleanup()
  clearPendingAmounts()
})

/** The real form's card: its own amount state, as the action clients keep it. */
function RealForm({ onAmount }: { onAmount?: (value: string) => void }) {
  const [amount, setAmount] = useState("")
  onAmount?.(amount)
  return (
    <ActionAmountCard
      label="Deposit"
      amount={amount}
      onAmountChange={setAmount}
      approxUsdLabel="$0.00"
      assetLabel="GHO"
      variant="raised"
    />
  )
}

function Action({ ready }: { ready: boolean }) {
  return (
    <PendingAmountScopeContext.Provider value="lend:deposit:gho">
      {ready ? <RealForm /> : <ActionLoadingPanel label="Deposit" actionLabel="Deposit" />}
    </PendingAmountScopeContext.Provider>
  )
}

const amountInput = () => screen.getByRole("textbox", { name: "Deposit amount" }) as HTMLInputElement

// A13 (3 Dec 2026): the waiting form takes typing from the first paint, and the real form keeps what was typed.
describe("the waiting form's amount", () => {
  it("is a real input with its button disabled under its own label", () => {
    render(<Action ready={false} />)
    fireEvent.change(amountInput(), { target: { value: "1234.5" } })
    expect(amountInput().value).toBe("1,234.5")
    // Grey under the label the real form opens with.
    expect(screen.getByTestId("action-footer-primary").textContent?.trim()).toBe("Enter amount")
    expect(screen.getByTestId("action-footer-primary")).toBeDisabled()
  })

  it("carries over to the real form with the focus and caret where they were", () => {
    const view = render(<Action ready={false} />)
    const waiting = amountInput()
    waiting.focus()
    fireEvent.change(waiting, { target: { value: "250" } })
    waiting.setSelectionRange(1, 1)

    view.rerender(<Action ready />)
    const real = amountInput()
    expect(real).not.toBe(waiting)
    expect(real.value).toBe("250")
    expect(document.activeElement).toBe(real)
    expect(real.selectionStart).toBe(1)
    expect(real.selectionEnd).toBe(1)
  })

  it("follows the waiting form while both are there, then keeps the value once it leaves", () => {
    const seen: string[] = []
    const view = render(
      <PendingAmountScopeContext.Provider value="lend:deposit:gho">
        <ActionLoadingPanel label="Deposit" />
        <div hidden>
          <RealForm onAmount={(value) => seen.push(value)} />
        </div>
      </PendingAmountScopeContext.Provider>,
    )
    const [waiting] = screen.getAllByRole("textbox", { name: "Deposit amount", hidden: true })
    if (!waiting) throw new Error("no waiting input")
    fireEvent.change(waiting, { target: { value: "7" } })
    expect(seen.at(-1)).toBe("7")

    view.rerender(
      <PendingAmountScopeContext.Provider value="lend:deposit:gho">
        <div>
          <RealForm onAmount={(value) => seen.push(value)} />
        </div>
      </PendingAmountScopeContext.Provider>,
    )
    expect(amountInput().value).toBe("7")
  })

  it("keeps each action's typed value apart", () => {
    const view = render(<Action ready={false} />)
    fireEvent.change(amountInput(), { target: { value: "5" } })
    view.rerender(
      <PendingAmountScopeContext.Provider value="lend:withdraw:gho">
        <ActionLoadingPanel label="Withdraw" />
      </PendingAmountScopeContext.Provider>,
    )
    expect((screen.getByRole("textbox", { name: "Withdraw amount" }) as HTMLInputElement).value).toBe("")
    view.rerender(<Action ready={false} />)
    expect(amountInput().value).toBe("5")
  })
})

const TABS = ["deposit", "withdraw", "swap"] as const

function Rail({ testId }: { testId: string }) {
  const [tab, setTab] = useDetailRailTab<(typeof TABS)[number]>("deposit", TABS)
  return (
    <button type="button" data-testid={testId} data-tab={tab} onClick={() => setTab("withdraw")}>
      {tab}
    </button>
  )
}

// A13: a tab picked on the sidebar drawn before the session stays picked on the session's copy that replaces it.
describe("the detail sidebar's tab", () => {
  it("switches at once and is shared by every copy of the sidebar on the page", () => {
    navigation.pathname = "/lend/markets/rail-tab"
    const view = render(<Rail testId="first" />)
    fireEvent.click(screen.getByTestId("first"))
    expect(screen.getByTestId("first").dataset.tab).toBe("withdraw")

    view.rerender(
      <>
        <Rail testId="first" />
        <Rail testId="second" />
      </>,
    )
    expect(screen.getByTestId("second").dataset.tab).toBe("withdraw")
    view.rerender(<Rail testId="second" />)
    expect(screen.getByTestId("second").dataset.tab).toBe("withdraw")
  })

  it("opens on the default tab on a new visit", () => {
    navigation.pathname = "/lend/markets/rail-visit"
    const first = render(<Rail testId="rail" />)
    fireEvent.click(screen.getByTestId("rail"))
    first.unmount()
    act(() => undefined)
    render(<Rail testId="rail" />)
    expect(screen.getByTestId("rail").dataset.tab).toBe("deposit")
  })
})
