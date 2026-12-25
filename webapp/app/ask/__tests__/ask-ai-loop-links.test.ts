import { describe, expect, it } from "vitest"
import { sandboxMarketRows, withoutRowLinks } from "../sandbox-market-rows"
import { answersWithLink, buildFinancialCard } from "../ask-ai-page-client"
import { appMarketLink, holdsLongText, markdownTableRows } from "../components/ask-ai-markdown"
import { pageMarketsAnswer } from "@/convex/lib/askAI/sandboxSnapshot"

describe("the Loop rows Ask AI is sent", () => {
  it("send every Loop for a stablecoin question, each with its section, borrowed token and page", async () => {
    const rows = await sandboxMarketRows("whats the best loop rn for stablecoins?")
    const loops = rows.filter((row) => row.kind === "loop")
    expect(rows[0]?.kind).toBe("loop")
    expect(loops.length).toBeGreaterThan(10)
    const dai = loops.find((row) => row.slug === "dai-gho--gho")
    expect(dai).toMatchObject({ category: "Stable Loops", debt: "GHO", path: "/loop/sandbox/uniswap-v4-loop-stable/dai-gho?borrow=gho" })
    for (const row of loops) expect(row.path).toMatch(/^\/loop\/sandbox\/[a-z0-9.-]+\/[a-z0-9.-]+\?borrow=[a-z0-9.-]+$/)
    // The backend's answer keeps every Stable Loop, best first.
    const stable = pageMarketsAnswer(rows, "whats the best loop rn for stablecoins?").markets.filter((row) => (row as { category?: string }).category === "Stable Loops")
    expect(stable.map((row) => row.slug)).toEqual(expect.arrayContaining(["dai-gho--gho", "eurc-gho--gho"]))
    const rates = stable.map((row) => (row as { netApyPct?: number }).netApyPct ?? 0)
    expect(rates).toEqual([...rates].sort((a, b) => b - a))
  })

  it("leave the new fields out for a backend that does not take them yet", () => {
    expect(withoutRowLinks({ kind: "loop", name: "DAI / GHO", slug: "dai-gho--gho", category: "Stable Loops", debt: "GHO", path: "/loop/sandbox/x/dai-gho?borrow=gho", netApyPct: 9 })).toEqual({
      kind: "loop",
      name: "DAI / GHO",
      slug: "dai-gho--gho",
      netApyPct: 9,
    })
  })
})

describe("a table in an answer", () => {
  it("shows a cell with a list in it as text, whole, and short figures as a table", () => {
    expect(holdsLongText([["Earn", "13.01 wstETH ($25,644.79), 209,416.60 ARB ($22,284.52), 14.38 cbETH ($25,920.70)"]])).toBe(true)
    expect(holdsLongText([["DAI / GHO", "18.40% at 5.50×", "5.02% APY + 0.51% risk premium"]])).toBe(false)
  })
})

describe("an answer to a request for a link", () => {
  it("is the link alone, with no table of other markets", () => {
    const answer = "Here's the [USDC / GHO loop](/loop/sandbox/uniswap-v4-loop-stable/usdc-gho?borrow=gho)."
    expect(answersWithLink("Give me the link to the USDC / GHO loop", answer)).toBe(true)
    expect(answersWithLink("USDC / GHO loop rate", answer)).toBe(false)
    expect(answersWithLink("link to the USDC / GHO loop", "No loop has that pair.")).toBe(false)
  })
})

describe("a Loop table in an answer", () => {
  it("links each loop to its page and names its section", () => {
    const card = buildFinancialCard("market", {
      simulated: true,
      markets: [{ kind: "loop", scope: "multiply", slug: "dai-gho--gho", name: "DAI / GHO", symbol: "DAI / GHO", netApyPct: 18.4, targetLeverage: 5.5, category: "Stable Loops" }],
    })
    expect(card?.columns.at(-1)).toBe("Category")
    expect(card?.rows?.[0]).toMatchObject({ href: "/loop/sandbox/uniswap-v4-loop-stable/dai-gho?borrow=gho" })
    expect(card?.rows?.[0]?.cells.at(-1)).toBe("Stable Loops")
  })

  it("keeps a link the answer writes to one of the app's market pages, and no other", () => {
    expect(appMarketLink("/loop/sandbox/uniswap-v4-loop-stable/dai-gho?borrow=gho")).toBe("/loop/sandbox/uniswap-v4-loop-stable/dai-gho?borrow=gho")
    for (const host of ["https://avana.finance", "https://app.avana.cc"]) expect(appMarketLink(`${host}/loop/sandbox/uniswap-v4-loop-stable/usdc-gho?borrow=gho`)).toBe("/loop/sandbox/uniswap-v4-loop-stable/usdc-gho?borrow=gho")
    for (const href of ["https://avana.evil.example/loop/sandbox/x/y", "https://evil-avana.example/loop/sandbox/x/y", "https://avana.finance/settings"]) expect(appMarketLink(href)).toBeUndefined()
    for (const href of ["/settings", "//evil.example/loop", "/loop/../api/x", "javascript:alert(1)"]) expect(appMarketLink(href)).toBeUndefined()
    const cell = (children: unknown[]) => ({ type: "element", tagName: "td", children })
    const table = {
      type: "element",
      tagName: "table",
      children: [
        { type: "element", tagName: "tr", children: [{ type: "element", tagName: "th", children: [{ type: "text", value: "Loop" }] }, { type: "element", tagName: "th", children: [{ type: "text", value: "Net APY" }] }] },
        {
          type: "element",
          tagName: "tr",
          children: [
            cell([{ type: "element", tagName: "a", properties: { href: "/loop/sandbox/uniswap-v4-loop-stable/dai-gho?borrow=gho" }, children: [{ type: "text", value: "DAI / GHO" }] }]),
            cell([{ type: "text", value: "18.40%" }]),
          ],
        },
      ],
    }
    expect(markdownTableRows(table)).toEqual({ columns: ["Loop", "Net APY"], rows: [["DAI / GHO", "18.40%"]], links: ["/loop/sandbox/uniswap-v4-loop-stable/dai-gho?borrow=gho"] })
  })
})

describe("the holdings card", () => {
  it("lists the wallet's unpledged LPs beside its tokens, with a line for the ones not listed", () => {
    const card = buildFinancialCard("portfolio", {
      simulated: false,
      totals: { netValueUsd: 300_000, liquidNetValueUsd: 299_900, umbrellaNetValueUsd: 100 },
      umbrella: [{ symbol: "GHO", amount: 100, valueUsd: 100 }],
      liquid: [{ symbol: "GHO", amount: 4_000, valueUsd: 4_000 }],
      unpledgedLps: [
        { pair: "USDC / GHO", venue: "Uniswap v3", valueUsd: 200_000 },
        { pair: "USDC / USDT", venue: "Uniswap v3", valueUsd: 50_000 },
      ],
      unpledgedLpTotals: { count: 35, valueUsd: 285_900 },
    }, "what do I hold")
    const rows = (card?.rows ?? []).map((row) => [row.cells[0], row.cells[1]])
    expect(rows).toEqual([
      ["GHO", "Umbrella"],
      ["GHO", "Wallet"],
      ["USDC / GHO", "Wallet LP"],
      ["USDC / USDT", "Wallet LP"],
      ["33 more LPs", "Wallet LP"],
    ])
    expect(card?.rows?.at(-1)?.cells.at(-1)).toBe("$35,900.00")
  })
})
