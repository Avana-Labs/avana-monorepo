// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Ask AI's market search ranks rows before it cuts them to the limit.

import { describe, expect, test } from "vitest"
import { asksBorrowRows, chainBorrowRows, chainLpVenueRows, marketRowScore, marketsForQuestion, withPagePoolFigures } from "../../convex/askAITools"
import { compactMarketContext } from "../../convex/askAIAgent"
import { routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import { asksLpVenues, asksWhereToEarn, holdsLpVenues, lpVenuesAnswer, pageMarketsAnswer } from "../../convex/lib/askAI/sandboxSnapshot"

describe("marketRowScore", () => {
  test("puts a USDC row with a borrow APY ahead of supply-only USDC rows for a borrow question", () => {
    const supplyOnly = { symbol: "USDC" }
    const withBorrow = { symbol: "USDC", borrowAprPct: 5.22 }
    const pool = { symbol: "USDC / USDT" }
    const terms = ["usdc", "borrow", "rate"]
    expect(marketRowScore(withBorrow, terms, true)).toBeGreaterThan(marketRowScore(supplyOnly, terms, true))
    expect(marketRowScore(supplyOnly, terms, true)).toBeGreaterThan(marketRowScore(pool, terms, true))
    expect(marketRowScore(withBorrow, terms, false)).toBe(marketRowScore(supplyOnly, terms, false))
  })
})

// Asked about GHO/USDC Uniswap v3, the answer had its Max LTV alone: the pool row sat behind every GHO and USDC row.
describe("an LP market question", () => {
  const rows = [
    { scope: "asset", slug: "gho-a", symbol: "GHO", borrowAprPct: 5 },
    { scope: "asset", slug: "usdc-a", symbol: "USDC", borrowAprPct: 4 },
    { scope: "lend", slug: "usdc", symbol: "USDC", supplyApyPct: 2.4 },
    { scope: "pool", slug: "gho-usdc-bal", symbol: "GHO / USDC", venueLabel: "Balancer", spokeName: "Balancer Stable LPs" },
    { scope: "pool", slug: "gho-usdc-v3", symbol: "GHO / USDC", venueLabel: "Uniswap v3", spokeName: "Uniswap v3 Stable LPs", tvlUsd: 1_040_000, borrowedUsd: 330_880, utilizationPct: 31.82 },
  ]

  test("puts the pool of the pair written first, on the venue named", () => {
    const picked = marketsForQuestion(rows, ["stats", "gho", "usdc", "uniswap", "sepolia"], { borrow: false, yield: false }, 5)
    expect(picked.map((row) => row.slug).slice(0, 2)).toEqual(["gho-usdc-v3", "gho-usdc-bal"])
  })

  test("takes the Fee APY, Total Pledged, Total Borrowed and Utilization from the page row the tab sent", () => {
    const page = [
      { kind: "borrow" as const, name: "USDC", slug: "usdc-a", spoke: "Uniswap v3 Stable", collateral: "GHO / USDC", supplyApyPct: 8.45, pledgedUsd: 1_040_000, borrowedUsd: 330_880, utilizationPct: 31.76, maxLtvPct: 68 },
      { kind: "borrow" as const, name: "USDC", slug: "usdc-b", spoke: "Balancer Stable", collateral: "GHO / USDC", supplyApyPct: 3.1, pledgedUsd: 50_000 },
    ]
    const shown = withPagePoolFigures(rows, page)
    expect(shown.find((row) => row.slug === "gho-usdc-v3")).toMatchObject({ lpFeeApyPct: 8.45, tvlUsd: 1_040_000, borrowedUsd: 330_880, utilizationPct: 31.76 })
    expect(shown.find((row) => row.slug === "gho-usdc-bal")).toMatchObject({ lpFeeApyPct: 3.1, tvlUsd: 50_000 })
    expect(shown.find((row) => row.slug === "gho-a")).toEqual(rows[0])
    // The answer's context keeps them, named as the page names them.
    const context = compactMarketContext({ markets: shown, providerData: [] }) as { markets: Array<Record<string, unknown>> }
    expect(context.markets.find((row) => row.slug === "gho-usdc-v3")).toMatchObject({ lpFeeApyPct: 8.45, pledgedUsd: 1_040_000, borrowedUsd: 330_880, utilizationPct: 31.76 })
  })
})

// "What's the best borrow rate?" names no market, matched no row, and the answer said
// the rate "isn't included in the available market data".
describe("marketsForQuestion", () => {
  const rows = [
    { slug: "lend-usdc", symbol: "USDC", supplyApyPct: 4.1, borrowAprPct: 0, tvlUsd: 5e6 },
    { slug: "usdc-weth", symbol: "USDC / WETH", supplyApyPct: 0, borrowAprPct: 9.6, tvlUsd: 1e6 },
    { slug: "usdc-dai", symbol: "USDC / DAI", supplyApyPct: 0, borrowAprPct: 5.2, tvlUsd: 2e6 },
    { slug: "lend-gho", symbol: "GHO", supplyApyPct: 6.3, borrowAprPct: 0, tvlUsd: 1e6 },
    { slug: "gho-usdc", symbol: "GHO / USDC", supplyApyPct: 0, borrowAprPct: 5.2, tvlUsd: 9e6 },
  ]

  test("answers a borrow question that names no market with the lowest borrow APRs, the deeper market first on a tie", () => {
    const picked = marketsForQuestion(rows, ["best", "borrow", "rate"], { borrow: true, yield: true }, 5)
    expect(picked.map((row) => row.slug)).toEqual(["gho-usdc", "usdc-dai", "usdc-weth"])
  })

  test("answers a yield question that names no market with the highest supply APYs", () => {
    const picked = marketsForQuestion(rows, ["best", "yield"], { borrow: false, yield: true }, 2)
    expect(picked.map((row) => row.slug)).toEqual(["lend-gho", "lend-usdc"])
  })

  test("keeps to the markets a question names", () => {
    const picked = marketsForQuestion(rows, ["gho", "borrow"], { borrow: true, yield: true }, 5)
    expect(picked.map((row) => row.slug)).toEqual(["lend-gho", "gho-usdc"])
  })

  test("lists every row a question names, past the limit: 16 USDC Spokes are 16 rows", () => {
    const spokes = Array.from({ length: 16 }, (_, i) => ({ slug: `usdc-spoke-${i}`, symbol: "USDC", borrowAprPct: 1 + i / 10 }))
    expect(marketsForQuestion(spokes, ["usdc"], { borrow: true, yield: true }, 5)).toHaveLength(16)
  })

  test("returns nothing for a question about neither a market nor a rate", () => {
    expect(marketsForQuestion(rows, ["hello"], { borrow: false, yield: false }, 5)).toEqual([])
  })

  // "Show a bar chart of the deposit APY for every Earn market" was cut to the best 10 and left out all six stablecoins.
  describe("a question for every Earn market", () => {
    const stables = ["USDC", "DAI", "USDT", "USDe", "USDS", "GHO"]
    const others = ["LINK", "AAVE", "UNI", "wstETH", "cbETH", "rETH", "WETH", "WBTC", "cbBTC", "tBTC"]
    const earn = [
      ...others.map((symbol, i) => ({ scope: "lend", slug: `sepolia-earn-${symbol.toLowerCase()}`, symbol, supplyApyPct: 2.41 - i / 100 })),
      ...stables.map((symbol, i) => ({ scope: "lend", slug: `sepolia-forex-${symbol.toLowerCase()}`, symbol, supplyApyPct: i === 5 ? 0 : 0.6 - i / 100 })),
    ]
    const spokes = others.map((symbol) => ({ scope: "asset", slug: `spoke-${symbol.toLowerCase()}`, symbol, supplyApyPct: 3, borrowAprPct: 5 }))
    const terms = ["bar", "chart", "deposit", "apy", "every", "earn"]

    test("lists every Earn row, the stablecoins too, past the limit", () => {
      const picked = marketsForQuestion([...spokes, ...earn], terms, { borrow: false, yield: true, every: true }, 10)
      expect(picked.map((row) => row.symbol).sort()).toEqual([...stables, ...others].sort())
    })

    test("never lets a word of the question pick rows by their slug", () => {
      const picked = marketsForQuestion(earn, terms, { borrow: false, yield: true, every: true }, 5)
      expect(picked).toHaveLength(16)
    })

    test("a tab's own page rows answer with every Earn row too", () => {
      const pageRows = [
        ...[...stables, ...others].map((name, i) => ({ kind: "earn" as const, name, slug: `earn-${i}`, supplyApyPct: 2 + i / 100, riskPremiumPct: 0.4 })),
        { kind: "borrow" as const, name: "GHO", slug: "gho-a", spoke: "Uniswap v4 Stable", borrowApyPct: 5 },
      ]
      const answer = pageMarketsAnswer(pageRows, "Show a bar chart of the deposit APY for every Earn market")
      expect(answer.markets.map((row) => row.name).sort()).toEqual([...stables, ...others].sort())
    })

    test("a best-rate question still lists only the best, of the Earn rows", () => {
      const picked = marketsForQuestion([...spokes, ...earn], ["best", "deposit", "apy"], { borrow: false, yield: true }, 3)
      expect(picked.map((row) => row.slug)).toEqual(["sepolia-earn-link", "sepolia-earn-aave", "sepolia-earn-uni"])
    })
  })

  // A Sepolia guest sends no page rows: "Show me the Avana market list" was answered with no list.
  test("lists every market for a question that asks for the markets and names none", () => {
    const picked = marketsForQuestion(rows, ["avana", "list"], { borrow: false, yield: false, list: true }, 5)
    expect(picked.map((row) => row.slug)).toEqual(rows.map((row) => row.slug))
  })
})

// The same risk premium question gave the Spoke card on Sandbox and the model's own table on Sepolia, whose guest sends no page rows.
describe("a chain turn's Borrow rows with no page rows", () => {
  const chainId = 11155111
  const world = {
    content: [
      { scope: "spoke", chainId, key: "0xaaa", name: "Uniswap v3 Correlated ETH" },
      { scope: "spoke", chainId, key: "0xbbb", name: "Uniswap v4 Loop Stable" },
    ],
  } as unknown as Parameters<typeof chainBorrowRows>[0]
  const rows = [
    { scope: "asset", slug: "gho-a", symbol: "GHO", chainId, spokeId: "0xaaa", borrowAprPct: 5.31, borrowedUsd: 198322, path: "/borrow/sepolia/uniswap-v3-correlated-eth/gho" },
    { scope: "asset", slug: "gho-b", symbol: "GHO", chainId, spokeId: "0xbbb", borrowAprPct: 5.31, borrowedUsd: 191137 },
    { scope: "pool", slug: "pool-1", chainId, spokeId: "0xaaa", premiumBps: 1500 },
    { scope: "pool", slug: "pool-2", chainId, spokeId: "0xaaa", premiumBps: 1800 },
    { scope: "pool", slug: "pool-3", chainId, spokeId: "0xbbb", premiumBps: 1500 },
    { scope: "lend", slug: "lend-gho", symbol: "GHO", chainId, supplyApyPct: 2.93 },
  ]

  test("are the Borrow list's Spoke rows: APY, the premium beside it, named by Spoke", () => {
    expect(chainBorrowRows(world, rows)).toEqual([
      {
        kind: "borrow",
        name: "GHO",
        slug: "gho-a",
        spoke: "Uniswap v3 Correlated ETH",
        path: "/borrow/sepolia/uniswap-v3-correlated-eth/gho",
        borrowApyPct: 5.45,
        riskPremiumMinPct: expect.any(Number),
        riskPremiumMaxPct: expect.any(Number),
        borrowedUsd: 198322,
      },
      { kind: "borrow", name: "GHO", slug: "gho-b", spoke: "Uniswap v4 Dynamic Stable", borrowApyPct: 5.45, riskPremiumPct: expect.any(Number), borrowedUsd: 191137 },
    ])
  })

  test("answer as page rows do, every Spoke a row with its premium", () => {
    const answer = pageMarketsAnswer(chainBorrowRows(world, rows), "What is the risk premium to borrow GHO?")
    expect(answer).toMatchObject({ pageRows: true, dataSource: "onchain" })
    expect(answer.markets.map((row) => [row.kind, row.venueLabel])).toEqual([
      ["borrow", "Uniswap v3 Correlated ETH"],
      ["borrow", "Uniswap v4 Dynamic Stable"],
    ])
    expect(answer.note.join(" ")).toMatch(/They ask for the borrow risk premium, and it is here: GHO on Uniswap v3 Correlated ETH \+\d/)
  })

  test.each(["What is the risk premium to borrow GHO?", "Cheapest place to borrow USDC?", "Which Spoke has the lowest risk premium?", "¿Cuál es la prima de riesgo para pedir prestado GHO?"])(
    "read for %s",
    (question) => expect(asksBorrowRows(question)).toBe(true),
  )

  test.each(["Best Earn rate for GHO", "Max LTV to borrow against WETH/USDC", "Best loop for stablecoins", "Umbrella APY"])(
    "left to the market search for %s",
    (question) => expect(asksBorrowRows(question)).toBe(false),
  )
})

describe("routing a request for the market list", () => {
  test.each(["Show me the Avana market list", "What markets does Avana have?", "List all markets", "Which markets are on Avana?"])(
    "searches the markets: %s",
    (question) => {
      expect(routeAskAITurn(question)).toMatchObject({ intent: "market", tools: ["search_markets"] })
    },
  )

  test.each(["What are markets?", "How do markets work on Avana?"])("still explains: %s", (question) => {
    expect(routeAskAITurn(question).tools).not.toEqual(["search_markets"])
  })
})

describe("routing a question about which tokens can be borrowed", () => {
  test.each([
    "Which tokens can I borrow on Avana, and which LP venues have the most available?",
    "Which tokens can I borrow?",
    "What can I borrow on Avana?",
    "What assets are available to borrow?",
    "¿Qué tokens puedo pedir prestados?",
  ])("lists the Borrow markets, never the asker's own limit: %s", (question) => {
    expect(routeAskAITurn(question)).toMatchObject({ intent: "market", tools: ["search_markets"] })
  })

  test.each(["What can I borrow against my LP?", "How much can I borrow?", "Can I borrow 500 GHO?"])(
    "still reads the asker's own limit: %s",
    (question) => {
      expect(routeAskAITurn(question).tools).toContain("read_borrow_capacity")
    },
  )
})

// "Show me the LP venues on Avana with how much is available and pledged in each" was answered with the asker's own Borrow positions.
describe("a question about the LP venues themselves", () => {
  const chainId = 11155111
  const world = {
    content: [
      { scope: "spoke", chainId, key: "0xaaa", name: "Uniswap v4 Stable LPs" },
      { scope: "spoke", chainId, key: "0xbbb", name: "Uniswap v3 Blue-Chip" },
    ],
  } as unknown as Parameters<typeof chainLpVenueRows>[0]
  const rows = [
    { scope: "pool", slug: "pool-1", name: "USDC / USDT", chainId, spokeId: "0xaaa", tvlUsd: 3_000_000, availableUsd: 1_200_000, path: "/borrow/sepolia/uniswap-v4-stable/usdc-usdt" },
    { scope: "pool", slug: "pool-2", name: "GHO / USDC", chainId, spokeId: "0xaaa", tvlUsd: 2_370_000, availableUsd: 900_000 },
    { scope: "pool", slug: "pool-3", name: "WETH / WBTC", chainId, spokeId: "0xbbb", tvlUsd: 1_000_000, availableUsd: 400_000 },
    { scope: "asset", slug: "gho-a", symbol: "GHO", chainId, spokeId: "0xaaa" },
    { scope: "lend", slug: "lend-gho", symbol: "GHO", chainId },
  ]

  test.each([
    "Show me the LP venues on Avana with how much is available and pledged in each",
    "Which LP venues have the most pledged?",
    "List the venues for LPs and what is pledged in each",
  ])("searches the markets: %s", (question) => {
    expect(asksLpVenues(question)).toBe(true)
    expect(routeAskAITurn(question)).toMatchObject({ intent: "market", tools: ["search_markets"] })
  })

  test("a question about the asker's own venues is not one", () => {
    expect(asksLpVenues("Which venues are my LPs pledged in?")).toBe(false)
  })

  test("are every LP market on its venue, with what it has left to lend and the LP pledged there", () => {
    expect(chainLpVenueRows(world, rows)).toEqual([
      { kind: "borrow", name: "USDC / USDT", slug: "pool-1", spoke: "Uniswap v4 Stable", collateral: "USDC / USDT", path: "/borrow/sepolia/uniswap-v4-stable/usdc-usdt", pledgedUsd: 3_000_000, availableUsd: 1_200_000 },
      { kind: "borrow", name: "GHO / USDC", slug: "pool-2", spoke: "Uniswap v4 Stable", collateral: "GHO / USDC", pledgedUsd: 2_370_000, availableUsd: 900_000 },
      { kind: "borrow", name: "WETH / WBTC", slug: "pool-3", spoke: "Uniswap v3 Blue-Chip", collateral: "WETH / WBTC", pledgedUsd: 1_000_000, availableUsd: 400_000 },
    ])
  })

  test("answer lists each venue as the app's venue table reads it, never the asker's positions", () => {
    const answer = lpVenuesAnswer(chainLpVenueRows(world, rows), ["GHO"])
    expect(answer).toMatchObject({ pageRows: true, dataSource: "onchain" })
    expect(answer.markets.map((row) => [row.venueLabel, row.availableUsd, row.pledgedUsd])).toEqual([
      ["Uniswap v4 Stable · USDC / USDT", 1_200_000, 3_000_000],
      ["Uniswap v4 Stable · GHO / USDC", 900_000, 2_370_000],
      ["Uniswap v3 Blue-Chip · WETH / WBTC", 400_000, 1_000_000],
    ])
    expect(holdsLpVenues(answer)).toBe(true)
    const note = answer.note.join(" ")
    expect(note).toMatch(/never the user's own positions/)
    expect(note).toMatch(/Total Pledged/)
    expect(note).toMatch(/The tokens the Borrow markets lend: GHO\./)
  })
})

// "Best APY on USDC" gave Earn's 2.42% +0.55% and left out Umbrella USDC at 10.04%.
describe("where a token earns most", () => {
  const rows = [
    { kind: "earn" as const, name: "USDC", slug: "usdc", supplyApyPct: 2.42, riskPremiumPct: 0.55 },
    { kind: "earn" as const, name: "GHO", slug: "gho", supplyApyPct: 3.1 },
    { kind: "umbrella" as const, name: "USDC", slug: "umbrella-usdc", supplyApyPct: 10.04 },
    { kind: "umbrella" as const, name: "GHO", slug: "umbrella-gho", supplyApyPct: 7.5 },
  ]

  test("ranks Umbrella's APY beside the Earn rows, in any language", () => {
    for (const question of ["Best APY on USDC", "Where does USDC earn the most?", "Meilleur rendement pour l'USDC ?"]) {
      const note = pageMarketsAnswer(rows, question).note.join(" ")
      expect(note, question).toMatch(/Umbrella is another place to earn/)
      expect(note, question).toContain("USDC 10.04%")
      expect(note, question).not.toContain("GHO 7.50%")
    }
  })

  test("leaves Umbrella out of a borrow question", () => {
    expect(asksWhereToEarn("What is the best APY to borrow USDC at?")).toBe(false)
    expect(asksWhereToEarn("Best APY on USDC")).toBe(true)
    expect(pageMarketsAnswer(rows, "cheapest place to borrow USDC").note.join(" ")).not.toMatch(/another place to earn/)
  })
})
