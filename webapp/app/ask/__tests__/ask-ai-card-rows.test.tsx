import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { askHistoryDepth, writeChatAddress } from "../chat-history"
import { buildFinancialCard, chatFromUrl, isUnrelatedLoopCard, rowsTheQuestionNeeds, withChatInUrl } from "../ask-ai-page-client"
import { sandboxMarketRowsFor } from "../sandbox-market-rows"
import { buildAaveCard } from "../components/ask-ai-aave-card"
import { AskAIFinancialResultCard } from "../components/ask-ai-financial-result-card"
import { AskAIMarkdown } from "../components/ask-ai-markdown"
import { askAITableUnderPill } from "../components/ask-ai-phone-scroll"
import { aaveEnvelope } from "@/convex/lib/askAI/aaveMcp"

afterEach(cleanup)

const row = (name: string, venue = "Avana") => ({ id: name, cells: [name, "5.02% APY", venue] })
const COLUMNS = ["Market", "Rate", "Venue"]

describe("a market card's rows", () => {
  const rows = [row("USDC"), row("WETH"), row("GHO"), row("ETH / USDT"), row("cbBTC"), row("USDT", "Uniswap v3 Stable · GHO / USDC")]

  it("are the markets the question names, a token's family included", () => {
    expect(rowsTheQuestionNeeds(COLUMNS, rows, "What does USDC cost to borrow?").map((r) => r.id)).toEqual(["USDC", "USDT"])
    expect(rowsTheQuestionNeeds(COLUMNS, rows, "ETH loop rate?").map((r) => r.id)).toEqual(["WETH", "ETH / USDT"])
  })

  it("else the ones the answer names, else all of them", () => {
    expect(rowsTheQuestionNeeds(COLUMNS, rows, "What is the best rate?", "GHO pays most, at 5.02%.").map((r) => r.id)).toEqual(["GHO", "USDT"])
    expect(rowsTheQuestionNeeds(COLUMNS, rows, "What is the best rate?", "None stands out.")).toHaveLength(rows.length)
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

describe("Aave claimable rewards", () => {
  it("shows no card when there is nothing to claim", () => {
    expect(buildAaveCard("aave_rewards", aaveEnvelope({ v3: { rewards: [{ chainId: 1, claimable: [] }] } }))).toBeNull()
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

describe("a table written in an answer", () => {
  it("draws each row's line under its first column too", () => {
    render(<AskAIMarkdown text={["| Loop | Health factor |", "| --- | --- |", "| CRV / crvUSD | 1.79 |", "| AAVE / GHO | 1.96 |"].join("\n")} />)
    const [first, second] = within(screen.getByTestId("ask-ai-fit-table")).getAllByRole("row").slice(1)
    // Only the first body row drops its top line (the header's rule is there); never every row's first cell.
    expect(first?.className).toContain("[&:first-child>td]:border-t-0")
    expect(second?.className).not.toContain("first:[&>td]:border-t-0")
  })
})

describe("the phone's Previous message pill", () => {
  it("hides while a table sits under it", () => {
    const viewport = document.createElement("div")
    const table = document.createElement("table")
    viewport.append(table)
    viewport.getBoundingClientRect = () => ({ top: 100 }) as DOMRect
    table.getBoundingClientRect = () => ({ top: 90, bottom: 300 }) as DOMRect
    expect(askAITableUnderPill(viewport)).toBe(true)
    table.getBoundingClientRect = () => ({ top: 400, bottom: 600 }) as DOMRect
    expect(askAITableUnderPill(viewport)).toBe(false)
  })
})

describe("each chat's own address", () => {
  it("reads a chat from ?chat= and writes it back, other parameters kept", () => {
    expect(chatFromUrl("?chat=abc_12-x")).toBe("abc_12-x")
    expect(chatFromUrl("?chat=../x")).toBeNull()
    expect(chatFromUrl("")).toBeNull()
    expect(withChatInUrl("https://app.example/ask?x=1#h", "abc")).toBe("/ask?x=1&chat=abc#h")
    expect(withChatInUrl("https://app.example/ask?chat=abc", null)).toBe("/ask")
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

describe("chat views in the tab's history", () => {
  it("counts the views pushed, and a rewrite keeps the count", () => {
    window.history.replaceState(null, "", "/ask")
    writeChatAddress("/ask?chat=a", false)
    expect(askHistoryDepth()).toBe(0)
    writeChatAddress("/ask?chat=b", true)
    writeChatAddress("/ask?chat=c", false)
    expect(askHistoryDepth()).toBe(1)
    window.history.replaceState(null, "", "/")
  })
})
