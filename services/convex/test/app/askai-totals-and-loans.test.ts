// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// What Ask AI answers from: the Earn page's totals, rates ranked by what a market pays in all, the LPs a Spoke takes, the
// asker's own loans, and Umbrella's rates apart from Earn's.
import { describe, expect, it } from "vitest"
import { compactMarketContext, compactPortfolioContext } from "../../convex/askAIAgent"
import { routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import { ungroundedNumbers } from "../../convex/lib/askAI/grounding"
import {
  asksOwnLoans,
  asksUmbrellaRates,
  pageMarketsAnswer,
  portfolioForQuestion,
  sandboxMarkets,
  sandboxPortfolio,
  standingContext,
  type SandboxSnapshot,
} from "../../convex/lib/askAI/sandboxSnapshot"

type Row = NonNullable<SandboxSnapshot["markets"]>[number]
const earn = (name: string, supplyApyPct: number, riskPremiumPct: number, rest: Partial<Row> = {}): Row => ({ kind: "earn", name, slug: name.toLowerCase(), supplyApyPct, riskPremiumPct, ...rest })

const BASE: SandboxSnapshot = {
  asOf: 1, netValueUsd: 50_000, walletUsd: 1_000, suppliedUsd: 6_000, borrowedUsd: 21_000, availableToBorrowUsd: 0,
  wallet: [{ symbol: "USDC", amount: 1_000, valueUsd: 1_000 }],
  lend: [{ symbol: "USDC", amount: 6_000, valueUsd: 6_000, apyPct: 3.63 }],
  borrow: [{ venue: "Curve Stable", marketId: "m1", pair: "USDC / USDT", collateralUsd: 4_000, debtUsd: 1_000, availableUsd: 500, healthFactor: 2, debts: [{ symbol: "GHO", usd: 1_000, borrowApyPct: 5.02, riskPremiumPct: 0.62 }] }],
  loops: [{ pair: "Smart Loop · ETH / GHO", collateralUsd: 30_000, debtUsd: 20_000, debtSymbol: "GHO", healthFactor: 1.4, marketId: "l1", borrowApyPct: 5.02, riskPremiumPct: 1.3, spoke: "Uniswap v4 Loop Smart" }],
}

describe("Earn totals", () => {
  const totals = { listCount: 16, listSuppliedUsd: 63_430_000, listBorrowedUsd: 41_000_000 }
  const eight = Array.from({ length: 8 }, (_, i) => earn(`T${i}`, 2, 0.5, { suppliedUsd: 1_000_000, ...totals }))

  it("gives the whole list's totals and count, whatever rows came", () => {
    const { note } = compactMarketContext(pageMarketsAnswer(eight, "total deposits in Earn?")) as { note: string[] }
    expect(String(note)).toContain("16 markets, $63,430,000 deposited and $41,000,000 borrowed")
    expect(String(note)).toContain("there are 16 Earn")
    expect(String(note)).toMatch(/never add up the listed rows/)
    // Each entry fits what the model is sent of one string.
    expect(note.every((line) => line.length <= 1_200)).toBe(true)
  })

  it("gives no total for rows that may be a part of the list", () => {
    const part = eight.map(({ listCount: _c, listSuppliedUsd: _s, listBorrowedUsd: _b, ...row }) => row)
    expect(String(pageMarketsAnswer(part, "total deposits in Earn?").note)).toMatch(/never state a total or a count for Earn/)
  })
})

describe("the Borrow page's Collateral pledged", () => {
  const borrow = (name: string, rest: Partial<Row> = {}): Row => ({ kind: "borrow", name, slug: `a:${name.toLowerCase()}`, spoke: "Uniswap v4", borrowApyPct: 4, listSuppliedUsd: 40_130_000, ...rest })

  it("gives the header's total, never a sum of the rows", () => {
    const rows = [borrow("USDC", { collateral: "USDC / USDT", pledgedUsd: 1_000_000 }), borrow("GHO")]
    const { note } = compactMarketContext(pageMarketsAnswer(rows, "What is the total collateral pledged?")) as { note: string[] }
    expect(String(note)).toContain("$40,130,000 of collateral pledged")
    expect(String(note)).toMatch(/never add up the rows' pledgedUsd/)
    expect(note.every((line) => line.length <= 1_200)).toBe(true)
    expect(standingContext({ ...BASE, markets: rows }).borrowTotals).toContain("$40,130,000 of collateral pledged")
  })

  it("is left out when the rows carry no total", () => {
    const rows = [borrow("USDC", { listSuppliedUsd: undefined })]
    expect(String(pageMarketsAnswer(rows, "What is the total collateral pledged?").note)).not.toMatch(/collateral pledged/)
    expect(standingContext({ ...BASE, markets: rows })).not.toHaveProperty("borrowTotals")
  })

  it("is asked of the markets, and the asker's own of their position", () => {
    for (const ask of ["What's the weather, and what is the total collateral pledged?", "how much collateral is pledged on Borrow?"])
      expect(routeAskAITurn(ask).tools).toEqual(["search_markets"])
    expect(routeAskAITurn("what is my total collateral pledged?").tools).not.toEqual(["search_markets"])
  })
})

describe("the best Earn rate", () => {
  it("ranks by the base APY and the premium together, and states each as the Earn page does", () => {
    const answer = pageMarketsAnswer([earn("USDC", 2.42, 0.55), earn("AAVE", 2.41, 0.98)], "best deposit APY")
    expect(answer.markets.map((row) => row.name)).toEqual(["AAVE", "USDC"])
    expect(String(answer.note)).toContain("AAVE 2.41% +0.98%, USDC 2.42% +0.55%")
    expect(String(answer.note)).not.toContain("3.39%")
  })
})

describe("borrow questions", () => {
  it.each([
    "what's the cheapest thing I can borrow here and what LP do I need?",
    "¿Qué es lo más barato para pedir prestado?",
    "GHO borrow rate and max collateral on Curve Stable",
    "Quel est le taux d'emprunt GHO et le collatéral max sur Curve Stable ?",
  ])("reads Avana's markets: %s", (question) => {
    expect(routeAskAITurn(question)).toMatchObject({ tools: ["search_markets"], intent: "market" })
  })

  it("leaves a DEX pool question and the wallet's own capacity where they were", () => {
    expect(routeAskAITurn("Curve pool volume and TVL").intent).toBe("pool")
    expect(routeAskAITurn("How much can I borrow?").tools).toEqual(["read_borrow_capacity"])
  })

  it("names the LPs each Spoke takes", () => {
    const rows: Row[] = [{ kind: "borrow", name: "WETH", slug: "a:weth", spoke: "Uniswap v4", borrowApyPct: 1.94, collaterals: ["WETH / cbBTC (Max LTV 77.5%)"] }]
    expect(String(pageMarketsAnswer(rows, "cheapest thing I can borrow and what LP do I need?").note)).toContain("Uniswap v4: WETH / cbBTC (Max LTV 77.5%)")
  })

  it("carries the named LP's own rates with every question, in either token order", () => {
    const markets: Row[] = [{ kind: "borrow", name: "USDC", slug: "a:usdc", spoke: "Aerodrome", collateral: "WETH / cbBTC", borrowApyPct: 4.8, riskPremiumPct: 1.48, maxLtvPct: 77.5 }]
    expect(sandboxMarkets({ ...BASE, markets }, "max USDC against my cbBTC/ETH LP")!.markets).toHaveLength(1)
    expect(standingContext({ ...BASE, markets }).lpBorrowRates).toEqual([{ lp: "WETH / cbBTC", spoke: "Aerodrome", borrow: "USDC", borrowApyPct: 4.8, riskPremiumPct: 1.48, maxLtvPct: 77.5 }])
  })
})

describe("the asker's own loans", () => {
  it.each(["list my loans with their rates", "just my loans: what token, how much, what rate, which spoke"])("lists the loans alone, loops' debts too: %s", (question) => {
    expect(asksOwnLoans(question)).toBe(true)
    expect(routeAskAITurn(question).tools).toEqual(["read_portfolio"])
    const context = compactPortfolioContext(portfolioForQuestion(sandboxPortfolio(BASE), question)) as Record<string, unknown[]>
    expect(context.borrow).toEqual([expect.objectContaining({ symbol: "GHO", state: "debt", venue: "Curve Stable", borrowApyPct: 5.02, riskPremiumPct: 0.62 })])
    expect(context.loops).toEqual([expect.objectContaining({ debtSymbol: "GHO", borrowApyPct: 5.02, riskPremiumPct: 1.3, spoke: "Uniswap v4 Loop Smart" })])
    expect([context.lend, context.liquid, context.umbrella]).toEqual([[], [], []])
  })

  it("still reads the markets when the loan is compared with them", () => {
    expect(asksOwnLoans("show my loans and a cheaper place to borrow")).toBe(false)
    expect(asksOwnLoans("which borrow rate is lowest?")).toBe(false)
    expect(asksOwnLoans("Quel taux je paie sur mes emprunts ?")).toBe(true)
    expect(asksOwnLoans("¿Cuánto puedo pedir prestado con mi garantía?")).toBe(false)
  })
})

describe("Umbrella rates", () => {
  const question = "Umbrella APY on sepolia for each token?"
  it("never lists Earn rates for them", () => {
    const answer = pageMarketsAnswer([earn("USDC", 2.42, 0.55)], question)
    expect(answer.markets).toEqual([])
    expect(String(answer.note)).toMatch(/Umbrella page/)
    expect(String(answer.note)).toMatch(/never offer a follow-up/)
    expect(asksUmbrellaRates("Umbrella or Earn APY for USDC?")).toBe(false)
  })
  it("gives the reserves' own APYs when the tab sent them", () => {
    const shot = { ...BASE, markets: [earn("USDC", 2.42, 0.55)], umbrellaReserves: [{ symbol: "GHO", apyPct: 6.61 }] }
    expect(sandboxMarkets(shot, question)).toMatchObject({ markets: [], note: [expect.stringContaining("GHO 6.61%")] })
  })
})

describe("comparing tokens in a product", () => {
  it("reads the Earn rates, and keeps the chart for prices", () => {
    expect(routeAskAITurn("compare USDC, USDT and GHO in Earn").tools).toEqual(["search_markets"])
    expect(routeAskAITurn("compare WBTC and cbBTC").tools).toEqual(["price_chart"])
  })
})

describe("the app's own health limits", () => {
  it("are never flagged, and any other health factor still is", () => {
    expect(ungroundedNumbers("Max keeps your health factor at 1.10; at 1.00 you can be liquidated.", {})).toEqual([])
    expect(ungroundedNumbers("Your health factor is 1.37.", {})).toEqual(["1.37"])
  })
})

describe("a product's totals", () => {
  it("read the markets, and the asker's own totals their position", () => {
    for (const ask of ["What are the total deposits in Earn?", "how much is deposited in Earn overall?", "how many markets does Earn have?"])
      expect(routeAskAITurn(ask).tools).toEqual(["search_markets"])
    expect(routeAskAITurn("what are my total deposits in Earn?").tools).not.toEqual(["search_markets"])
  })
})

describe("the figure check", () => {
  it("takes a question with thousands of numbers without the memory or the time of every pair", () => {
    const numbers = Array.from({ length: 5_000 }, (_, i) => 1_000 + 7 * i).join(" ")
    const start = Date.now()
    expect(ungroundedNumbers("The total is $12,300,001.37.", {}, `Add these: ${numbers}`)).toEqual(["$12,300,001.37"])
    expect(Date.now() - start).toBeLessThan(2_000)
  })
})
