import { describe, expect, it } from "vitest"
import { render, screen } from "@testing-library/react"
import { sandboxMarketRowsFor, withoutAssetBorrowed, withoutRowLinks } from "../sandbox-market-rows"
import { buildFinancialCard, withChatInUrl } from "../ask-ai-page-client"
import { AskAIFinancialResultCard } from "../components/ask-ai-financial-result-card"
import { AskAIMarkdown } from "../components/ask-ai-markdown"
import { AskAIListedTokensContext, listedTokenSymbols } from "../listed-tokens"
import { pageMarketsAnswer } from "@/convex/lib/askAI/sandboxSnapshot"
import type { LoopMarket } from "@/app/lib/loop-system/types"

const CHAIN = 11155111
const pool = (slug: string, spokeId: string, spokeName: string, pair = "WBTC / WETH") => ({
  scope: "pool",
  slug,
  symbol: pair.replace(/\s/g, ""),
  name: pair,
  chainId: CHAIN,
  spokeId,
  spokeName,
  maxLtvPct: 70,
  liquidationThresholdPct: 77,
  tvlUsd: 1_000_000,
})
const asset = (spokeId: string, symbol: string, borrowedUsd: number) => ({
  scope: "asset",
  slug: `${spokeId}:${symbol.toLowerCase()}`,
  symbol,
  chainId: CHAIN,
  spokeId,
  borrowAprPct: 5,
  borrowedUsd,
  availableUsd: 50_000,
})
const loopOn = (poolSlug: string) =>
  ({ id: `${poolSlug}--gho`, poolSlug, pairLabel: "USDC / USDT", collateralFactor: 0.8, liquidationThreshold: 0.85, swapFeeApr: 0.07, debt: { symbol: "GHO", borrowApy: 0.05, riskPremiumBps: 0 } }) as unknown as LoopMarket

describe("a chain's Borrow rows", () => {
  // The GHO borrow card listed "Uniswap v4 Dynamic Stable" and "Dynamic Blue-chip", groups the Borrow page does not have.
  it("leave out a Leverage Spoke, every pool of which is a Leverage market's", () => {
    const list = [
      pool("v3-stable-usdc-usdt", "s-v3", "Uniswap v3 Stable LPs", "USDC / USDT"),
      pool("v4-loop-usdc-usdt", "s-loop", "Uniswap v4 Loop Stable LPs", "USDC / USDT"),
      asset("s-v3", "GHO", 1_790_000),
      asset("s-loop", "GHO", 191_000),
    ]
    const rows = sandboxMarketRowsFor("What is the GHO borrow APY?", list, [loopOn("v4-loop-usdc-usdt")], undefined, false)
    expect(rows.filter((row) => row.kind === "borrow").map((row) => row.spoke)).toEqual(["Uniswap v3 Stable"])
  })

  // Live, the "Dynamic" Spokes' pools are listed by loop.markets but open no Leverage market, so they stayed in the card.
  it("leave out a Spoke whose pools the chain lists for Leverage, even with no market opened on them", () => {
    const list = [
      pool("v3-stable-usdc-usdt", "s-v3", "Uniswap v3 Stable LPs", "USDC / USDT"),
      pool("v4-dynamic-usdc-usdt", "s-dyn", "Uniswap v4 Dynamic Stable LPs", "USDC / USDT"),
      asset("s-v3", "GHO", 1_790_000),
      asset("s-dyn", "GHO", 191_000),
    ]
    const rows = sandboxMarketRowsFor("What is the GHO borrow APY?", list, [], undefined, false, new Set(["v4-dynamic-usdc-usdt"]))
    expect(rows.filter((row) => row.kind === "borrow").map((row) => row.spoke)).toEqual(["Uniswap v3 Stable"])
  })
})

