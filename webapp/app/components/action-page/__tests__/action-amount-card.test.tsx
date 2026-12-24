import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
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

  it("renders a non-interactive pill (no dropdown) when not switchable", () => {
    const { container } = render(<ActionAmountCard {...baseProps} />)
    expect(screen.queryByRole("listbox")).toBeNull()
    // No chevron / haspopup affordance when there's nothing to switch to.
    expect(container.querySelector('[aria-haspopup="listbox"]')).toBeNull()
  })

  it("keeps the asset chip labeled when switching is disabled in embedded layouts", () => {
    const { container } = render(
      <ActionAmountCard {...baseProps} assetLabel="AAVE" assetSymbol="AAVE" borrowSymbol="GHO" variant="raised" />,
    )

    expect(screen.queryByRole("listbox")).toBeNull()
    expect(screen.getByText("AAVE")).toBeInTheDocument()
    expect(container.querySelector('[aria-haspopup="listbox"]')).toBeNull()
  })

  it("opens the Swap-style token dialog and changes asset when options are provided (#20)", async () => {
    const onAssetSelect = vi.fn()
    render(
      <ActionAmountCard
        {...baseProps}
        selectedAssetId="eth"
        onAssetSelect={onAssetSelect}
        assetOptions={[
          { id: "eth", label: "Ethereum", symbol: "ETH" },
          { id: "usdc", label: "USD Coin", symbol: "USDC" },
          { id: "wbtc", label: "Wrapped BTC", symbol: "WBTC" },
        ]}
      />,
    )

    const trigger = screen.getByRole("button", { name: /change asset/i })
    // A dialog, not an inline dropdown.
    expect(trigger.getAttribute("aria-haspopup")).toBeNull()
    fireEvent.click(trigger)

    const dialog = await screen.findByRole("dialog", { name: "Select a token" })
    expect(screen.queryByRole("listbox")).toBeNull()
    fireEvent.click(within(dialog).getByRole("button", { name: /USD Coin/i }))
    expect(onAssetSelect).toHaveBeenCalledWith("usdc")
  })

  it("renders a fixed unit pill when a unit label is provided", () => {
    render(<ActionAmountCard {...baseProps} unitLabel="%" />)

    expect(screen.getByText("%")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /change asset/i })).toBeNull()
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

  // S7-103: a pledge moves the whole LP, so its amount is not typed; one tap on the balance fills it.
  it("fills a read-only amount from its balance when it can be filled", () => {
    const onMax = vi.fn()
    render(<ActionAmountCard {...baseProps} balanceLabel="Balance" balanceValue="1.28 ETH" onMax={onMax} readOnly />)
    fireEvent.click(screen.getByRole("button", { name: /Balance: 1\.28/ }))
    expect(onMax).toHaveBeenCalledTimes(1)
  })

  it("renders the balance as static text (not clickable) in read-only review mode", () => {
    render(<ActionAmountCard {...baseProps} balanceLabel="Balance" balanceValue="1.28 ETH" readOnly />)

    expect(screen.getByText("1.28")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Balance: 1\.28/ })).toBeNull()
  })

  it("keeps an LP option's pair name on one line with the venue muted underneath", () => {
    render(
      <ActionAmountCard
        {...baseProps}
        assetLabel="USDC / USDT"
        assetSymbol="USDC"
        borrowSymbol="USDT"
        selectedAssetId="v4"
        onAssetSelect={() => {}}
        assetOptions={[
          { id: "v4", label: "USDC / USDT", symbol: "USDC", borrowSymbol: "USDT", sublabel: "Uniswap v4 · 0.01%" },
          {
            id: "aero",
            label: "WETH / USDC",
            symbol: "WETH",
            borrowSymbol: "USDC",
            sublabel: "Aerodrome Slipstream · Full range",
          },
        ]}
      />,
    )
    fireEvent.click(screen.getByRole("button", { name: /change asset/i }))
    const listbox = screen.getByRole("listbox")
    expect(listbox.className).toMatch(/min-w-/)
    const option = within(listbox).getByRole("option", { name: /WETH \/ USDC/ })
    const label = within(option).getByText("WETH / USDC")
    const sublabel = within(option).getByText("Aerodrome Slipstream · Full range")
    expect(label.className).toContain("truncate")
    expect(label.className).toContain("whitespace-nowrap")
    expect(label.className).not.toContain("break-words")
    expect(sublabel.className).toContain("truncate")
    expect(sublabel.className).not.toContain("shrink-0")
  })

  it("offers a lone option that differs from the shown asset", async () => {
    const onAssetSelect = vi.fn()
    render(
      <ActionAmountCard
        {...baseProps}
        selectedAssetId="pinned"
        onAssetSelect={onAssetSelect}
        assetOptions={[{ id: "other", label: "WETH / USDC", symbol: "WETH" }]}
      />,
    )
    fireEvent.click(screen.getByRole("button", { name: /change asset/i }))
    const dialog = await screen.findByRole("dialog", { name: "Select a token" })
    fireEvent.click(within(dialog).getByRole("button", { name: /WETH \/ USDC/ }))
    expect(onAssetSelect).toHaveBeenCalledWith("other")
  })

  // Owner's button design (8 Dec 2026): the card says nothing under the amount; the main button carries the reason.
  it("shows no hint under the amount", () => {
    render(<ActionAmountCard {...baseProps} />)
    expect(screen.queryByRole("status")).toBeNull()
  })

  // Josue, 24 Dec: no letters on a pool's chip, switchable or not.
  it("shows a pool as its two icons only", () => {
    const pool = { ...baseProps, assetLabel: "WETH / USDC", assetSymbol: "WETH", borrowSymbol: "USDC" }
    const { container, rerender } = render(<ActionAmountCard {...pool} />)
    expect(screen.getByText("WETH / USDC")).toHaveClass("sr-only")
    expect(container.querySelectorAll("img")).toHaveLength(2)
    rerender(<ActionAmountCard {...pool} borrowSymbol={undefined} assetSymbol={undefined} />)
    expect(screen.getByText("WETH / USDC")).toHaveClass("sr-only")
    expect(container.querySelectorAll("img")).toHaveLength(2)
    rerender(<ActionAmountCard {...pool} selectedAssetId="a" onAssetSelect={() => {}} assetOptions={[{ id: "b", label: "WBTC / USDC", symbol: "WBTC", borrowSymbol: "USDC" }]} />)
    expect(screen.getByRole("button", { name: /change asset, current WETH \/ USDC/i })).toHaveTextContent(/^$/)
  })
})
