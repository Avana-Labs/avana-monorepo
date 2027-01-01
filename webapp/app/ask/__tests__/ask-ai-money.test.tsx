import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { currencyContext, formatCompactCurrency, formatExactCurrency, formatPriceCurrency } from "@/app/lib/currency/format"

const picked = vi.hoisted(() => ({ currency: "USD" as "USD" | "EUR" }))

vi.mock("@/app/lib/currency/use-currency", () => ({
  useCurrency: () => {
    const ctx = { ...currencyContext(picked.currency), compactNumbers: true }
    return {
      ctx,
      compact: (usd: number) => formatCompactCurrency(usd, ctx),
      exact: (usd: number) => formatExactCurrency(usd, ctx),
      price: (usd: number) => formatPriceCurrency(usd, ctx),
      isUsd: picked.currency === "USD",
    }
  },
}))

import { AskAIMarkdown } from "../components/ask-ai-markdown"
import { moneyValue, withPickedCurrency } from "../components/ask-ai-money"

afterEach(() => {
  cleanup()
  picked.currency = "USD"
})

describe("dollar amounts in an answer", () => {
  it("copy as the screen shows them, in the picked currency, never inside code", () => {
    const eur = currencyContext("EUR")
    const currency = {
      ctx: eur,
      compact: (usd: number) => formatCompactCurrency(usd, eur),
      exact: (usd: number) => formatExactCurrency(usd, eur),
      summary: (usd: number) => formatExactCurrency(usd, eur),
      price: (usd: number) => formatPriceCurrency(usd, eur),
      convert: (usd: number) => usd * eur.rate,
      isUsd: false,
    }
    expect(withPickedCurrency("Borrow $1,000.50 more, about $2.5M.\n100 EUR is $108.\n`pay $5`", currency)).toBe(
      `Borrow ${formatExactCurrency(1000.5, eur)} more, about ${formatCompactCurrency(2_500_000, eur)}.\n100 EUR is $108.\n\`pay $5\``,
    )
    expect(withPickedCurrency("Borrow $5.", { ...currency, isUsd: true })).toBe("Borrow $5.")
  })

  it("show in the picked currency inside an option, whose icons sit in front of it already", () => {
    picked.currency = "EUR"
    render(<AskAIMarkdown text={"```options\nBorrow $500 of USDC\nKeep it\n```"} />)
    expect(screen.getByTestId("ask-ai-options").textContent).toContain(formatExactCurrency(500, currencyContext("EUR")))
    expect(screen.queryAllByTestId("ask-ai-token")).toHaveLength(0)
  })

  it("read a written amount, short or exact", () => {
    expect(moneyValue("$1,234.56")).toEqual({ usd: 1234.56, compact: false })
    expect(moneyValue("$40.6K")).toEqual({ usd: 40_600, compact: true })
    expect(moneyValue("$1.2 M")).toEqual({ usd: 1_200_000, compact: true })
    expect(moneyValue("US$5")).toBeNull()
  })

  it("leave amounts grouped another way, ranges and three-decimal whole amounts as written", () => {
    picked.currency = "EUR"
    render(
      <AskAIMarkdown
        text={"Il vaut $1.234,56, soit $2,5 Mio. Range $1–2M, or $1M–$2M. Lakh $1,23,456. Odd $12.500. Down -$5 today."}
      />,
    )
    const amounts = screen.getAllByTestId("ask-ai-money").map((node) => node.textContent)
    expect(amounts).toEqual([formatExactCurrency(5, currencyContext("EUR"))])
    expect(document.body.textContent).toContain("$1.234,56")
    expect(document.body.textContent).toContain("$1–2M")
    expect(document.body.textContent).toContain("$1M–$2M")
    expect(document.body.textContent).toContain("$1,23,456")
    expect(document.body.textContent).toContain("$12.500")
  })

  it("keep a price's digits, and leave a sentence about dollars or another currency alone", () => {
    picked.currency = "EUR"
    render(<AskAIMarkdown text={"USDC trades at $0.9998.\n\n100 EUR is about $108 in USD."} />)
    expect(screen.getAllByTestId("ask-ai-money").map((node) => node.textContent)).toEqual([formatPriceCurrency(0.9998, currencyContext("EUR"))])
    expect(document.body.textContent).toContain("100 EUR is about $108 in USD.")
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
