// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Ask AI answers from what the turn read and from nothing else. A known wallet, the questions people ask about it, the
// read each one gets, a right answer that passes the check and a made-up figure that does not.
import { describe, expect, it } from "vitest"
import { compactPortfolioContext, unverifiedAnswerFigures } from "../../convex/askAIAgent"
import { routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import { exampleAmounts, numbersIn, ungroundedNumbers } from "../../convex/lib/askAI/grounding"
import { sandboxPortfolio } from "../../convex/lib/askAI/sandboxSnapshot"
import { CASES, portfolio, READS, wallet } from "./askai-known-wallet"

describe("Ask AI on a known wallet", () => {
  it.each(CASES)("%s", (question, tool, right, wrong, madeUp, must) => {
    expect(routeAskAITurn(question).tools).toContain(tool)
    const read = READS[tool]()
    expect(right).toMatch(must)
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

  it("takes a figure repeated from earlier in the chat as read, since the model is given those messages", () => {
    const answer = "GHO earns 2.92% here, on top of the $223,852.57 net value I gave you."
    const markets = { markets: [{ symbol: "GHO", supplyApyPct: 2.92 }] }
    expect(unverifiedAnswerFigures(answer, "and GHO?", { read: [markets], tools: ["search_markets"] })).toEqual(["$223,852.57"])
    expect(unverifiedAnswerFigures(answer, "and GHO?", { read: [markets, ["Your net value is $223,852.57."]], tools: ["search_markets"] })).toEqual([])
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

// "Not found in your data: 8.05" (and 5.05%, 105.05) on Ask AI's own arithmetic on figures it was given.
describe("figures Ask AI computed itself", () => {
  const read = { markets: [{ symbol: "GHO", supplyApyPct: 4.06, premiumPct: 0.99 }, { symbol: "USDC", borrowApyPct: 4.8 }] }

  it.each([
    ["a base plus its premium", "GHO earns 4.06% APY (+0.99% risk premium), 5.05% in all."],
    ["a rate applied to the question's amount", "100 GHO at 5.05% grows to 105.05 GHO in a year."],
    ["the interest it earns, and by the month", "On 100 GHO at 4.06% + 0.99% that is 5.05 GHO a year, about 0.42 a month."],
    ["a gap of two rates", "Earn pays 4.06% and Borrow costs 4.80%, a gap of 0.74%."],
    ["a percent as a ratio", "4.06% is 0.0406 as a ratio."],
  ])("accepts %s", (_what, answer) => {
    expect(ungroundedNumbers(answer, read, "If I deposit 100 GHO, what will I have?")).toEqual([])
  })

  it.each([
    ["an invented rate beside real ones", "GHO earns 4.06% APY (+0.99% risk premium), and USDT earns 7.31%.", "7.31%"],
    ["an invented amount", "At 4.06% + 0.99%, 100 GHO grows to 112.40 GHO in a year.", "112.40"],
  ])("still catches %s", (_what, answer, madeUp) => {
    expect(ungroundedNumbers(answer, read, "If I deposit 100 GHO, what will I have?")).toEqual([madeUp])
  })
})

// A French answer's "214 974,92 ARB" was read as "214" and "974", and both were flagged "Not found
// in your data" though the wallet held exactly that.
describe("French and German figures", () => {
  it("reads them whole, as written, and grounds them like English ones", () => {
    const answer = "Vos dépôts : 13,69 wstETH, 214 974,92 ARB, 52\u202F238,13 frxUSD, 185.123,55 LDO, à 17,85 % et 145 330,46 $."
    expect(numbersIn(answer).map((figure) => [figure.text, figure.value, figure.kind])).toEqual([
      ["13,69", 13.69, "plain"],
      ["214 974,92", 214974.92, "plain"],
      ["52\u202F238,13", 52238.13, "plain"],
      ["185.123,55", 185123.55, "plain"],
      ["17,85 %", 17.85, "pct"],
      ["145 330,46 $", 145330.46, "usd"],
    ])
    const read = { lend: [13.6912, 214974.921, 52238.13, 185123.551, 17.85, 145330.46] }
    expect(ungroundedNumbers(answer, read)).toEqual([])
    expect(ungroundedNumbers("Vous avez 999 999,99 ARB.", read)).toEqual(["999 999,99"])
  })

  it("leaves English figures as they were", () => {
    expect(numbersIn("$1,979.71 at 7.56%, 1,234 USDC and 2x").map((figure) => [figure.text, figure.value])).toEqual([
      ["$1,979.71", 1979.71],
      ["7.56%", 7.56],
      ["1,234", 1234],
      ["2x", 2],
    ])
  })
})

describe("the user's own target and an example amount", () => {
  const read = { healthFactor: 1.8512, debtUsd: 321.35, borrowMoreToTarget: 69.94, healthAfterExample: 1.586 }
  const question = "How much GHO can I borrow before it drops below 1.5?"

  it("reads the target written with more decimals as one figure", () => {
    expect(numbersIn("It drops below 1.50 after 69.94 GHO.").map((figure) => figure.text)).toEqual(["1.50", "69.94"])
    expect(ungroundedNumbers("You can borrow 69.94 GHO more before it drops below 1.50.", read, question)).toEqual([])
  })

  it.each([
    ["an if", "If you borrow 50 GHO, it would sit near 1.59."],
    ["a sentence that starts with the action", "Borrowing 50 GHO would put you near 1.59."],
    ["a say", "Say you repay another $200, it would rise."],
  ])("takes a round amount after %s as an example", (_what, answer) => {
    expect(ungroundedNumbers(answer, read, question)).toEqual([])
  })

  it("still checks amounts stated as facts or precise ones", () => {
    expect(ungroundedNumbers("You can borrow 50 GHO more.", read, question)).toEqual(["50"])
    expect(ungroundedNumbers("You borrowed 50 GHO, if I read it right.", read, question)).toEqual(["50"])
    expect([...exampleAmounts("If you borrow 52.75 GHO, it would be 1.58.")]).toEqual([])
    // A cue later in the sentence never clears the fact before it.
    expect(ungroundedNumbers("You can borrow 50 GHO now, and if ETH falls it would drop.", read, question)).toEqual(["50"])
    expect([...exampleAmounts("Repay 40 GHO first; say you then borrow 30 GHO, it would hold.")]).toEqual(["30"])
  })
})
