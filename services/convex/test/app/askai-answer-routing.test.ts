// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Three questions asked on the live site, each answered wrong.

import { describe, expect, test } from "vitest"
import { isPledgeRequest, routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import { borrowAsk, pledgeAnswer, type UnpledgedLp } from "../../convex/lib/askAI/pledge"
import { pickerAnswerOf } from "../../convex/askAIAgent"

const lps: UnpledgedLp[] = [
  { pair: "weETH / ETH", venue: "Uniswap v3", marketId: "m-weeth-eth", valueUsd: 9_000, canBorrowIfPledgedUsd: 6_000 },
  { pair: "USDC / DAI", venue: "Uniswap v3", marketId: "m-usdc-dai", valueUsd: 2_000, canBorrowIfPledgedUsd: 1_500 },
  { pair: "USDC / WETH", venue: "Uniswap v4", marketId: "m-usdc-weth", valueUsd: 500, canBorrowIfPledgedUsd: 300 },
]

describe("a live rate question", () => {
  // It said the rate "isn't included in the available market data": the "what is" sent it to the docs.
  test.each([
    "What is the best borrow rate right now, and how does Loop work?",
    "What is the best borrow rate?",
    "what's the highest supply APY today",
    "What are rates right now?",
  ])("reads the markets: %s", (question) => {
    const route = routeAskAITurn(question)
    expect(route.intent).toBe("market")
    expect(route.tools).toEqual(["search_markets"])
  })

  test.each(["What is APY?", "Explain how the borrow rate works", "How does Loop work?"])(
    "leaves an explanation on the docs: %s",
    (question) => {
      expect(routeAskAITurn(question).tools).toEqual(["search_avana_knowledge"])
    },
  )
})

describe("a question that lists what the wallet holds", () => {
  // Routed to a borrow simulation, it never read the portfolio and said the wallet had no Umbrella stakes.
  test("reads the portfolio, even when it goes on to ask about borrowing", () => {
    const route = routeAskAITurn("Which LPs and stakes do I hold, and can I borrow 100 GHO against one of my LPs here in chat?")
    expect(route.intent).toBe("position")
    expect(route.tools).toEqual(["read_portfolio"])
  })
})

describe("borrowing against a named LP", () => {
  // The card opened on weETH/ETH: the model had no list of the wallet's LPs to pick from.
  test("is a pledge request, so the LP is found before the model runs", () => {
    expect(isPledgeRequest("Borrow 100 GHO against my USDC/DAI LP")).toBe(true)
    expect(isPledgeRequest("Can you borrow $50 of USDC against one of my LPs")).toBe(true)
    expect(isPledgeRequest("How much can I borrow against my LP?")).toBe(false)
    expect(isPledgeRequest("Borrow 100 GHO")).toBe(false)
  })

  test("opens the Borrow card on that LP, with the token and amount asked for", () => {
    const answer = pledgeAnswer("Borrow 100 GHO against my USDC/DAI LP", lps)
    expect(answer.kind).toBe("card")
    if (answer.kind !== "card") return
    expect(answer.lp.pair).toBe("USDC / DAI")
    expect(answer.proposal).toMatchObject({ product: "borrow", kind: "borrow", marketId: "m-usdc-dai", assetId: "gho", amount: "100", label: "USDC / DAI" })
  })

  test("reads the LP before the borrow in 'pledge … and borrow …'", () => {
    const answer = pledgeAnswer("Pledge my USDC/WETH LP and borrow 1,250.5 usdc", lps)
    expect(answer.kind === "card" && answer.proposal).toMatchObject({ kind: "borrow", marketId: "m-usdc-weth", assetId: "usdc", amount: "1250.5" })
  })

  test("uses the largest LP when the request names none", () => {
    const answer = pledgeAnswer("Borrow 100 GHO against one of my LPs", lps)
    expect(answer.kind === "card" && answer.proposal.marketId).toBe("m-weeth-eth")
  })

  test("'my safest LP' is the highest Max LTV, then the lowest premium, not the biggest", () => {
    const held: UnpledgedLp[] = [
      { pair: "TRUMP / USDC", venue: "Aerodrome", marketId: "m-trump-usdc", valueUsd: 11_235.87, maxLtvPct: 40, riskPremiumBps: 250 },
      { pair: "USDC / USDT", venue: "Uniswap v3", marketId: "m-usdc-usdt", valueUsd: 2_000, maxLtvPct: 87, riskPremiumBps: 30 },
      { pair: "USDC / DAI", venue: "Curve", marketId: "m-usdc-dai", valueUsd: 1_500, maxLtvPct: 87, riskPremiumBps: 20 },
      { pair: "WETH / USDC", venue: "Uniswap v3", marketId: "m-weth-usdc", valueUsd: 5_000, maxLtvPct: 76.5, riskPremiumBps: 60 },
    ]
    const answer = pledgeAnswer("Borrow 500 USDC against my safest LP", held)
    expect(answer.kind === "card" && answer.proposal).toMatchObject({ kind: "borrow", marketId: "m-usdc-dai", assetId: "usdc", amount: "500", label: "USDC / DAI" })
    expect(pledgeAnswer("Borrow 500 USDC against my lowest-risk LP", held)).toMatchObject({ lp: { marketId: "m-usdc-dai" } })
    expect(pledgeAnswer("Borrow 500 USDC against my biggest LP", held)).toMatchObject({ lp: { marketId: "m-trump-usdc" } })
    expect(pledgeAnswer("Borrow 500 USDC against my smallest LP", held)).toMatchObject({ lp: { marketId: "m-usdc-dai" } })
  })

  test("'my safest LP' falls back to what each LP could borrow per dollar when Max LTV is not sent", () => {
    const held: UnpledgedLp[] = [
      { pair: "TRUMP / USDC", venue: "Aerodrome", marketId: "m-trump-usdc", valueUsd: 10_000, canBorrowIfPledgedUsd: 3_600 },
      { pair: "USDC / USDT", venue: "Uniswap v3", marketId: "m-usdc-usdt", valueUsd: 2_000, canBorrowIfPledgedUsd: 1_580 },
    ]
    expect(pledgeAnswer("Borrow 100 USDC against my safest LP", held)).toMatchObject({ lp: { marketId: "m-usdc-usdt" } })
  })

  test("says none when the wallet does not hold the named LP", () => {
    expect(pledgeAnswer("Borrow 100 GHO against my WBTC/USDT LP", lps).kind).toBe("none")
  })

  // "Borrow 250 USDC against my BRETT / WETH LP" pledged the whole WETH / cbBTC LP: only WETH was read from the pair.
  test("reads both sides of a written pair, so another LP with one of its tokens is never picked", () => {
    const held: UnpledgedLp[] = [
      { pair: "WETH / cbBTC", venue: "Uniswap v3", marketId: "m-weth-cbbtc", valueUsd: 10_211, canBorrowIfPledgedUsd: 7_000 },
      { pair: "USDC / DAI", venue: "Uniswap v3", marketId: "m-usdc-dai", valueUsd: 2_000, canBorrowIfPledgedUsd: 1_500 },
    ]
    const pledged = [{ pair: "BRETT / WETH", venue: "Aerodrome", marketId: "m-brett-weth", valueUsd: 1_200, availableUsd: 400 }]
    // Already pledged: the plain Borrow card on its own account.
    expect(pledgeAnswer("Borrow 250 USDC against my BRETT / WETH LP", held, pledged)).toMatchObject({
      kind: "card",
      pledged: true,
      proposal: { product: "borrow", kind: "borrow", marketId: "m-brett-weth", assetId: "usdc", amount: "250" },
    })
    // Neither held nor pledged: no card at all.
    expect(pledgeAnswer("Borrow 250 USDC against my PEPE/WETH LP", held, pledged).kind).toBe("none")
    expect(pledgeAnswer("Pledge my PEPE / WETH LP", held, pledged).kind).toBe("none")
    expect(pledgeAnswer("Borrow 250 USDC against my PEPE LP", held, pledged).kind).toBe("none")
    expect(pledgeAnswer("Pledge my LP", held, pledged)).toMatchObject({ kind: "card", lp: { marketId: "m-weth-cbbtc" } })
    // "ETH" in a written pair is still WETH.
    expect(pledgeAnswer("Borrow 100 GHO against my ETH/cbBTC LP", held, pledged)).toMatchObject({ kind: "card", lp: { marketId: "m-weth-cbbtc" } })
  })

  // The wallet holds a USDC / USDT LP twice: one pledged on Uniswap v3, one unpledged on Uniswap v2.
  test("borrows on the pledged LP of the pair named before pledging another one", () => {
    const held: UnpledgedLp[] = [
      { pair: "USDC / USDT", venue: "Uniswap v2", marketId: "m-usdc-usdt-v2", valueUsd: 989.89, canBorrowIfPledgedUsd: 850 },
      { pair: "WETH / USDC", venue: "Uniswap v3", marketId: "m-weth-usdc", valueUsd: 500, canBorrowIfPledgedUsd: 300 },
    ]
    const pledged = [{ pair: "USDC / USDT", venue: "Uniswap v3", marketId: "m-usdc-usdt-v3", valueUsd: 996.09, availableUsd: 814.99 }]
    for (const question of [
      "Borrow 100 USDC against my pledged USDC/USDT LP",
      "Borrow 100 USDC against my USDC/USDT LP",
      "Borrow 100 USDC against my USDC / USDT Uniswap v3 LP",
      "Borrow 100 USDC against my pledged LP",
    ])
      expect(pledgeAnswer(question, held, pledged), question).toMatchObject({
        kind: "card",
        pledged: true,
        proposal: { kind: "borrow", marketId: "m-usdc-usdt-v3", assetId: "usdc", amount: "100" },
      })
    // Asking to pledge, or naming the unpledged one, still pledges it.
    expect(pledgeAnswer("Pledge my USDC/USDT LP and borrow 100 USDC", held, pledged)).toMatchObject({ proposal: { marketId: "m-usdc-usdt-v2" } })
    expect(pledgeAnswer("Borrow 100 USDC against my unpledged USDC/USDT LP", held, pledged)).toMatchObject({ proposal: { marketId: "m-usdc-usdt-v2" } })
    expect(pledgeAnswer("Borrow 100 USDC against my USDC/USDT Uniswap v2 LP", held, pledged)).toMatchObject({ proposal: { marketId: "m-usdc-usdt-v2" } })
    // Another pair named: its own LP.
    expect(pledgeAnswer("Borrow 100 USDC against my WETH/USDC LP", held, pledged)).toMatchObject({ proposal: { marketId: "m-weth-usdc" } })
  })

  test("still opens the plain Pledge card on a pledge request", () => {
    const answer = pledgeAnswer("pledge my USDC/DAI LP", lps)
    expect(answer.kind === "card" && answer.proposal).toMatchObject({ kind: "supply", marketId: "m-usdc-dai", amount: "2000.00" })
    expect(answer.kind === "card" && "assetId" in answer.proposal).toBe(false)
  })

  test("reads the token and amount to borrow", () => {
    expect(borrowAsk("borrow $50 of USDC against my LP")).toEqual({ assetId: "usdc", amount: "50" })
    expect(borrowAsk("borrow some money against my LP")).toBeNull()
    expect(borrowAsk("borrow 100 dollars")).toBeNull()
  })
})

// "borrow" → BRETT / WETH → "250 USDC" ended in "I can't create the borrow action from this chat right now".
describe("the borrow picker's last step", () => {
  const reply = "What token and amount should I borrow against BRETT / WETH?\n\n```options\nUSDC\nDAI\nWETH\nGHO\n```"

  test("reads the amount as the borrow the picker was building, and opens its card", () => {
    const request = pickerAnswerOf(reply, "250 USDC")
    expect(request).toBe("Borrow 250 USDC against my BRETT / WETH LP")
    expect(isPledgeRequest(request!)).toBe(true)
    expect(routeAskAITurn(request!).tools).toContain("propose_action")
    const pledged = [{ pair: "BRETT / WETH", venue: "Aerodrome", marketId: "m-brett-weth", valueUsd: 1_200, availableUsd: 400 }]
    expect(pledgeAnswer(request!, lps, pledged)).toMatchObject({ kind: "card", proposal: { kind: "borrow", marketId: "m-brett-weth", assetId: "usdc", amount: "250" } })
  })

  test("reads the LP from however the question is put", () => {
    expect(pickerAnswerOf("Got it, BRETT / WETH. Which token would you like to borrow, and how much?", "250 usdc")).toBe("Borrow 250 USDC against my BRETT / WETH LP")
    expect(pickerAnswerOf("How much would you like to borrow against BRETT/WETH?\n→ What is a health factor?", "$250 USDC")).toBe("Borrow 250 USDC against my BRETT / WETH LP")
  })

  test("leaves every other reply alone", () => {
    expect(pickerAnswerOf("Which LP do you want to borrow against, BRETT / WETH or WETH / cbBTC?", "250 USDC")).toBeNull()
    expect(pickerAnswerOf("You can borrow against BRETT / WETH.", "250 USDC")).toBeNull()
    expect(pickerAnswerOf(reply, "what is the APY?")).toBeNull()
    expect(pickerAnswerOf(reply, "USDC")).toBeNull()
    expect(pickerAnswerOf("What is your favourite token?", "250 USDC")).toBeNull()
  })
})

// "Can I deposit PEPE or SOL?" and "the max leverage on USDC / USDT" were answered from the guide: "I can't confirm whether PEPE deposits are supported".
describe("a question about a token's listing or a market's own figure", () => {
  test("reads the markets, while a question about the idea reads the guide", () => {
    for (const question of [
      "Can I deposit PEPE or SOL on Avana?",
      "Is SOL listed?",
      "What is the max leverage on USDC / USDT Smart Leverage?",
      "What is the liquidation bonus on USDC / USDT Smart Leverage?",
    ])
      expect(routeAskAITurn(question).intent, question).toBe("market")
    expect(routeAskAITurn("What is a liquidation bonus?").intent).toBe("education")
    expect(routeAskAITurn("How does leverage work on Avana?").intent).toBe("education")
  })
})
