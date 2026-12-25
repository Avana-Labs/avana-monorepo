import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

const navigation = vi.hoisted(() => ({ pathname: "/earn/assets/gho" }))
vi.mock("next/navigation", () => ({ usePathname: () => navigation.pathname }))

import { ActionAmountCard } from "@/app/components/action-page/action-amount-card"
import { ActionLoadingPanel } from "@/app/components/action-page/action-session-loading"
import { clearPendingAmounts, PendingAmountScopeContext } from "@/app/components/action-page/pending-amount"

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

// The waiting form takes typing from the first paint, and the real form keeps what was typed.
describe("the waiting form's amount", () => {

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
