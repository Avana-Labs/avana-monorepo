import { render } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { withFigureCents } from "../tabs/figure-cents"
import { holdingAmount, holdingPrice, withMutedDecimals } from "../tabs/holdings-table"
import { currencyContext, formatPriceCurrency } from "@/app/lib/currency/format"

describe("holdings figures", () => {
  it("reads a balance with its symbol: two decimals from 1, three significant digits under it", () => {
    expect(holdingAmount(25_000, "USDC")).toBe("25,000.00 USDC")
    expect(holdingAmount(5, "WETH")).toBe("5.00 WETH")
    expect(holdingAmount(0.11, "WBTC")).toBe("0.110 WBTC")
    // Cut, never rounded up past what is held.
    expect(holdingAmount(0.0057999, "ETH")).toBe("0.00579 ETH")
    expect(holdingAmount(0, "GHO")).toBe("0.00 GHO")
  })

  // Portfolio read UNI at "$4.64" while Earn's tables read "$4.6395": a unit price reads as every price does.
  it("reads a price as Earn's tables do", () => {
    const ctx = currencyContext("USD")
    expect(holdingPrice(1_647.034, ctx)).toBe("$1,647.03")
    expect(holdingPrice(4.6395, ctx)).toBe("$4.6395")
    expect(holdingPrice(4.6395, ctx)).toBe(formatPriceCurrency(4.6395, ctx))
    expect(holdingPrice(0.99912, ctx)).toBe("$0.9991")
    expect(holdingPrice(0, ctx)).toBe("—")
  })

  it("greys a price's cents, and every decimal of one under 1", () => {
    const muted = (text: string) =>
      [...render(<span>{withMutedDecimals(text)}</span>).container.querySelectorAll(".text-muted-foreground")].map(
        (node) => node.textContent,
      )
    expect(muted("$1,647.03")).toEqual([".03"])
    expect(muted("$0.999")).toEqual([".999"])
  })

  it("greys a figure's cents, never a compact figure's decimals", () => {
    const muted = (text: string) =>
      [...render(<span>{withFigureCents(text)}</span>).container.querySelectorAll(".text-muted-foreground")].map(
        (part) => part.textContent,
      )
    expect(muted("AR$85,627,796.12")).toEqual([".12"])
    expect(muted("AR$85.63M")).toEqual([])
    expect(muted("$12.35K")).toEqual([])
  })
})
