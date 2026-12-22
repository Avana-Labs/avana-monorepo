// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Ask AI answers from what the turn read and from nothing else. A known wallet, the questions people ask about it, the
// read each one gets, a right answer that passes the check and a made-up figure that does not.
import { describe, expect, it } from "vitest"
import { compactPortfolioContext, unverifiedAnswerFigures } from "../../convex/askAIAgent"
import { routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import { numbersIn, ungroundedNumbers } from "../../convex/lib/askAI/grounding"
import {
  sandboxBorrowCapacity,
  sandboxPortfolio,
  sandboxPositionRisk,
  type SandboxSnapshot,
} from "../../convex/lib/askAI/sandboxSnapshot"

/** One pledged LP with a GHO debt, one open loop, three LPs not pledged, a GHO supply and a 100 GHO Umbrella stake. */
const wallet: SandboxSnapshot = {
  asOf: 1_797_900_000_000,
  source: "wallet",
  netValueUsd: 223_852.57,
  walletUsd: 214_059,
  suppliedUsd: 688.11,
  borrowedUsd: 2_028.98,
  availableToBorrowUsd: 1_177.22,
  lowestHealthFactor: 1.8,
  wallet: [{ symbol: "ETH", amount: 3.7457, valueUsd: 11_230.4 }],
  lend: [{ symbol: "GHO", amount: 688.11, valueUsd: 688.11, apyPct: 7.56 }],
  umbrella: [{ symbol: "GHO", amount: 100, valueUsd: 99.96, inCooldown: true }],
  borrow: [
    {
      venue: "Uniswap v3",
      marketId: "sepolia-market-1-4",
      pair: "DAI / USDT",
      collateralUsd: 1_500,
      debtUsd: 49.98,
      availableUsd: 1_177.22,
      healthFactor: 27.01,
      debts: [{ symbol: "GHO", assetId: "sepolia-market-1-4:gho", usd: 49.98, aprPct: 3.01 }],
    },
  ],
  loops: [{ pair: "Stable Loop · USDC / USDT", collateralUsd: 3_959, debtUsd: 1_979, debtSymbol: "USDC", leverage: 2, healthFactor: 1.8, marketId: "sepolia-market-3-103--usdc" }],
  walletLps: [
    { pair: "USDC / DAI", venue: "Uniswap v4 Stable", marketId: "sepolia-market-3-7", valueUsd: 1_955.4, canBorrowUsd: 1_599.87 },
    { pair: "USDC / USDT", venue: "Uniswap v4 Stable", marketId: "sepolia-market-3-1", valueUsd: 1_979.715, canBorrowUsd: 1_619.76 },
    { pair: "USDC / WETH", venue: "Uniswap v3", marketId: "sepolia-market-1-9", valueUsd: 1_500, canBorrowUsd: 1_090.9 },
  ],
}

const portfolio = () => compactPortfolioContext(sandboxPortfolio(wallet))
const READS = {
  read_portfolio: portfolio,
  read_borrow_capacity: () => sandboxBorrowCapacity(wallet),
  read_position_risk: () => sandboxPositionRisk(wallet),
} as const

/** question, the read it is sent to, an answer written from that read, and the same answer with one figure made up. */
const CASES: Array<[string, keyof typeof READS, string, string, string]> = [
  [
    "What positions do I have open right now?",
    "read_portfolio",
    "You have 688.11 GHO supplied ($688.11), a DAI / USDT LP pledged as $1,500 of collateral with $49.98 of GHO owed, one loop on USDC / USDT with $3,959 of collateral and $1,979 of USDC debt at 2x, and 100 GHO staked in Umbrella ($99.96, in cooldown).",
    "You have 688.11 GHO supplied ($688.11 at 9.2% APY) and a DAI / USDT LP pledged as $1,500 of collateral.",
    "9.2%",
  ],
  [
    "Do I have a loop open?",
    "read_portfolio",
    "Yes. One loop is open on USDC / USDT: $3,959 of collateral against $1,979 of USDC debt, 2x leverage, health factor 1.80.",
    "Yes. One loop is open on USDC / USDT: $3,959 of collateral against $2,450 of USDC debt.",
    "$2,450",
  ],
  [
    "Which LPs can I pledge?",
    "read_portfolio",
    "Three LPs in your wallet are not pledged: USDC / USDT worth $1,979.71 (lets you borrow $1,619.76), USDC / DAI worth $1,955.40 ($1,599.87) and USDC / WETH worth $1,500 ($1,090.90).",
    "Three LPs in your wallet are not pledged: USDC / USDT worth $1,979.71 and WBTC / USDC worth $8,120.55.",
    "$8,120.55",
  ],
  [
    "Do I have anything staked in Umbrella?",
    "read_portfolio",
    "Yes: 100 GHO, worth $99.96, staked in Umbrella and in cooldown.",
    "Yes: 100 GHO, worth $249.90, staked in Umbrella.",
    "$249.90",
  ],
  [
    "What is my net value?",
    "read_portfolio",
    "Your net value is $223,852.57. About $223.9K in all, of which $688.11 is supplied and $99.96 is staked.",
    "Your net value is $224,100.00.",
    "$224,100.00",
  ],
  [
    "How much can I borrow?",
    "read_borrow_capacity",
    "You can borrow $1,177.22 now. Pledging your three other LPs would add up to $4,310.53: $1,619.76, $1,599.87 and $1,090.90.",
    "You can borrow $1,177.22 now, and up to $12,000 if you pledge everything.",
    "$12,000",
  ],
  [
    "Am I going to get liquidated?",
    "read_position_risk",
    "Not soon. Your lowest health factor is 1.80, on the USDC / USDT loop; the DAI / USDT account is at 27.01 with $49.98 owed against $1,500.",
    "Your lowest health factor is 4.62, on the USDC / USDT loop.",
    "4.62",
  ],
]

describe("Ask AI on a known wallet", () => {
  it.each(CASES)("%s", (question, tool, right, wrong, madeUp) => {
    expect(routeAskAITurn(question).tools).toContain(tool)
    const read = READS[tool]()
    expect(ungroundedNumbers(right, read, question)).toEqual([])
    expect(ungroundedNumbers(wrong, read, question)).toEqual([madeUp])
  })

  it("has no figure to give while a part is still loading or no wallet is connected, and any it gave is caught", () => {
    const { walletLps: _walletLps, ...loading } = { ...wallet, notReadYet: ["wallet LPs"] }
    const waiting = compactPortfolioContext(sandboxPortfolio(loading))
    expect(ungroundedNumbers("Your LPs are still loading, so I cannot list them yet.", waiting)).toEqual([])
    expect(ungroundedNumbers("You hold a USDC / USDT LP worth $1,979.71.", waiting)).toEqual(["$1,979.71"])
    const guest = { walletRequired: true, message: "Connect a wallet to see your positions." }
    expect(ungroundedNumbers("Connect a wallet and I can read your positions.", guest)).toEqual([])
    expect(ungroundedNumbers("Your net value is $12,400.", guest)).toEqual(["$12,400"])
  })
})

describe("the check a finished answer gets", () => {
  const wrong = "Your net value is $224,100.00, up 9.2% on $41,000, $42,000, $43,000, $44,000, $45,000 and $46,000."

  it("keeps the made-up figures with the answer, six at most", () => {
    expect(unverifiedAnswerFigures(wrong, "What is my net value?", { read: [portfolio()], tools: ["read_portfolio"] })).toEqual(["$224,100.00", "9.2%", "$41,000", "$42,000", "$43,000", "$44,000"])
    expect(unverifiedAnswerFigures("Your net value is $223,852.57.", "What is my net value?", { read: [undefined, portfolio(), []], tools: ["read_portfolio"] })).toEqual([])
  })

  it("accepts Avana's own stated figures, and checks nothing when the turn read no data or searched the web", () => {
    expect(unverifiedAnswerFigures("Each 100 AVA takes 0.2 bps off for 30 days.", "how do I redeem", { read: [{ text: "Each 100 AVA takes 0.2 bps off your fees for 30 days." }], tools: ["search_avana_knowledge"] })).toEqual([])
    expect(unverifiedAnswerFigures(wrong, "hi", { read: [undefined, undefined, undefined, []], tools: [] })).toEqual([])
    expect(unverifiedAnswerFigures(wrong, "news", { read: [portfolio()], tools: ["read_portfolio", "web_search"] })).toEqual([])
  })
})

describe("the check on an answer's figures", () => {
  const read = { netValueUsd: 216_296.77, apy: 0.0756, feeBps: 10, leverage: 2.4, text: "Uniswap v3 · 0.05% pool, 30 days", rows: [{ usd: 1_500 }, { usd: 688.11 }] }

  it("reads figures as written, and leaves dates, times, list numbers and names alone", () => {
    expect(numbersIn("1. On Jan 20, 2027 at 5:53 PM your v3 LP held $1,979.71, 7.56% and 2x; USDC2 and 0xabc12 are names.").map((n) => n.text)).toEqual(["$1,979.71", "7.56%", "2x"])
    expect(numbersIn("$216.3K")[0]).toMatchObject({ value: 216_300, unit: 100, kind: "usd" })
  })

  it.each([
    ["rounded", "About $216.3K, or $216,297."],
    ["a ratio shown as a percent", "It earns 7.56% a year."],
    ["a fee in its other unit", "The fee is 10 bps (0.10%)."],
    ["a figure inside a text it read", "The 0.05% pool, over 30 days."],
    ["a total and a gap of two rows", "Together $2,188.11; the gap is $811.89."],
    ["the question's own number", "Borrowing 250 USDC keeps you safe."],
    ["counts", "You have 2 positions and 3 LPs."],
  ])("accepts %s", (_what, answer) => {
    expect(ungroundedNumbers(answer, read, "can I borrow 250 USDC")).toEqual([])
  })

  it.each([
    ["a different total", "Your net value is $218,000.", "$218,000"],
    ["a rate nothing gave", "It earns 12.4% a year.", "12.4%"],
    ["a multiple nothing gave", "Your leverage is 3.1x.", "3.1x"],
    ["a token amount nothing gave", "You hold 42.5 ETH.", "42.5"],
  ])("catches %s", (_what, answer, madeUp) => {
    expect(ungroundedNumbers(answer, read)).toEqual([madeUp])
  })
})