describe("an LP market's Market results card", () => {
  const list = [
    pool("v2-wbtc-weth", "s-v2", "Uniswap v2 Volatile LPs"),
    pool("v3-wbtc-weth", "s-v3", "Uniswap v3 Blue-chip LPs"),
    asset("s-v2", "GHO", 11_000),
    asset("s-v2", "USDC", 19_000),
    asset("s-v3", "GHO", 9_000),
    asset("s-v3", "USDC", 14_000),
  ]
  const question = "What are the WBTC / WETH v3 market figures?"

  it("lists only the version asked, with what each token has borrowed there", () => {
    const rows = sandboxMarketRowsFor(question, list, [], undefined, false).filter((row) => row.collateral)
    expect(rows.map((row) => [row.name, row.spoke, row.assetBorrowedUsd])).toEqual([
      ["GHO", "Uniswap v3 Blue-chip", 9_000],
      ["USDC", "Uniswap v3 Blue-chip", 14_000],
    ])
    // A backend from before the field is sent the row without it.
    expect(withoutAssetBorrowed(rows[0]!)).not.toHaveProperty("assetBorrowedUsd")
    expect(withoutRowLinks(rows[0]!)).not.toHaveProperty("assetBorrowedUsd")
  })

  // Both rows read "7.02% fee APY" and "Borrowed $23.25K": the LP's fee APY and its one Total Borrowed.
  it("gives each token its borrow APY and premium, and its own borrowed figure", () => {
    const rows = sandboxMarketRowsFor(question, list, [], undefined, false).filter((row) => row.collateral)
    const card = buildFinancialCard("market", pageMarketsAnswer(rows.map((row) => ({ ...row, supplyApyPct: 7.02, borrowedUsd: 23_250 })), question), question)!
    const cells = card.rows!.map((row) => row.cells)
    expect(cells.map((row) => row[1])).not.toContainEqual(expect.stringContaining("fee APY"))
    expect(cells.map((row) => row[1]!.startsWith(`${rows[0]!.borrowApyPct!.toFixed(2)}% APY`))).toEqual([true, true])
    expect(cells.map((row) => row[2])).toEqual(["$9.00K", "$14.00K"])
  })

  // On a 375 px phone each row read "GHO / Borrowed $X": only the first fact shows, and the market came last.
  it("puts the market first under the token, where a phone shows it", () => {
    render(
      <AskAIFinancialResultCard
        result={{
          kind: "market",
          title: "Market results",
          metrics: [],
          columns: ["Market", "Rate", "Borrowed", "Venue"],
          rows: [{ id: "r1", icons: ["GHO"], cells: ["GHO", "5.45% APY +1.70%", "$9.00K", "Uniswap v3 Blue-chip · WBTC / WETH"] }],
        }}
      />,
    )
    const row = screen.getByTestId("ask-ai-result-row")
    expect(row.textContent).toMatch(/GHO.*Uniswap v3 Blue-chip · WBTC \/ WETH \/ Borrowed \$9\.00K/)
  })
})

describe("a token of the LP asked as the one to borrow", () => {
  // "Compare borrowing GHO vs USDC against a USDC / WETH LP" was told no USDC market is listed: USDC is one of the pair's tokens.
  it("is kept where the question names it outside the pair", () => {
    const list = [pool("v4-usdc-weth", "s-v4", "Uniswap v4 Blue-chip LPs", "USDC / WETH"), asset("s-v4", "GHO", 9_000), asset("s-v4", "USDC", 14_000)]
    const names = (question: string) => sandboxMarketRowsFor(question, list, [], undefined, false).filter((row) => row.collateral).map((row) => row.name)
    expect(names("Compare borrowing GHO vs USDC against a USDC / WETH Uniswap v4 LP")).toEqual(["GHO", "USDC"])
    expect(names("What does borrowing GHO against my USDC / WETH LP cost?")).toEqual(["GHO"])
  })
})

describe("a token this network does not list", () => {
  const list = [
    { scope: "lend", chainId: CHAIN, symbol: "USDC" },
    { scope: "pool", chainId: CHAIN, symbol: "WBTC / WETH", name: "WBTC / WETH" },
    { scope: "lend", chainId: 84532, symbol: "SOL" },
  ]

  it("is not among the listed symbols, while a wrapped token's plain name is", () => {
    const listed = listedTokenSymbols(list, CHAIN)!
    expect([...listed].sort()).toEqual(["AVA", "BTC", "ETH", "USDC", "WBTC", "WETH"])
    expect(listedTokenSymbols([], CHAIN)).toBeNull()
  })

  // "SOL isn't listed on Avana" drew the Solana icon.
  it("is written with no icon, while a listed one keeps its icon", () => {
    render(
      <AskAIListedTokensContext.Provider value={listedTokenSymbols(list, CHAIN)}>
        <AskAIMarkdown text={"SOL isn't listed on Avana, but USDC is."} />
      </AskAIListedTokensContext.Provider>,
    )
    const drawn = screen.getAllByTestId("ask-ai-token").map((token) => token.textContent)
    expect(drawn).toEqual(["USDC"])
  })
})

describe("the chat's address", () => {
  it("never becomes another site's address", () => {
    expect(withChatInUrl("https://app.avana.cc/.//evil.example/ask", "abc")).toBe("/ask?chat=abc")
    expect(withChatInUrl("https://app.avana.cc/ask?x=1", "abc")).toBe("/ask?x=1&chat=abc")
  })
})

// "List every Sepolia Earn market" sent 2 of the 16: the two tokens the question also named.
describe("a question for every market of a kind", () => {
  it("sends every row of that kind, whatever token it also names", () => {
    const earn = ["USDC", "WETH", "GHO", "USDT", "DAI"].map((symbol, index) => ({ scope: "lend", slug: symbol.toLowerCase(), symbol, chainId: CHAIN, supplyApyPct: 2 + index / 10 }))
    const rows = sandboxMarketRowsFor("List every Sepolia Earn market, with USDC and WETH first", earn, [], undefined, false)
    expect(rows.filter((row) => row.kind === "earn").map((row) => row.name).sort()).toEqual(["DAI", "GHO", "USDC", "USDT", "WETH"])
  })
})
