import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { currencyContext, formatCompactCurrency, formatExactCurrency } from "@/app/lib/currency/format"

const picked = vi.hoisted(() => ({ currency: "USD" as "USD" | "EUR" }))

vi.mock("@/app/lib/currency/use-currency", () => ({
  useCurrency: () => {
    const ctx = { ...currencyContext(picked.currency), compactNumbers: true }
    return {
      ctx,
      compact: (usd: number) => formatCompactCurrency(usd, ctx),
      exact: (usd: number) => formatExactCurrency(usd, ctx),
      isUsd: picked.currency === "USD",
    }
  },
}))

import { AskAIMarkdown } from "../components/ask-ai-markdown"
import { moneyValue } from "../components/ask-ai-money"

afterEach(() => {
  cleanup()
  picked.currency = "USD"
})

describe("dollar amounts in an answer", () => {
  it("read a written amount, short or exact", () => {
    expect(moneyValue("$1,234.56")).toEqual({ usd: 1234.56, compact: false })
    expect(moneyValue("$40.6K")).toEqual({ usd: 40_600, compact: true })
    expect(moneyValue("$1.2 M")).toEqual({ usd: 1_200_000, compact: true })
    expect(moneyValue("US$5")).toBeNull()
  })

  it("stay as written in dollars", () => {
    render(<AskAIMarkdown text="You can borrow $40,638.26 more." />)
    expect(screen.getByText(/You can borrow/).textContent).toBe("You can borrow $40,638.26 more.")
  })

  it("follow the picked currency, in sentences and tables, never in code", () => {
    picked.currency = "EUR"
    const eur = currencyContext("EUR")
    render(
      <AskAIMarkdown
        text={"You can borrow $1,000.00 more, about $2.5M in all.\n\n| Venue | Available |\n|---|---|\n| Curve | $344.14K |\n\nRun `pay $5`."}
      />,
    )
    const amounts = screen.getAllByTestId("ask-ai-money").map((node) => node.textContent)
    expect(amounts).toContain(formatExactCurrency(1000, eur))
    expect(amounts).toContain(formatCompactCurrency(2_500_000, eur))
    expect(amounts.some((text) => text === formatCompactCurrency(344_140, eur))).toBe(true)
    expect(amounts.every((text) => !text?.includes("$"))).toBe(true)
    expect(screen.getByText("pay $5")).toBeTruthy()
  })
})
