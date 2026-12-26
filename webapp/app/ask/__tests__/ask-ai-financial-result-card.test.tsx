import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { AskAIFinancialResultCard } from "../components/ask-ai-financial-result-card"

afterEach(cleanup)

describe("Ask AI financial result card", () => {
  it("renders structured current and projected values without recalculating them", () => {
    render(
      <AskAIFinancialResultCard
        result={{
          kind: "borrow_capacity",
          title: "Borrow simulation",
          freshness: "fresh",
          metrics: [
            { label: "LTV", value: "35.00%", after: "45.00%" },
            { label: "Health factor", value: "1.86", after: "1.44" },
          ],
        }}
      />,
    )

    expect(screen.getByRole("region", { name: "Borrow simulation" })).toBeInTheDocument()
    expect(screen.getByText("35.00%")).toBeInTheDocument()
    expect(screen.getByText(/45.00%/)).toBeInTheDocument()
    expect(screen.getByRole("columnheader", { name: "Borrow simulation" })).toBeInTheDocument()
    expect(screen.getByRole("columnheader", { name: "Now" })).toBeInTheDocument()
    expect(screen.getByRole("columnheader", { name: "After" })).toBeInTheDocument()
    expect(screen.getByRole("row", { name: /Health factor\s*1\.86\s*1\.44/ })).toBeInTheDocument()
    // Fresh data needs no tag, and the figures sit in the reply with no box around them.
    expect(screen.queryByText("Fresh")).not.toBeInTheDocument()
    expect(screen.getByRole("region", { name: "Borrow simulation" }).className).not.toMatch(/\bborder\b|rounded|shadow/)
  })

  it("rows with no figures keep their title, as a line above them", () => {
    render(
      <AskAIFinancialResultCard
        result={{
          kind: "market",
          title: "Borrow markets",
          freshness: "fresh",
          metrics: [],
          columns: ["Market", "Borrow APY"],
          rows: [{ id: "gho-usdc", cells: ["GHO / USDC", "4.20%"] }],
        }}
      />,
    )
    expect(screen.getByTestId("ask-ai-result-title").textContent).toBe("Borrow markets")
  })

  it("surfaces stale structured data", () => {
    render(
      <AskAIFinancialResultCard
        result={{
          kind: "market",
          title: "ETH market",
          freshness: "stale",
          metrics: [{ label: "Price", value: "$4,000" }],
        }}
      />,
    )
    expect(screen.getByText("Stale")).toBeInTheDocument()
  })
})
