import { cleanup, fireEvent, render, screen } from "@testing-library/react"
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
    expect(screen.getAllByTestId("ask-ai-stat").map((stat) => stat.textContent)).toEqual([
      "LTV35.00% → 45.00%",
      "Health factor1.86 → 1.44",
    ])
    expect(screen.getByTestId("ask-ai-health-meter")).toBeInTheDocument()
    // Fresh data needs no tag.
    expect(screen.queryByText("Fresh")).not.toBeInTheDocument()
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

  it("opens at the price move asked about and swaps figures as the slider moves", () => {
    const step = (pct: number, hf: string) => ({
      pct,
      label: `ETH -${pct}%`,
      metrics: [],
      rows: [{ id: "a", cells: ["WETH / GHO", hf], health: [2.4, Number(hf)] as [number, number] }],
    })
    render(
      <AskAIFinancialResultCard
        result={{
          kind: "position_risk",
          title: "Stress test · ETH -30%",
          metrics: [],
          columns: ["Position", "Health factor"],
          rows: step(30, "1.70").rows,
          steps: [step(10, "2.20"), step(30, "1.70"), step(60, "0.97")],
        }}
      />,
    )
    const slider = screen.getByTestId("ask-ai-price-slider")
    expect(slider).toHaveValue("1")
    fireEvent.change(slider, { target: { value: "2" } })
    expect(screen.getByTestId("ask-ai-result-row")).toHaveTextContent("0.97")
    expect(screen.getByTestId("ask-ai-result-title")).toHaveTextContent("ETH -60%")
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
