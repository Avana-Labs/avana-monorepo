import { render, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { TableWalletBalanceCell, type DetailWalletBalances } from "../detail-wallet-balances"

const wallet = (amount: number, usd?: number) =>
  ({
    connected: true,
    loading: false,
    lpLoading: false,
    token: () => ({ amount, usd }),
    lpUsd: () => 0,
    lpMarketIn: () => null,
    hasDeposit: () => false,
    pledgedIn: () => null,
    debtIn: () => null,
  }) as unknown as DetailWalletBalances

// A list table's wallet column reads none held as "—", never "0.00 DAI $0.00".
describe("a list table's wallet balance cell", () => {
  it("shows a dash for a token the wallet holds none of", () => {
    render(<TableWalletBalanceCell wallet={wallet(0, 0)} symbol="DAI" />)
    expect(screen.getByText("—")).toBeInTheDocument()
    expect(screen.queryByText("0.00 DAI")).not.toBeInTheDocument()
    expect(screen.queryByText("$0.00")).not.toBeInTheDocument()
  })

  it("still shows the amount held", () => {
    render(<TableWalletBalanceCell wallet={wallet(12.5, 12.5)} symbol="USDC" />)
    expect(screen.getByText("12.50 USDC")).toBeInTheDocument()
  })

  // An 8-figure balance fits itself to the column (FitFigure): drawn smaller or compact, never over the next column.
  it("fits an 8-figure balance and its value to the column", () => {
    const { container } = render(<TableWalletBalanceCell wallet={wallet(12_345_678.9, 12_345_678.9)} symbol="USDC" />)
    const amount = within(container).getByText(/USDC$/)
    expect(amount.getAttribute("data-full")).toBe(amount.textContent)
    const usd = within(container).getByText(/^\$/)
    expect(usd.getAttribute("data-full")).toBe(usd.textContent)
  })
})
