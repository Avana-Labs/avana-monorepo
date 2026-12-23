import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ActionConfigureStage } from "@/app/components/action-page/action-configure-stage"
import { LoopDebtCard } from "@/app/components/action-page/loop-debt-card"
import { loopBlockedCta } from "@/app/lib/loop-system/messages"

const identity = (key: string) => key

describe("LoopDebtCard", () => {
  afterEach(() => cleanup())

  it("shows the debt in the market's debt token with its USD value, and no leverage line (the slider has it)", () => {
    render(<LoopDebtCard debtSymbol="ETH" debtUsd={8_000} debtPriceUsd={2_000} leverage={5} />)
    const card = screen.getByTestId("loop-debt-card")
    expect(within(card).getByText("Debt")).toBeInTheDocument()
    expect(within(card).getByTitle("4")).toBeInTheDocument()
    expect(within(card).queryByText(/5\.00×/)).toBeNull()
    // The secondary (gray) surface, under the white collateral card.
    expect(within(card).getByTestId("action-amount-card")).toHaveAttribute("data-tone", "inset")
    // Locked to the market's debt: a fixed pill, no picker.
    expect(within(card).queryByRole("button", { name: /Change asset/ })).not.toBeInTheDocument()
  })

  it("reads zero without a position", () => {
    render(<LoopDebtCard debtSymbol="GHO" debtUsd={0} debtPriceUsd={1} />)
    expect(within(screen.getByTestId("loop-debt-card")).getByTitle("0")).toBeInTheDocument()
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

  // SQ25: the Max line read "Current debt: 59747.93", without the thousands separator every amount has.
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

  // M17 (3 Dec 2026): the field read "99.989495 USDT". It takes the amount fields' precision: two decimals for a
  // stablecoin, off its peg too, and about a cent's worth for any other token (six for ETH at $2,000).
  it("shows the debt at the amount fields' precision", () => {
    const shown = (debtSymbol: string, tokens: number, priceUsd: number) => {
      cleanup()
      render(<LoopDebtCard debtSymbol={debtSymbol} debtUsd={tokens * priceUsd} debtPriceUsd={priceUsd} />)
      return within(screen.getByTestId("loop-debt-card")).getByTestId("action-amount-card")
    }
    expect(within(shown("USDT", 99.989495, 1)).getByTitle("99.99")).toBeInTheDocument()
    expect(within(shown("USDT", 99.989495, 1.0003)).getByTitle("99.99")).toBeInTheDocument()
    expect(within(shown("ETH", 0.12345678, 2_000)).getByTitle("0.123457")).toBeInTheDocument()
    expect(within(shown("USDC", 1234.5678, 1)).getByTitle("1,234.57")).toBeInTheDocument()
  })

  it("sits between the collateral card and the leverage ruler, as on the Borrow asset sidebar", () => {
    render(
      <ActionConfigureStage
        stage="configure"
        verb="Deleverage"
        amount=""
        displayAmount="10000"
        onAmountChange={() => undefined}
        preview={null}
        inputLabel="Collateral"
        assetSymbol="cbETH"
        borrowSymbol="ETH"
        assetLabel="cbETH / ETH"
        amountReadOnly
        multiplier="3"
        onMultiplierChange={() => undefined}
        multiplierLabel="Target leverage"
        belowAmountSlot={<LoopDebtCard debtSymbol="ETH" debtUsd={8_000} debtPriceUsd={2_000} leverage={5} />}
        singlePrimaryCta
      />,
    )
    const [collateralCard, debtField] = screen.getAllByTestId("action-amount-card")
    expect(collateralCard).toHaveAttribute("data-tone", "raised")
    expect(within(collateralCard!).getByText("Collateral")).toBeInTheDocument()
    expect(within(collateralCard!).getByText("LP")).toBeInTheDocument()
    expect(debtField).toHaveAttribute("data-tone", "inset")
    const ruler = screen.getByText("Target leverage")
    expect(debtField!.compareDocumentPosition(ruler) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe("loopBlockedCta", () => {
  it("names a position already at the market's maximum leverage", () => {
    expect(loopBlockedCta(identity, "This position is already at the market's maximum leverage.")).toBe(
      "At max leverage",
    )
  })
})
