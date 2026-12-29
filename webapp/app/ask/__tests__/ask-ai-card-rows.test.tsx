import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { buildFinancialCard, coversTables, isUnrelatedLoopCard, rowsTheQuestionNeeds } from "../ask-ai-page-client"
import { sandboxMarketRowsFor } from "../sandbox-market-rows"
import { AskAIFinancialResultCard } from "../components/ask-ai-financial-result-card"

afterEach(cleanup)

const row = (name: string, venue = "Avana") => ({ id: name, cells: [name, "5.02% APY", venue] })
const COLUMNS = ["Market", "Rate", "Venue"]

describe("a market card's rows", () => {
  const rows = [row("USDC"), row("WETH"), row("GHO"), row("ETH / USDT"), row("cbBTC"), row("USDT", "Uniswap v3 Stable · GHO / USDC")]

  it("are the markets the question names, a token's family included", () => {
    expect(rowsTheQuestionNeeds(COLUMNS, rows, "What does USDC cost to borrow?").map((r) => r.id)).toEqual(["USDC", "USDT"])
    expect(rowsTheQuestionNeeds(COLUMNS, rows, "ETH loop rate?").map((r) => r.id)).toEqual(["WETH", "ETH / USDT"])
  })
})

describe("a chain tab's own market rows (Sepolia)", () => {
  it("name each Spoke as its Borrow section does, never the pool's DEX", () => {
    const list = [
      { scope: "pool", slug: "p1", symbol: "WETH / USDC", spokeId: "s1", venueLabel: "Uniswap v4", spokeName: "Blue-Chip Loop" },
      { scope: "asset", slug: "s1:usdc", symbol: "USDC", spokeId: "s1", borrowAprPct: 4 },
    ]
    const [usdc] = sandboxMarketRowsFor("USDC borrow rate", list, [], undefined, false)
    expect(usdc?.spoke).toBe("Blue-Chip Dynamic")
  })

  it("show each Spoke's borrowed and draw cap, not a TVL column of No data", () => {
    const card = buildFinancialCard("market", {
      pageRows: true,
      markets: [{ kind: "borrow", scope: "asset", slug: "s1:usdc", name: "USDC", symbol: "USDC", venueLabel: "Blue-Chip", borrowApyPct: 4.08, borrowedUsd: 1_200_000, drawCapUsd: 5_000_000 }],
    }, "USDC borrow rate")
    expect(card?.columns).toEqual(["Market", "Rate", "Borrowed", "Draw cap", "Venue"])
    expect(card?.rows?.[0]?.cells).not.toContain("No data")
  })
})

describe("a deposit's rate in the portfolio card", () => {
  it("is the base APY with the green +X% of its risk premium under it", () => {
    const card = buildFinancialCard("portfolio", {
      simulated: true,
      totals: { netValueUsd: 10_000 },
      lend: [{ symbol: "GHO", valueUsd: 10_000, apyPct: 4.06, riskPremiumPct: 0.99 }],
    }, "Show my positions")
    expect(card).not.toBeNull()
    render(<AskAIFinancialResultCard result={card!} />)
    expect(screen.getByText("4.06% APY")).toBeInTheDocument()
    expect(screen.getByTestId("risk-premium-label")).toHaveTextContent("+0.99%")
  })
})

describe("a card beside the answer it belongs to", () => {
  const loop = { title: "Loop rates", rows: [{ id: "a", cells: ["WETH / USDC", "12.40%"] }, { id: "b", cells: ["WETH / GHO", "9.10%"] }] }
  it("drops Loop's table when the answer states other rates", () => {
    expect(isUnrelatedLoopCard(loop, "Le taux de dépôt USDC est de 4,21 %.")).toBe(true)
    expect(isUnrelatedLoopCard(loop, "WETH / USDC pays 12,4 %.")).toBe(false)
    expect(isUnrelatedLoopCard(loop, "Here are the loops.")).toBe(false)
  })
  it("keeps the rows whose rates the answer states, and all when all are asked for", () => {
    const columns = ["Market", "Net APY"]
    expect(rowsTheQuestionNeeds(columns, loop.rows, "WETH loop rate?", "It is 9.1%.").map((r) => r.id)).toEqual(["b"])
    expect(rowsTheQuestionNeeds(columns, loop.rows, "List WETH loops", "The best is 9.1%.")).toHaveLength(2)
  })
})

describe("a market card beside a table the reply wrote", () => {
  const rows = [{ cells: ["WETH / USDT"] }, { cells: ["WETH / GHO"] }]
  const table = (names: string[]) => `Best is WETH.\n\n| Loop market | Net APY |\n|---|---|\n${names.map((name) => `| ${name} | 1% |`).join("\n")}\n`
  it("takes the table's place only when it lists every market the table names", () => {
    expect(coversTables(table(["[WETH / USDT](/loop/a)", "WETH / GHO"]), rows, 4)).toBe(true)
    expect(coversTables(table(["WETH / USDT", "CRV / crvUSD"]), rows, 4)).toBe(false)
    expect(coversTables("No table here.", rows, 4)).toBe(false)
    // A table with a column the card lacks stays.
    expect(coversTables(table(["WETH / GHO"]), rows, 1)).toBe(false)
  })
})
