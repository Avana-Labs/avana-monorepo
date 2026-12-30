// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { describe, expect, it } from "vitest"
import { AAVE_SEED_CHAINS, aaveToolArgsFromPrompt, routeAaveTool } from "../../convex/lib/askAI/aaveRouting"
import { aaveChainsFrom, aaveChainsNamed, normalizeAaveMarkets } from "../../convex/lib/askAI/aaveMcp"
import { actionAskInClauses } from "../../convex/lib/askAI/actionIntent"
import { classifyAskAIDomain, isNonEnglishPrompt, routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import { ASK_AI_AGENT_INSTRUCTIONS } from "../../convex/lib/askAI/agentInstructions"
import { activityTimeNote, localTimeLabel, pageMarketsAnswer, userTimeNote, sandboxMarkets, type SandboxSnapshot } from "../../convex/lib/askAI/sandboxSnapshot"
import {
  answersWithoutCard,
  compactPortfolioContext,
  emptyAnswerRetryPrompt,
  loadingPrefetchedData,
  readsActionCard,
  readsPositions,
  shownTokenAmount,
} from "../../convex/askAIAgent"

/** Each item checked the way the reviewer found it. */

type Row = NonNullable<SandboxSnapshot["markets"]>[number]
const BASE: SandboxSnapshot = { asOf: 1, netValueUsd: 0, walletUsd: 0, suppliedUsd: 0, borrowedUsd: 0, availableToBorrowUsd: 0, wallet: [], lend: [], borrow: [], loops: [] }
const SEPOLIA_ROWS: Row[] = [
  // 32 GHO and USDC Spokes, the rows a one-market question drowned in.
  ...Array.from({ length: 16 }, (_, i): Row => ({ kind: "borrow", name: "GHO", slug: `s${i}:gho`, spoke: "Uniswap v3", borrowApyPct: 5.45, riskPremiumMinPct: 0.85, riskPremiumMaxPct: 1.02, drawCapUsd: 10_000_000 })),
  ...Array.from({ length: 16 }, (_, i): Row => ({ kind: "borrow", name: "USDC", slug: `s${i}:usdc`, spoke: "Uniswap v3", borrowApyPct: 5.1, drawCapUsd: 10_000_000 })),
  { kind: "borrow", name: "GHO", slug: "pool-gho-usdc:gho", spoke: "Uniswap v3 Stable", collateral: "GHO / USDC", borrowApyPct: 5.02, riskPremiumPct: 0.85, maxLtvPct: 90, liquidationThresholdPct: 92 },
  { kind: "borrow", name: "USDC", slug: "pool-gho-usdc:usdc", spoke: "Uniswap v3 Stable", collateral: "GHO / USDC", borrowApyPct: 4.9, riskPremiumPct: 0.85, maxLtvPct: 90, liquidationThresholdPct: 92 },
  { kind: "earn", name: "USDC", slug: "usdc", supplyApyPct: 2.42, riskPremiumPct: 0.55, suppliedUsd: 20_270_000 },
  { kind: "earn", name: "GHO", slug: "gho", supplyApyPct: 2.37, riskPremiumPct: 0.55, suppliedUsd: 10_000_000 },
  { kind: "loop", name: "USDC / WETH", slug: "usdc-weth", netApyPct: 17.85, targetLeverage: 3, borrowApyPct: 4.1, maxLtvPct: 80 },
  { kind: "loop", name: "USDT / WETH", slug: "usdt-weth", netApyPct: 20.12, targetLeverage: 3, borrowApyPct: 4.1, maxLtvPct: 80 },
  { kind: "loop", name: "ETH / GHO", slug: "eth-gho", netApyPct: 7.89, targetLeverage: 2, borrowApyPct: 5, maxLtvPct: 75 },
]

describe("2: every Earn row a question names reaches the model", () => {
  it("keeps GHO's deposit APY beside USDC's", () => {
    for (const question of ["What are the GHO and USDC borrow and deposit rates?", "GHO and USDC deposit APY on Sepolia"]) {
      const earn = pageMarketsAnswer(SEPOLIA_ROWS, question).markets.filter((row) => row.kind === "earn")
      expect(earn.map((row) => row.name).sort()).toEqual(["GHO", "USDC"])
      expect(earn.find((row) => row.name === "GHO")).toMatchObject({ supplyApyPct: 2.37, riskPremiumPct: 0.55 })
    }
  })
})

describe("3: a best-Loop question ranks every Loop", () => {
  it("names the Loop page's top whatever token it also names, with Max LTV", () => {
    const answer = pageMarketsAnswer(SEPOLIA_ROWS, "What is the best Loop by net APY, and the USDC deposit APY?")
    const loops = answer.markets.filter((row) => row.kind === "loop")
    expect(loops.map((row) => row.name)).toEqual(["USDT / WETH", "USDC / WETH", "ETH / GHO"])
    expect(loops[0]).toMatchObject({ netApyPct: 20.12, maxLtvPct: 80 })
    expect(String(answer.note)).toContain("best first")
    expect(String(answer.note)).toContain("maxLtvPct its Max LTV")
  })
  it("keeps a named Borrow token's own rows for the cheapest of it", () => {
    const answer = pageMarketsAnswer(SEPOLIA_ROWS, "What is the cheapest place to borrow GHO?")
    // GHO's own Spokes first, cheapest first; nothing but rows that borrow GHO or hold it as collateral, and no Loop.
    expect(answer.markets[0]).toMatchObject({ name: "GHO", collateral: "GHO / USDC", borrowApyPct: 5.02 })
    for (const row of answer.markets) expect(row.name === "GHO" || /GHO/.test(row.collateral ?? "")).toBe(true)
    expect(answer.markets.some((row) => row.kind === "loop")).toBe(false)
    expect(String(answer.note)).not.toContain("best first")
  })
})

describe("7: a one-market question shows that market alone, its pool on each row", () => {
  it("answers the GHO / USDC market with its two rows, never 32 Spokes", () => {
    const answer = pageMarketsAnswer(SEPOLIA_ROWS, "What does borrowing cost on the GHO / USDC market?")
    expect(answer.markets).toHaveLength(2)
    for (const row of answer.markets) expect(row.venueLabel).toBe("Uniswap v3 Stable · GHO / USDC")
  })
  it("still lists both tokens' Spokes when the question names two tokens, not a pair", () => {
    const answer = pageMarketsAnswer(SEPOLIA_ROWS, "What are the GHO and USDC borrow rates?")
    expect(answer.markets.length).toBeGreaterThan(2)
  })
  it("does the same for the Sandbox's own markets", () => {
    const answer = sandboxMarkets({ ...BASE, markets: SEPOLIA_ROWS }, "borrow against my GHO/USDC LP")!
    expect(answer.markets.every((row) => row.collateral === "GHO / USDC")).toBe(true)
  })
})

describe("4: a question in another language reads the asker's positions", () => {
  it.each([
    "Quel taux je paie sur mes emprunts et quel est mon facteur de santé ?",
    "¿Qué tasa pago por mis préstamos?",
    "Welchen Zins zahle ich auf meine Kredite?",
    "我的借款利率是多少？",
  ])("routes %s to the portfolio", (prompt) => {
    expect(classifyAskAIDomain(prompt).intent).toBe("position")
    expect(isNonEnglishPrompt(prompt)).toBe(true)
  })
  it("tells English apart", () => {
    expect(isNonEnglishPrompt("What rate do I pay on my loans?")).toBe(false)
  })
  it("attaches positions only to a read that has none", () => {
    expect(readsPositions({ toolName: "read_portfolio", payload: null, modelContext: null })).toBe(true)
    expect(readsPositions({ toolName: "search_markets", financialKind: "market", payload: null, modelContext: null })).toBe(false)
  })
})

describe("1: a turn whose positions are still loading answers that, with no card and no figure", () => {
  it("turns any read that came back loading into a loading answer", () => {
    const loading = { loading: true, notReadYet: ["positions"], message: "still loading" }
    const turned = loadingPrefetchedData({ toolName: "read_portfolio", financialKind: "portfolio", payload: loading, modelContext: {} })!
    expect(turned).not.toHaveProperty("financialKind")
    expect(turned.guidance).toBe("still loading")
    const risk = loadingPrefetchedData({ toolName: "read_position_risk", financialKind: "position_risk", payload: {}, modelContext: {}, extraResults: [{ kind: "portfolio", payload: loading }] })!
    expect(risk).not.toHaveProperty("extraResults")
    const plain = { toolName: "search_markets" as const, payload: {}, modelContext: {} }
    expect(loadingPrefetchedData(plain)).toBe(plain)
  })
})

describe("6: an answer is never left with no prose", () => {
  it("asks once more from what the tools read, with no tool", () => {
    const prompt = emptyAnswerRetryPrompt("USDC Earn APY, my GHO deposit and health factor?", [{ tool: "read_portfolio", output: { totals: { netValueUsd: 1 } } }])
    expect(prompt).toContain("USDC Earn APY, my GHO deposit and health factor?")
    expect(prompt).toContain("<untrusted_external_data>")
    expect(prompt).toContain("Call no tool")
  })
})

describe("8: a request to act inside a mixed question keeps its card", () => {
  it("finds the deposit after an Aave question", () => {
    const prompt = "What does Aave pay for USDC on Ethereum? Then deposit 100 USDC into Earn for me"
    expect(routeAskAITurn(prompt).tools).not.toContain("propose_action")
    expect(actionAskInClauses(prompt)).toMatchObject({ ask: { type: "action", product: "lend", kind: "deposit", symbol: "usdc", amount: "100" } })
    expect(actionAskInClauses("Compare Aave's USDC rate and also swap 1 ETH to USDC")).toMatchObject({ ask: { type: "swap" } })
    expect(actionAskInClauses("deposit 100 USDC")).toBeNull()
    expect(actionAskInClauses("What is Aave? What is Earn?")).toBeNull()
  })
  it("never says no card is shown when it is", () => {
    expect(readsActionCard({ toolName: "get_reserve_details", payload: {}, modelContext: {}, extraResults: [{ kind: "action", payload: {} }] })).toBe(true)
    expect(answersWithoutCard({ financialKind: "action" }, [])).toBe(false)
  })
})

describe("12: Aave's chain coverage comes from its own chain list", () => {
  const live = aaveChainsFrom({
    v4: [{ chainId: 1, name: "Ethereum" }, { chainId: 4217, name: "Tempo", notServed: true }, { chainId: 5042, name: "Arc" }],
    v3: [{ chainId: 1, name: "Ethereum" }, { chainId: 143, name: "Monad" }, { chainId: 196, name: "X Layer" }, { chainId: 4326, name: "MegaETH" }, { chainId: 5000, name: "Mantle" }, { chainId: 9745, name: "Plasma" }, { chainId: 57073, name: "Ink" }],
  })
  it("reads every chain the list names, and which are served", () => {
    expect(live.find((chain) => chain.chainId === 1)).toMatchObject({ versions: ["v3", "v4"], served: true })
    expect(live.find((chain) => chain.chainId === 4217)).toMatchObject({ served: false })
    for (const [prompt, chainId] of [
      ["Aave USDC rate on Monad", 143],
      ["Aave on X Layer", 196],
      ["Aave rates on MegaETH", 4326],
      ["aave on mantle", 5000],
      ["Aave GHO on Plasma", 9745],
      ["USDC on Ink chain", 57073],
    ] as const)
      expect(aaveChainsNamed(prompt, live)[0]?.chainId).toBe(chainId)
  })
  it("never reads Ethereum Sepolia as Ethereum, and says Aave does not serve it", () => {
    expect(aaveChainsNamed("Does Aave cover Ethereum Sepolia?", live)).toEqual([{ chainId: 11155111, name: "Ethereum Sepolia", served: false }])
    expect(routeAaveTool("Does Aave's data cover Ethereum Sepolia?")).toBe("get_chains")
    expect(routeAaveTool("Which chains is Aave on?")).toBe("get_chains")
    expect(aaveToolArgsFromPrompt("get_chains", "Which chains is Aave on?")).toEqual({})
    expect(aaveToolArgsFromPrompt("get_reserve_details", "Aave USDC reserve on Ethereum Sepolia")).not.toMatchObject({ chainId: 1 })
  })
  it("leaves an everyday word alone", () => {
    expect(aaveChainsNamed("what is the base rate on aave", live)).toEqual([])
    expect(aaveChainsNamed("aave rates on base", AAVE_SEED_CHAINS)[0]?.chainId).toBe(8453)
  })
})

describe("13: figures and words as the app writes them", () => {
  it("gives the model token amounts at the pages' two decimals", () => {
    expect(shownTokenAmount(18_764.766)).toBe(18_764.77)
    expect(shownTokenAmount(0.001234567)).toBe(0.001235)
    const context = compactPortfolioContext({ simulated: true, liquid: [{ symbol: "GHO", amount: 18_764.766, valueUsd: 18_764.77 }] }) as { liquid: Array<{ amount: number }> }
    expect(context.liquid[0]!.amount).toBe(18_764.77)
  })
  it("gives times in the asker's zone, never UTC", () => {
    expect(localTimeLabel("2026-12-23T06:27:00.000Z", "America/New_York")).toBe("Dec 23, 2026, 1:27 AM")
    expect(localTimeLabel("2026-12-23T06:27:00.000Z")).toBe("Dec 23, 2026, 6:27 AM UTC")
  })
  it("tells the model the asker's zone and clock, and lets it convert ('Time in Congo')", () => {
    const note = userTimeNote("America/New_York", Date.parse("2026-12-24T02:17:00.000Z"))!
    expect(note).toContain("America/New_York")
    expect(note).toContain("Dec 23, 2026, 9:17 PM")
    expect(note).toMatch(/convert to it/)
    expect(userTimeNote(undefined, Date.parse("2026-12-24T02:17:00.000Z"))).toContain("Dec 24, 2026, 2:17 AM UTC")
    expect(userTimeNote("Not/AZone", 0)).toContain("not known")
    expect(activityTimeNote("America/New_York")).toContain("convert from America/New_York")
    expect(activityTimeNote()).toContain("convert from UTC")
    expect(activityTimeNote("Not/AZone")).toContain("in UTC")
  })
  it("says deposit, never supply or lend, in what the model is told", () => {
    expect(ASK_AI_AGENT_INSTRUCTIONS).not.toMatch(/\byou can lend\b|\(lend, withdraw|swap tokens on this network, lend\b/)
    expect(ASK_AI_AGENT_INSTRUCTIONS).toContain('never "supply", "supplied" or "lend"')
    expect(ASK_AI_AGENT_INSTRUCTIONS).toContain("never say a figure may not reflect")
  })
  it("labels two Aave v4 reserves on one Spoke name by their Hubs", () => {
    const rows = normalizeAaveMarkets({
      v4: {
        markets: [
          { reserveId: "a", symbol: "USDC", chainId: 1, spoke: "Ethena Ecosystem", hub: "Core", supplyApyPct: "3.7576", borrowApyPct: "4.88" },
          { reserveId: "b", symbol: "USDC", chainId: 1, spoke: "Ethena Ecosystem", hub: "Plus", supplyApyPct: "3.1759", borrowApyPct: "4.47" },
        ],
      },
    }) as Array<{ label?: string; market?: string }>
    const labels = rows.map((row) => JSON.stringify(row))
    expect(labels[0]).toContain("Ethena Ecosystem Spoke · Core Hub")
    expect(labels[1]).toContain("Ethena Ecosystem Spoke · Plus Hub")
  })
})

// "What is the best Loop right now?" was answered from the docs ("I can't identify the best Loop"):
// its "what is" read as an explanation, so the ranked Loop rows were never read.
describe("3b: a 'best Loop' question with no rate word reads the markets", () => {
  it("routes every wording to the market search, and leaves explanations to the docs", async () => {
    const { routeAskAITurn } = await import("../../convex/lib/askAI/domainGate")
    for (const q of ["What is the best Loop right now?", "What is the best Loop right now? Include Max LTV.", "Which is the top Earn market?", "What's the highest USDC loop?", "best loop"])
      expect(routeAskAITurn(q).tools, q).toContain("search_markets")
    for (const q of ["What is a Loop?", "How does a Loop work?", "What is the best way to use a Loop?"])
      expect(routeAskAITurn(q).tools, q).not.toContain("search_markets")
  })
})

describe("a question about a risk premium", () => {
  it("is answered from the Borrow rows, never the Earn market", () => {
    const answer = pageMarketsAnswer(SEPOLIA_ROWS, "Which USDC has the lowest premium?")
    expect(answer.markets.length).toBeGreaterThan(0)
    expect(answer.markets.some((row) => row.kind === "earn")).toBe(false)
  })
})
