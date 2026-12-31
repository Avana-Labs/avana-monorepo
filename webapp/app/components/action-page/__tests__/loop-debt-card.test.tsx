import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { LoopDebtCard } from "@/app/components/action-page/loop-debt-card"
import { loopBlockedCta } from "@/app/lib/loop-system/messages"

const identity = (key: string) => key

describe("LoopDebtCard", () => {
  afterEach(() => cleanup())

  it("shows the debt in the market's debt token with its USD value, and no leverage line (the slider has it)", () => {
    render(<LoopDebtCard debtSymbol="ETH" debtUsd={8_000} debtPriceUsd={2_000} leverage={5} />)
    const card = screen.getByTestId("loop-debt-card")
    expect(within(card).getByText("Debt")).toBeInTheDocument()
    expect(within(card).getByTitle("4.00")).toBeInTheDocument()
    expect(within(card).queryByText(/5\.00×/)).toBeNull()
    // The secondary (gray) surface, under the white collateral card.
    expect(within(card).getByTestId("action-amount-card")).toHaveAttribute("data-tone", "inset")
    // Locked to the market's debt: a fixed pill, no picker.
    expect(within(card).queryByRole("button", { name: /Change asset/ })).not.toBeInTheDocument()
  })

  // The debt read "9.65536 ETH" on one loop and "10,025.8 GHO" on another: one token format for all.
  it("shows the debt in the app's token format", () => {
    render(<LoopDebtCard debtSymbol="GHO" debtUsd={10_025.8} debtPriceUsd={1} />)
    expect(within(screen.getByTestId("loop-debt-card")).getByTitle("10,025.80")).toBeInTheDocument()
    cleanup()
    render(<LoopDebtCard debtSymbol="ETH" debtUsd={9.65536 * 2_000} debtPriceUsd={2_000} />)
    expect(within(screen.getByTestId("loop-debt-card")).getByTitle("9.66")).toBeInTheDocument()
  })

  // The empty form: the same "0" as the Collateral field beside it, never "0.00".
  it("reads zero without a position", () => {
    render(<LoopDebtCard debtSymbol="GHO" debtUsd={0} debtPriceUsd={1} />)
    const card = screen.getByTestId("loop-debt-card")
    expect(within(card).getByTitle("0")).toBeInTheDocument()
    expect(within(card).queryByTitle("0.00")).not.toBeInTheDocument()
  })

  it("names the USD figure instead of a token quantity of 0 when the debt token has no price", () => {
    render(<LoopDebtCard debtSymbol="GHO" debtUsd={570.67} debtPriceUsd={null} leverage={1.06} currentDebt />)
    const card = screen.getByTestId("loop-debt-card")
    expect(within(card).queryByTitle("0")).not.toBeInTheDocument()
    expect(within(card).getByTitle("—")).toBeInTheDocument()
    expect(within(card).getByText("Current debt: $570.67")).toBeInTheDocument()
  })

  it("takes the debt to repay on Deleverage, with the current debt as its Max", () => {
    const onAmountChange = vi.fn()
    const onMax = vi.fn()
    render(
      <LoopDebtCard
        debtSymbol="ETH"
        debtUsd={8_000}
        debtPriceUsd={2_000}
        leverage={5}
        repay={{ amount: "", amountUsd: 0, onAmountChange, onMax }}
      />,
    )
    const card = screen.getByTestId("loop-debt-card")
    const input = within(card).getByRole("textbox", { name: "Debt to repay amount" })
    fireEvent.change(input, { target: { value: "1.5" } })
    expect(onAmountChange).toHaveBeenCalledWith("1.5")
    fireEvent.click(within(card).getByRole("button", { name: /Current debt: 4/ }))
    expect(onMax).toHaveBeenCalledTimes(1)
  })

  // The Max line read "Current debt: 59747.93", without the thousands separator every amount has.
  it("groups the current debt on Deleverage's Max line", () => {
    render(
      <LoopDebtCard
        debtSymbol="GHO"
        debtUsd={59_747.93}
        debtPriceUsd={1}
        repay={{ amount: "", amountUsd: 0, onAmountChange: () => undefined, onMax: () => undefined }}
      />,
    )
    const card = screen.getByTestId("loop-debt-card")
    expect(within(card).getByRole("button", { name: /Current debt: 59,747\.93/ })).toBeInTheDocument()
  })

  it("takes USD on Deleverage when the debt token has no price", () => {
    render(
      <LoopDebtCard
        debtSymbol="GHO"
        debtUsd={570.67}
        debtPriceUsd={null}
        repay={{ amount: "", amountUsd: 0, onAmountChange: () => undefined, onMax: () => undefined }}
      />,
    )
    const card = screen.getByTestId("loop-debt-card")
    expect(within(card).getByText("USD")).toBeInTheDocument()
    expect(within(card).getByRole("button", { name: /Current debt: 570\.67/ })).toBeInTheDocument()
  })

  // The field read "99.989495 USDT". It takes the app's token format: two decimals, off its peg too.
  it("shows the debt at the app's token precision", () => {
    const shown = (debtSymbol: string, tokens: number, priceUsd: number) => {
      cleanup()
      render(<LoopDebtCard debtSymbol={debtSymbol} debtUsd={tokens * priceUsd} debtPriceUsd={priceUsd} />)
      return within(screen.getByTestId("loop-debt-card")).getByTestId("action-amount-card")
    }
    expect(within(shown("USDT", 99.989495, 1)).getByTitle("99.99")).toBeInTheDocument()
    expect(within(shown("USDT", 99.989495, 1.0003)).getByTitle("99.99")).toBeInTheDocument()
    expect(within(shown("ETH", 0.12345678, 2_000)).getByTitle("0.12")).toBeInTheDocument()
    expect(within(shown("USDC", 1234.5678, 1)).getByTitle("1,234.57")).toBeInTheDocument()
  })
})

describe("loopBlockedCta", () => {
  it("names a position already at the market's maximum leverage", () => {
    expect(loopBlockedCta(identity, "This position is already at the market's maximum leverage.")).toBe(
      "At max leverage",
    )
  })
})
