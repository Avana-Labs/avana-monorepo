import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { AskAIFinancialResultCard } from "../components/ask-ai-financial-result-card"
import { buildFinancialCard } from "../ask-ai-page-client"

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

describe("Ask AI position risk card", () => {
  const risk = {
    engine: { borrow: { healthFactor: 1.8, currentLtv: 0.4, collateralValueUsd: 50_000, totalBorrowedUsd: 20_000, availableBorrowCapacityUsd: 9_000 } },
    closestToLiquidation: { product: "borrow", pair: "WETH / USDC", healthFactor: 1.8 },
    borrowPositions: [
      { venue: "Uniswap v3", pair: "WETH / USDC", collateralUsd: 22_500, debtUsd: 10_000, availableUsd: 6_000, healthFactor: 1.8 },
      { venue: "Curve Stable", pair: "USDC / USDT", collateralUsd: 27_500, debtUsd: 10_000, availableUsd: 3_000, healthFactor: 2.4 },
      { venue: "Uniswap v2", pair: "GHO / USDC", collateralUsd: 5_000, debtUsd: 0, availableUsd: 2_000, healthFactor: null },
    ],
    loops: [],
  }

  it("is about one named position: its pair, version, health factor and own figures", () => {
    const card = buildFinancialCard("position_risk", risk, "What is the risk on my USDC/USDT loan?")!
    expect(card.position).toMatchObject({ title: "USDC / USDT", subtitle: "Curve Stable", healthFactor: 2.4 })
    expect(card.metrics.map((metric) => [metric.label, metric.value])).toEqual([
      ["Collateral", "$27,500.00"],
      ["Debt", "$10,000.00"],
      ["Available to borrow", "$3,000.00"],
    ])
    render(<AskAIFinancialResultCard result={card} />)
    const position = screen.getByTestId("ask-ai-risk-position")
    expect(position).toHaveTextContent("USDC / USDT")
    expect(position).toHaveTextContent("2.40")
    expect(screen.getByRole("img", { name: /2\.40/ })).toBeInTheDocument()
    expect(position).toHaveTextContent("Your alert")
    // The venue line is plain text: nothing in the card is a button.
    expect(position.querySelector("button")).toBeNull()
    expect(position).toHaveTextContent("Curve Stable")
  })

  it("without a name it is the position closest to liquidation, with its version tag", () => {
    const card = buildFinancialCard("position_risk", risk, "Am I at risk of liquidation?")!
    expect(card.position).toMatchObject({ title: "WETH / USDC", tag: "v3", subtitle: "Uniswap", healthFactor: 1.8 })
    expect(card.metrics.find((metric) => metric.label === "Collateral")?.value).toBe("$22,500.00")
  })

  it("with no position to name, the figures are labelled as the account's totals", () => {
    const card = buildFinancialCard("position_risk", { engine: risk.engine }, "Am I at risk?")!
    expect(card.position).toBeUndefined()
    expect(card.metrics.map((metric) => metric.label)).toEqual(["Lowest health factor", "Current LTV", "Total collateral", "Total debt", "Available to borrow"])
  })
})

describe("the portfolio card's APY column", () => {
  it("gives a debt its borrow APY", () => {
    const card = buildFinancialCard("portfolio", {
      simulated: true,
      totals: { netValueUsd: 900 },
      lend: [{ symbol: "GHO", valueUsd: 1_000, apyPct: 4.06 }],
      borrow: [{ symbol: "USDC", valueUsd: 100, state: "debt", borrowApyPct: 7.02, venue: "Avana" }],
    }, "Show my positions")!
    expect(card.columns).toEqual(["Asset", "Type", "APY", "Balance", "Value"])
    expect(card.rows.find((row) => row.cells[0] === "USDC")?.cells[2]).toBe("7.02%")
  })

  it("shows on every row, as the Portfolio's Tokens table: a dash where the read has no rate", () => {
    const card = buildFinancialCard("portfolio", {
      simulated: true,
      totals: { netValueUsd: 1_300 },
      lend: [{ symbol: "GHO", valueUsd: 1_000, apyPct: 4.06 }],
      liquid: [{ symbol: "ETH", valueUsd: 100 }, { symbol: "USDC", valueUsd: 100 }, { symbol: "WBTC", valueUsd: 100 }],
    }, "Show my positions")!
    expect(card.rows.map((row) => row.cells[2])).toEqual(["4.06%", "—", "—", "—"])
  })
})
