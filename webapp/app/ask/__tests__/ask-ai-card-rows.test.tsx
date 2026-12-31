import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { buildFinancialCard, coversProposals, coversTables, isUnrelatedLoopCard, persistedAssistantParts, rowsTheQuestionNeeds } from "../ask-ai-page-client"
import { sandboxMarketRowsFor } from "../sandbox-market-rows"
import { AskAIFinancialResultCard } from "../components/ask-ai-financial-result-card"
import { AskCard, AskCardRow, marketIcons } from "../components/ask-ai-card"
import { WRITTEN_TABLE, cardMayTakeTable } from "../components/ask-ai-markdown-table"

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

describe("a card on a phone", () => {
  it("keeps a long figure and a long header inside the card: half the row at most, wrapping, never cut", () => {
    render(
      <AskCard title="Market" aside={<span>Deposit APY with the risk premium</span>}>
        <AskCardRow title="USDC" metric="Deposit 1,000.00 GHO into Earn today" />
      </AskCard>,
    )
    const figure = screen.getByText("Deposit 1,000.00 GHO into Earn today")
    expect(figure.className).toMatch(/max-w-\[50%\]/)
    expect(figure.className).toMatch(/min-w-0/)
    expect(screen.getByText("Deposit APY with the risk premium").parentElement?.className).toMatch(/max-w-\[50%\]/)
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
    expect(card?.columns).toEqual(["Market", "Rate", "Borrowed", "Venue"])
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
  const loop = { title: "Leverage rates", rows: [{ id: "a", cells: ["WETH / USDC", "12.40%"] }, { id: "b", cells: ["WETH / GHO", "9.10%"] }] }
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
    expect(coversTables(table(["[WETH / USDT](/leverage/a)", "WETH / GHO"]), rows, 4)).toBe(true)
    expect(coversTables(table(["WETH / USDT", "CRV / crvUSD"]), rows, 4)).toBe(false)
    expect(coversTables("No table here.", rows, 4)).toBe(false)
    // A table with a column the card lacks stays.
    expect(coversTables(table(["WETH / GHO"]), rows, 1)).toBe(false)
  })
})

describe("the governance card beside a table the reply wrote", () => {
  // get_governance_proposal's fields for each proposal the search found: quorumMet gives the card's Yes/No.
  const proposal = (id: string, quorumMet: boolean) => ({ proposalId: id, title: `Proposal ${id}`, state: "executed", quorum: "320000", quorumMet, votesFor: "383239.06", votesAgainst: "3181.44" })
  const payload = { source: "Aave (live)", asOf: 1, data: { proposals: [proposal("565", true), proposal("564", false)] } }
  const reply = "The latest two passed.\n\n| Proposal | Status | For |\n|---|---|---|\n| #565 Closing the WETH Deficit | Executed | 383,239 |\n| 564 | Executed | 386,248 |\n"

  it("takes the table's place, so its Yes/No shows on the first answer", () => {
    const parts = persistedAssistantParts("m1", reply, { financialResults: [{ kind: "aave_governance", payload }] }, "Latest Aave governance proposals")
    const card = parts.find((part) => part.type === "data" && part.name === "financial-result") as { data: { replacesTable?: boolean; rows: Array<{ cells: string[] }> } } | undefined
    expect(card?.data.replacesTable).toBe(true)
    expect(card?.data.rows.map((row) => row.cells[5])).toEqual(["Yes", "No"])
    // Vote counts read as the app's other large figures, never to four decimals.
    expect(card?.data.rows[0]?.cells.slice(2, 5)).toEqual(["383.24K AAVE", "3.18K AAVE", "320.00K AAVE"])
  })

  it("stays out only when the table names a proposal the card lacks", () => {
    expect(coversProposals(reply, [{ id: "565" }, { id: "564" }], 6)).toBe(true)
    expect(coversProposals(reply, [{ id: "565" }], 6)).toBe(false)
    expect(coversProposals("No table here.", [{ id: "565" }], 6)).toBe(false)
  })
})

describe("a table still being written", () => {
  const waiting = (text: string) => text.replace(WRITTEN_TABLE, (block) => (cardMayTakeTable(block, (name) => marketIcons(name).length > 0) ? "" : block))

  it("waits when its rows lead with markets, its half-written row too", () => {
    expect(waiting("Here.\n\n| Market | APY |\n|---|---|\n| USDC | 2% |\n| US")).toBe("Here.\n\n")
    expect(waiting("Here.\n\n| # | Title |\n|---|---|\n| 565 | Raise caps |\n")).toBe("Here.\n\n")
  })

  it("fills in row by row when no card takes its place", () => {
    const hubs = "Hubs.\n\n| Hub | Chain |\n|---|---|\n| Core | Ethereum |\n| Co"
    expect(waiting(hubs)).toBe(hubs)
  })
})
