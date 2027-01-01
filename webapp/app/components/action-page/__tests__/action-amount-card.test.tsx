import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ActionAmountCard } from "@/app/components/action-page/action-amount-card"

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const baseProps = {
  label: "Deposit",
  amount: "",
  onAmountChange: () => {},
  approxUsdLabel: "≈ $0.00",
  assetLabel: "ETH",
  assetSymbol: "ETH",
  balanceLabel: "Balance",
  balanceValue: "1.28",
}

describe("ActionAmountCard", () => {
  it("does not prefill the amount input", () => {
    render(<ActionAmountCard {...baseProps} />)
    const input = screen.getByLabelText("Deposit amount") as HTMLInputElement
    expect(input.value).toBe("")
  })

  it("keeps the last amount when one more digit passes what a form can price, never a huge amount under $0.00", () => {
    const onAmountChange = vi.fn()
    render(<ActionAmountCard {...baseProps} amount="999999999999999" onAmountChange={onAmountChange} />)
    fireEvent.change(screen.getByLabelText("Deposit amount"), { target: { value: "9999999999999999" } })
    expect(onAmountChange).toHaveBeenLastCalledWith("999999999999999")
  })

  it("cuts the decimals a token has not got: 18, or the token's own", () => {
    const onAmountChange = vi.fn()
    const { rerender } = render(<ActionAmountCard {...baseProps} onAmountChange={onAmountChange} />)
    const typed = `0.${"1".repeat(19)}`
    fireEvent.change(screen.getByLabelText("Deposit amount"), { target: { value: typed } })
    expect(onAmountChange).toHaveBeenLastCalledWith(`0.${"1".repeat(18)}`)
    rerender(<ActionAmountCard {...baseProps} onAmountChange={onAmountChange} amountDecimals={6} />)
    fireEvent.change(screen.getByLabelText("Deposit amount"), { target: { value: typed } })
    expect(onAmountChange).toHaveBeenLastCalledWith("0.111111")
  })

  it("names the picked token to a screen reader, and the pill's own words before one is picked", () => {
    const options = [
      { id: "usdc", label: "USD Coin", symbol: "USDC" },
      { id: "gho", label: "GHO", symbol: "GHO" },
    ]
    const { rerender } = render(
      <ActionAmountCard {...baseProps} assetLabel="Asset" assetSymbol="Asset" assetOptions={options} onAssetSelect={() => {}} />,
    )
    expect(screen.getByRole("button", { name: "Select token" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /current Asset/ })).toBeNull()
    rerender(
      <ActionAmountCard {...baseProps} assetLabel="USDC" assetSymbol="USDC" assetOptions={options} selectedAssetId="usdc" onAssetSelect={() => {}} />,
    )
    expect(screen.getByRole("button", { name: "Change asset, current USDC" })).toBeInTheDocument()
  })

  it("shows the balance as a clickable shortcut that fills the balance", () => {
    const onMax = vi.fn()
    render(<ActionAmountCard {...baseProps} balanceLabel="Balance" balanceValue="1.28 ETH" onMax={onMax} />)

    // The ticker is dropped from the displayed value (shown in the picker instead).
    expect(screen.getByText("1.28")).toBeInTheDocument()
    const balanceButton = screen.getByRole("button", { name: /Balance: 1\.28/ })
    fireEvent.click(balanceButton)
    expect(onMax).toHaveBeenCalledTimes(1)
  })

  // A pledge moves the whole LP, so its amount is not typed; one tap on the balance fills it.
  it("fills a read-only amount from its balance when it can be filled", () => {
    const onMax = vi.fn()
    render(<ActionAmountCard {...baseProps} balanceLabel="Balance" balanceValue="1.28 ETH" onMax={onMax} readOnly />)
    fireEvent.click(screen.getByRole("button", { name: /Balance: 1\.28/ }))
    expect(onMax).toHaveBeenCalledTimes(1)
  })
})
