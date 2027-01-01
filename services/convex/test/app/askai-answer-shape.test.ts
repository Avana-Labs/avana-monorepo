// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { describe, expect, it } from "vitest"
import { ASK_AI_AGENT_INSTRUCTIONS } from "../../convex/lib/askAI/agentInstructions"
import { actionAskFromPrompt, actionCardFacts, actionCardGuidance, CONNECT_FIRST_GUIDANCE, normalizeAskAIPrompt } from "../../convex/lib/askAI/actionIntent"
import { forVisitor, proposeAction } from "../../convex/lib/askAI/actionTools"
import { routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import { loopProposal } from "../../convex/lib/askAI/pledge"
import { isStablecoinLoop, pageMarketsAnswer, SANDBOX_DATA_NOTE, sandboxPortfolio, type SandboxSnapshot } from "../../convex/lib/askAI/sandboxSnapshot"
import { CHECKIN_NOTE, compactMarketContext, HOLDINGS_LISTED_NOTE, MARKET_RATES_NOTE } from "../../convex/askAIAgent"
import { toCentsTotals } from "../../convex/askAITools"

type Row = NonNullable<SandboxSnapshot["markets"]>[number]

const loopRow = (name: string, debt: string, netApyPct: number, category: string, path?: string): Row => ({
  kind: "loop",
  name,
  slug: `${name.toLowerCase().replace(/\s*\/\s*/g, "-")}--${debt.toLowerCase()}`,
  netApyPct,
  targetLeverage: 5.5,
  borrowApyPct: 5.02,
  category,
  debt,
  ...(path ? { path } : {}),
})

/** The Sepolia Loop list as its page groups it: four Stable Loops, a Smart loop on two stablecoins, a Blue-chip loop. */
const LOOPS: Row[] = [
  loopRow("ETH / GHO", "GHO", 41.2, "Blue-chip Leverage"),
  loopRow("USDC / GHO", "GHO", 22.81, "Stable Leverage", "/leverage/sepolia/uniswap-v4-loop-stable/usdc-gho?borrow=gho"),
  loopRow("USDC / USDT", "USDT", 28.4, "Smart Leverage"),
  loopRow("USDC / USDT", "GHO", 26.23, "Stable Leverage", "/leverage/sepolia/uniswap-v4-loop-stable/usdc-usdt?borrow=gho"),
  loopRow("DAI / GHO", "GHO", 19.4, "Stable Leverage"),
  loopRow("EURC / GHO", "GHO", 12.05, "Stable Leverage"),
]

const SNAPSHOT: SandboxSnapshot = {
  asOf: 1,
  source: "wallet",
  netValueUsd: 300_000,
  walletUsd: 14_000,
  suppliedUsd: 0,
  borrowedUsd: 0,
  availableToBorrowUsd: 0,
  wallet: [
    { symbol: "USDC", amount: 10_000, valueUsd: 10_000 },
    { symbol: "GHO", amount: 4_000, valueUsd: 4_000 },
  ],
  umbrella: [{ symbol: "GHO", amount: 100, valueUsd: 100 }],
  lend: [],
  borrow: [],
  loops: [],
  walletLps: Array.from({ length: 20 }, (_, i) => ({ pair: "USDC / GHO", venue: "Uniswap v3", marketId: `m-${i}`, valueUsd: 8_000 })),
  walletLpTotals: { count: 35, valueUsd: 285_900, canBorrowUsd: 200_000 },
}

describe("an action request gets one or two everyday sentences, never a paragraph of figures", () => {
  const prompt = "loop 500 USDC ETH/USDT at 2x"

  it("opens the Loop card on ETH / USDT with $500 at 2x", () => {
    expect(routeAskAITurn(prompt).tools).toEqual(["propose_action"])
    expect(actionAskFromPrompt(normalizeAskAIPrompt(prompt))).toMatchObject({ product: "loop", kind: "loop", leverage: "2" })
    const pick = loopProposal(normalizeAskAIPrompt(prompt), [{ pair: "ETH / GHO", marketId: "eth-gho--gho" }, { pair: "ETH / USDT", marketId: "eth-usdt--usdt" }])
    expect(pick?.proposal).toMatchObject({ marketId: "eth-usdt--usdt", amount: "500", leverage: "2" })
  })

  it("puts the card's figures in a small table, never inside a sentence", () => {
    const guidance = actionCardGuidance(
      { avanaFeeUsd: 0.5, avanaFeeRate: "0.10%", feeBase: "debt it adds", blockers: [], loop: { leverage: 2, equityUsd: 500, debtAddedUsd: 500, debtAfterUsd: 1_200, debtToken: "USDT", healthFactorBefore: 1.3, healthFactorAfter: 1.9 } },
      false,
    )
    expect(guidance).toMatch(/small two-column markdown table/)
    expect(guidance).toMatch(/repeat none of them in a sentence/)
    for (const row of ["Total debt: about $1,200.00 of USDT", "Newly borrowed: about $500.00", "Avana fee: about $0.50 (0.10% of the debt it adds)"]) expect(guidance).toContain(row)
    expect(guidance).toContain("health factor: from 1.3 to about 1.9")
    expect(guidance).toMatch(/never tell them to tap it, to say yes or to confirm/)
    expect(guidance).toMatch(/no follow-up line/)
  })

  it("keeps one or two figures in the sentences: a short table is no table", () => {
    const guidance = actionCardGuidance({ avanaFeeUsd: 0.05, avanaFeeRate: "0.10%", blockers: [] }, true)
    expect(guidance).toContain("Work this figure into your sentences, in everyday words and with no table: Avana fee: $0.05 (0.10%)")
    expect(guidance).not.toMatch(/markdown table/)
    const first = actionCardGuidance({ avanaFeeUsd: 0.5, blockers: [], loop: { leverage: 2, equityUsd: 500, debtAddedUsd: 500, debtAfterUsd: 500, debtToken: "USDT", healthFactorAfter: 1.9 } }, true)
    expect(first).not.toMatch(/markdown table|Newly borrowed/)
  })

  it("gives the model no stock lines to repeat", () => {
    for (const sandbox of [true, false]) expect(actionCardGuidance({ blockers: [] }, sandbox)).not.toMatch(/Once it looks right|card below|Figure \| Value/)
    expect(actionCardGuidance({ blockers: [] }, true)).toMatch(/never tell them to tap it, to say yes or to confirm/)
    for (const sandbox of [true, false]) expect(actionCardGuidance({ blockers: [] }, sandbox)).not.toMatch(/such as|Say yes and/)
    expect(ASK_AI_AGENT_INSTRUCTIONS).toMatch(/Never sound like a form or a status message/)
    expect(ASK_AI_AGENT_INSTRUCTIONS).toMatch(/say "in your Sandbox" in passing; never again in that chat, and never a disclaimer sentence/)
    expect(ASK_AI_AGENT_INSTRUCTIONS).not.toMatch(/say once that these are Sandbox/)
    expect(SANDBOX_DATA_NOTE).toMatch(/never tell the user these figures are simulated, practice or not real money/)
    expect(ASK_AI_AGENT_INSTRUCTIONS).toMatch(/never write a "Source:" line and never name the doc/)
    expect(ASK_AI_AGENT_INSTRUCTIONS).not.toMatch(/cite a returned source/)
    expect(ASK_AI_AGENT_INSTRUCTIONS).toMatch(/ask it as one short question \("Which one did you mean\?"\), then put the two to four choices in an options block/)
    expect(CHECKIN_NOTE).toMatch(/Nothing about where the alert shows/)
  })

  it("leaves the holdings to the app's own table", () => {
    expect(HOLDINGS_LISTED_NOTE).toMatch(/write no table, no list/)
  })

  it("is the system prompt's rule for every answer", () => {
    expect(ASK_AI_AGENT_INSTRUCTIONS).toMatch(/an action request gets one or two short sentences, said the way you would say it out loud/)
    expect(ASK_AI_AGENT_INSTRUCTIONS).toMatch(/Never a paragraph with figures strung through it/)
    expect(MARKET_RATES_NOTE).toMatch(/small markdown table, one row a market/)
    expect(MARKET_RATES_NOTE).toMatch(/When the answer is one market .* no table/)
  })

  // Asked "in a table", an answer gave bold names over label lines; headings came numbered ("4. Main risks").
  it("asks for a real markdown table when one is asked for or things are compared, and plain headings", () => {
    expect(ASK_AI_AGENT_INSTRUCTIONS).toMatch(/When the user asks for a table, or compares two or more things .* a real markdown table: a header row/)
    expect(ASK_AI_AGENT_INSTRUCTIONS).toMatch(/Never stand in for a table with bold names over label lines/)
    expect(ASK_AI_AGENT_INSTRUCTIONS).toMatch(/never numbered \("## Main risks", never "## 4\. Main risks"\)/)
    expect(ASK_AI_AGENT_INSTRUCTIONS).toContain("A table you write yourself is fine.")
  })
})

describe("the best stablecoin loop is read over every loop, whatever token it borrows", () => {
  const answer = pageMarketsAnswer(LOOPS, "whats the best loop rn for stablecoins?")

  it("lists every Stable Loop best first, then the other loops on two stablecoins, and no other loop", () => {
    expect(answer.markets.map((row) => `${row.name} ${(row as { debt?: string }).debt}`)).toEqual([
      "USDC / USDT GHO",
      "USDC / GHO GHO",
      "DAI / GHO GHO",
      "EURC / GHO GHO",
      "USDC / USDT USDT",
    ])
    expect(answer.markets[0]).toMatchObject({ netApyPct: 26.23, category: "Stable Leverage" })
    expect(answer.note.join(" ")).toMatch(/The best stablecoin Leverage market is the first row/)
  })

  it("names all four Stable Loops when asked which are stablecoin loops", () => {
    const which = pageMarketsAnswer(LOOPS, "which of these are stablecoin loops? is this rate current?")
    expect(which.markets.filter((row) => (row as { category?: string }).category === "Stable Leverage").map((row) => row.name)).toEqual(["USDC / USDT", "USDC / GHO", "DAI / GHO", "EURC / GHO"])
  })

  it("tells a stablecoin loop by its tokens when a row carries no section", () => {
    expect(isStablecoinLoop({ kind: "loop", name: "DAI / GHO" })).toBe(true)
    expect(isStablecoinLoop({ kind: "loop", name: "ETH / GHO" })).toBe(false)
  })

  it("keeps the section and the borrowed token in what the model reads", () => {
    const context = compactMarketContext(answer) as { markets: Array<Record<string, unknown>> }
    expect(context.markets[0]).toMatchObject({ category: "Stable Leverage", debt: "GHO", path: "/leverage/sepolia/uniswap-v4-loop-stable/usdc-usdt?borrow=gho" })
  })
})

describe("a loop row links to its page in the new address form", () => {
  it("carries the path, and the note says to link every market named", () => {
    const answer = pageMarketsAnswer(LOOPS, "USDC / GHO loop rate")
    const row = answer.markets.find((entry) => entry.name === "USDC / GHO")
    expect(row).toMatchObject({ path: "/leverage/sepolia/uniswap-v4-loop-stable/usdc-gho?borrow=gho" })
    expect(answer.note.join(" ")).toMatch(/markdown link: \[USDC \/ USDT\]\(its path\)/)
    expect(answer.note.join(" ")).toMatch(/never say you cannot open a page/)
  })

  it("passes on only an address inside the app's own market pages", () => {
    const odd = [{ ...LOOPS[1]!, path: "https://evil.example/loop" }, { ...LOOPS[3]!, path: "/loop/../admin" }]
    for (const row of pageMarketsAnswer(odd, "USDC loops").markets) expect(row).not.toHaveProperty("path")
  })

  it("sends an 'open the loop details' request to the market rows, never to no data", () => {
    for (const prompt of ["Open the USDC / GHO loop details", "Give me the link to the USDC / GHO loop", "link to the GHO Earn page"])
      expect(routeAskAITurn(prompt)).toMatchObject({ intent: "market", tools: ["search_markets"] })
    expect(routeAskAITurn("show my loops").tools).not.toEqual(["search_markets"])
    expect(routeAskAITurn("How do I open a loop?").intent).not.toBe("market")
  })

  it("never offers a follow-up it cannot do, and never takes back a figure it read", () => {
    expect(ASK_AI_AGENT_INSTRUCTIONS).toMatch(/never "Open…", "Go to…" or "View…" a page/)
    expect(ASK_AI_AGENT_INSTRUCTIONS).toMatch(/Never take back a figure this chat already gave/)
  })
})

describe("what the wallet holds includes its unpledged LPs", () => {
  it("splits the wallet's part of the net value into tokens and LPs, and the parts still add up", () => {
    const totals = toCentsTotals(sandboxPortfolio(SNAPSHOT).totals)
    expect(totals).toMatchObject({ netValueUsd: 300_000, umbrellaNetValueUsd: 100, liquidNetValueUsd: 299_900, walletLpsUsd: 285_900, walletTokensUsd: 14_000 })
    expect(totals.walletLpsUsd! + totals.walletTokensUsd!).toBe(totals.liquidNetValueUsd)
  })

  it("leaves the split out when the net value does not hold the LPs", () => {
    expect(sandboxPortfolio({ ...SNAPSHOT, netValueUsd: 14_100 }).totals).not.toHaveProperty("walletLpsUsd")
  })

  it("lists every holding under its own label", () => {
    expect(ASK_AI_AGENT_INSTRUCTIONS).toMatch(/Wallet tokens, and Wallet LPs \(unpledgedLps, not pledged\)/)
    expect(ASK_AI_AGENT_INSTRUCTIONS).toMatch(/named under each label, never as one line/)
  })
})

describe("a chain card for a visitor with no wallet", () => {
  const facts = actionCardFacts({ type: "action", product: "loop", kind: "loop", marketId: "usdc-usdt--gho", amount: "200", leverage: "5.5" }, null)

  it("says to connect a wallet first, as the card does, never that a wallet confirms it", () => {
    const guidance = actionCardGuidance(facts, false, undefined, false)
    expect(guidance).toBe(CONNECT_FIRST_GUIDANCE)
    expect(guidance).toMatch(/connect a wallet first/)
    expect(guidance).not.toMatch(/opens their wallet to sign it/)
  })

  it("keeps the Sandbox's own words, where no wallet is needed", () => {
    expect(actionCardGuidance(facts, true, undefined, false)).toMatch(/never tell them to tap it, to say yes or to confirm/)
  })

  it("marks the model's own proposal for a visitor, and only for a visitor on a chain", () => {
    const proposal = proposeAction({ product: "loop", kind: "loop", marketId: "usdc-usdt--gho", amount: "200", leverage: "5.5" })
    expect(forVisitor(proposal, { sandbox: false, wallet: null })).toMatchObject({ walletConnected: false, say: CONNECT_FIRST_GUIDANCE })
    expect(forVisitor(proposal, { sandbox: false, wallet: "0xabc" })).not.toHaveProperty("walletConnected")
    expect(forVisitor(proposal, { sandbox: true })).not.toHaveProperty("walletConnected")
    expect(ASK_AI_AGENT_INSTRUCTIONS).toMatch(/walletConnected false, the card asks them to connect a wallet first/)
  })

  it("asks each how-to step to open with its action in bold, then its detail", () => {
    expect(ASK_AI_AGENT_INSTRUCTIONS).toContain('each line opens with its action in bold, then a few words of detail: "**Open Earn** and pick USDC."')
  })
})
