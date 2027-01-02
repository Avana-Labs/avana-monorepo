import { describe, expect, it } from "vitest"
import { isPledgeRequest, routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import { pledgeAnswer, type UnpledgedLp } from "../../convex/lib/askAI/pledge"
import { ASK_AI_AGENT_INSTRUCTIONS } from "../../convex/lib/askAI/agentInstructions"
import {
  pairSymbols,
  sandboxPortfolio,
  sandboxPositionRisk,
  sandboxBorrowCapacity,
  sandboxStress,
  shocksFromPrompt,
  stressedValueFactor,
  type SandboxSnapshot,
} from "../../convex/lib/askAI/sandboxSnapshot"
import { compactPortfolioContext, scopeMarketReference } from "../../convex/askAIAgent"
import { toCentsTotals } from "../../convex/askAITools"

/** The run wallet on 17 Dec: one $1,500 USDC/USDT pledge with $49.98 GHO owed, health factor 27.01, a 100 GHO stake. */
const wallet: SandboxSnapshot = {
  asOf: 1_797_500_000_000,
  source: "wallet",
  netValueUsd: 216_296.77,
  walletUsd: 214_059,
  suppliedUsd: 688.11,
  borrowedUsd: 49.98,
  availableToBorrowUsd: 1_177.22,
  lowestHealthFactor: 27.01,
  wallet: [],
  lend: [{ symbol: "GHO", amount: 688.11, valueUsd: 688.11 }],
  umbrella: [{ symbol: "GHO", amount: 100, valueUsd: 99.97, inCooldown: true }],
  borrow: [
    {
      venue: "Uniswap v3",
      marketId: "sepolia-market-1-1",
      pair: "USDC / USDT",
      collateralUsd: 1_500,
      debtUsd: 49.98,
      availableUsd: 1_177.22,
      healthFactor: 27.01,
      debts: [{ symbol: "GHO", assetId: "sepolia-market-1-1:gho", usd: 49.98 }],
    },
  ],
  loops: [],
}

describe("Ask AI answers from the wallet's own position read", () => {
  it("marks a connected wallet's figures as real on-chain data, never simulated", () => {
    const risk = sandboxPositionRisk(wallet)
    expect(risk.simulated).toBe(false)
    expect(risk.dataSource).toBe("onchain")
  })

  it("gives the Position risk card the Portfolio's collateral, debt and available figures", () => {
    const { borrow } = sandboxPositionRisk(wallet).engine
    expect(borrow.collateralValueUsd).toBe(1_500)
    expect(borrow.totalBorrowedUsd).toBe(49.98)
    expect(borrow.availableBorrowCapacityUsd).toBe(1_177.22)
    expect(borrow.healthFactor).toBe(27.01)
    expect(borrow.currentLtv).toBeCloseTo(49.98 / 1_500, 6)
  })

  it("answers 'How much can I borrow?' with the Portfolio's available figure", () => {
    expect(sandboxBorrowCapacity(wallet).capacity.availableBorrowCapacityUsd).toBe(1_177.22)
  })

  it("lists the Umbrella stake and gives each debt the market and asset a Repay card opens on", () => {
    const portfolio = sandboxPortfolio(wallet)
    expect(portfolio.umbrella).toEqual([{ symbol: "GHO", amount: 100, valueUsd: 99.97, state: "staked, in cooldown" }])
    expect(portfolio.borrow.find((row) => row.state === "debt")).toMatchObject({
      symbol: "GHO",
      marketId: "sepolia-market-1-1",
      assetId: "sepolia-market-1-1:gho",
    })
  })

  it("counts a chain loop once: its Borrow account already holds it", () => {
    const loop = { pair: "Smart · USDC / USDT", collateralUsd: 1_500, debtUsd: 49.98, debtSymbol: "GHO", healthFactor: 27.01 }
    const looped: SandboxSnapshot = { ...wallet, netValueUsd: 2_238.1, loops: [loop] }
    expect(sandboxPositionRisk(looped).engine.borrow).toMatchObject({ collateralValueUsd: 1_500, totalBorrowedUsd: 49.98 })
    // Its equity is the Loop part, as on the Portfolio, never Borrow's too.
    expect(sandboxPortfolio(looped).totals).toMatchObject({ borrowNetValueUsd: 0, loopNetValueUsd: 1_450.02 })
    expect(sandboxStress(looped, [{ symbol: "ETH", change: -0.2 }]).stress.positions).toHaveLength(1)
    // The Sandbox keeps loops beside its Borrow accounts, so there both count.
    expect(sandboxPositionRisk({ ...looped, source: "sandbox" }).engine.borrow.collateralValueUsd).toBe(3_000)
  })

  it("says the Portfolio's net value, with the Umbrella stake as its own part and not as liquid", () => {
    const totals = toCentsTotals(sandboxPortfolio(wallet).totals)
    expect(totals).toMatchObject({ netValueUsd: 216_296.77, umbrellaNetValueUsd: 99.97, liquidNetValueUsd: 214_058.67 })
  })

  it("keeps Sandbox figures marked simulated", () => {
    const { source: _source, ...sandbox } = wallet
    expect(sandboxPositionRisk(sandbox).simulated).toBe(true)
  })
})

describe("stress test on the wallet's own positions", () => {
  it("reads the scenario from the question", () => {
    expect(shocksFromPrompt("What if ETH falls 20%?")).toEqual([{ symbol: "ETH", change: -0.2 }])
    expect(shocksFromPrompt("what happens if BTC drops by 35 percent and ETH falls 10%")).toEqual([
      { symbol: "BTC", change: -0.35 },
      { symbol: "ETH", change: -0.1 },
    ])
    expect(shocksFromPrompt("what if there is a 20% drop in ETH")).toEqual([{ symbol: "ETH", change: -0.2 }])
    expect(shocksFromPrompt("What if ETH rises 15%?")).toEqual([{ symbol: "ETH", change: 0.15 }])
    expect(shocksFromPrompt("stress test my positions")).toEqual([])
  })

  it("reads a pair label's tokens", () => {
    expect(pairSymbols("USDC / WETH")).toEqual(["usdc", "weth"])
    expect(pairSymbols("Smart · USDT / WETH")).toEqual(["usdt", "weth"])
  })

  it("values a two-token position by the square root of its tokens' moves", () => {
    expect(stressedValueFactor(["usdc", "weth"], [{ symbol: "ETH", change: -0.2 }])).toBeCloseTo(Math.sqrt(0.8), 8)
    expect(stressedValueFactor(["usdc", "usdt"], [{ symbol: "ETH", change: -0.2 }])).toBe(1)
  })

  it("leaves a stablecoin pair untouched by an ETH fall and says it is not exposed", () => {
    const { stress } = sandboxStress(wallet, [{ symbol: "ETH", change: -0.2 }])
    expect(stress.positions).toHaveLength(1)
    expect(stress.positions[0]).toMatchObject({ exposed: false, healthFactorBefore: 27.01, healthFactorAfter: 27.01, liquidated: false })
    expect(stress.exposedCount).toBe(0)
  })

  it("moves the health factor of an ETH position and gives the fall that liquidates it", () => {
    const eth: SandboxSnapshot = {
      ...wallet,
      borrow: [{ ...wallet.borrow[0]!, pair: "USDC / WETH", collateralUsd: 10_000, debtUsd: 5_000, healthFactor: 1.6, debts: [{ symbol: "GHO", usd: 5_000 }] }],
    }
    const { stress } = sandboxStress(eth, [{ symbol: "ETH", change: -0.2 }])
    const row = stress.positions[0]!
    expect(row.exposed).toBe(true)
    expect(row.collateralAfterUsd).toBeCloseTo(10_000 * Math.sqrt(0.8), 2)
    expect(row.healthFactorAfter).toBeCloseTo(1.6 * Math.sqrt(0.8), 2)
    expect(row.liquidated).toBe(false)
    // HF 1.6 → collateral may fall to 62.5% → ETH to 39.06% of today's price: a 60.94% fall.
    expect(row.liquidationFallPct).toBeCloseTo(60.94, 2)
    expect(sandboxStress(eth, [{ symbol: "ETH", change: -0.7 }]).stress.anyLiquidated).toBe(true)
  })
})

describe("routing for the run's failed questions", () => {
  it("sends 'Tell me when my health factor drops below 5' to the check-in tools", () => {
    // The "Markets" starter chip asks about a token every network lists.
    expect(routeAskAITurn("Find GHO markets")).toMatchObject({ intent: "market", tools: ["search_markets"] })
    expect(routeAskAITurn("Tell me when my health factor drops below 5").tools).toContain("create_checkin")
    expect(routeAskAITurn("let me know if ETH goes above 5000").tools).toContain("create_checkin")
    expect(routeAskAITurn("Alert me when GHO rate is above 8%").tools).toContain("create_checkin")
  })

  it("answers 'How do I repay my GHO debt?' with the position read and an action card", () => {
    const route = routeAskAITurn("How do I repay my GHO debt?")
    expect(route.tools).toEqual(["read_portfolio", "propose_action"])
    expect(route.toolChoice).toEqual({ type: "tool", toolName: "read_portfolio" })
    expect(routeAskAITurn("help me withdraw my USDC").tools).toContain("propose_action")
  })

  it("answers a bridge, a send or a perp request in one step with no tools and no follow-up", () => {
    for (const prompt of ["Bridge 50 USDC to Solana", "send 5 USDC to 0xabc1234", "open a perp on ETH", "buy an NFT"]) {
      const route = routeAskAITurn(prompt)
      expect(route.tools, prompt).toEqual([])
      expect(route.maxSteps, prompt).toBe(1)
    }
    // Explaining a bridge is still a normal question.
    expect(routeAskAITurn("What is a bridge?").intent).not.toBe("unsupported")
  })

  it("keeps plain actions and questions on their own routes", () => {
    expect(routeAskAITurn("Deposit 1 GHO").tools).toEqual(["propose_action"])
    expect(routeAskAITurn("Swap 10 USDC to GHO").tools).toEqual(["propose_swap"])
    expect(routeAskAITurn("What is my health factor?").tools).toEqual(["read_position_risk"])
    expect(routeAskAITurn("What if ETH falls 20%?").tools).toEqual(["read_position_risk", "stress_position"])
  })

  it("tells the model what Avana cannot do, how confirming works, and never to deflect a check-in or a repay", () => {
    expect(ASK_AI_AGENT_INSTRUCTIONS).toContain("Avana does not bridge")
    expect(ASK_AI_AGENT_INSTRUCTIONS).toContain("never say you cannot confirm")
    expect(ASK_AI_AGENT_INSTRUCTIONS).toContain("Never say you cannot create it from this chat")
    expect(ASK_AI_AGENT_INSTRUCTIONS).toContain("GHO borrowed here is repaid here")
  })
})

describe("market answers stay on this network", () => {
  const payload = {
    markets: [{ slug: "gho", symbol: "GHO" }],
    providerData: [
      { kind: "lending_market", source: "aave", key: "v3:43114:usdc", data: { symbol: "USDC", market: "AaveV3Avalanche" } },
      { kind: "dex_pool", source: "defillama", key: "x", data: { symbol: "ETH-USDC", project: "uniswap-v3" } },
      { kind: "token_price", source: "coingecko", key: "eth", data: { symbol: "ETH", priceUsd: 3000 } },
    ],
  }

  it("drops other protocols' mainnet rows from a question that does not name them", () => {
    const scoped = scopeMarketReference(payload, "Find ETH/USDC markets")
    expect(scoped.markets).toHaveLength(1)
    expect(scoped.providerData.map((row) => row.kind)).toEqual(["token_price"])
  })

  it("keeps a named protocol's rows, marked as reference", () => {
    const scoped = scopeMarketReference(payload, "What is the USDC rate on Aave?")
    const aave = scoped.providerData.find((row) => row.source === "aave") as { reference?: string }
    expect(aave.reference).toMatch(/reference/)
    expect(scoped.providerData.some((row) => row.source === "defillama")).toBe(false)
  })
})

describe("what the model reads of a connected wallet's portfolio", () => {
  it("keeps Umbrella stakes and loops (it said a 100 GHO stake was not there)", () => {
    const context = compactPortfolioContext({
      lend: [],
      borrow: [],
      liquid: [],
      umbrella: [{ symbol: "GHO", amount: 100, valueUsd: 99.96, state: "staked, in cooldown" }],
      loops: [{ pair: "USDC / USDe", debtUsd: 10 }],
    }) as { umbrella: unknown[]; loops: unknown[] }
    expect(context.umbrella).toEqual([expect.objectContaining({ symbol: "GHO", state: "staked, in cooldown" })])
    expect(context.loops).toHaveLength(1)
  })
})

/** The run wallet on 21 Dec: nothing pledged, LPs in the wallet, a 100 GHO stake and one open loop. */
const lps = [
  { pair: "USDC / DAI", venue: "Uniswap v4 Stable", marketId: "sepolia-market-3-7", valueUsd: 1_955.4, canBorrowUsd: 1_599.87 },
  { pair: "USDC / USDT", venue: "Uniswap v4 Stable", marketId: "sepolia-market-3-1", valueUsd: 1_979.715, canBorrowUsd: 1_619.76 },
  { pair: "USDC / WETH", venue: "Uniswap v3", marketId: "sepolia-market-1-9", valueUsd: 1_500, canBorrowUsd: 1_090.9 },
]
const holder: SandboxSnapshot = {
  ...wallet,
  borrow: [{ ...wallet.borrow[0]!, pair: "DAI / USDT", marketId: "sepolia-market-1-4" }],
  loops: [{ pair: "Stable Loop · USDC / USDT", collateralUsd: 3_959, debtUsd: 1_979, debtSymbol: "USDC", leverage: 2, healthFactor: 1.8, marketId: "sepolia-market-3-103--usdc" }],
  walletLps: lps,
}
const heldLps = (snapshot: SandboxSnapshot) => (sandboxPortfolio(snapshot) as unknown as { unpledgedLps: UnpledgedLp[] }).unpledgedLps

describe("the wallet's LPs (Ask AI said there were none)", () => {
  it("opens the Pledge card for 'can you pledge the LP that I have'", () => {
    for (const prompt of ["can you pledge the LP that I have", "Can you pledge the LP that I have?", "pledge my LP", "please pledge an LP for me", "I want to pledge my biggest LP"]) {
      expect(isPledgeRequest(prompt), prompt).toBe(true)
      expect(routeAskAITurn(prompt).tools, prompt).toEqual(["propose_action"])
      expect(pledgeAnswer(prompt, heldLps(holder)), prompt).toMatchObject({
        kind: "card",
        others: 2,
        proposal: { proposed: true, product: "borrow", kind: "supply", marketId: "sepolia-market-3-1", amount: "1979.71", label: "USDC / USDT" },
      })
    }
  })

  it("opens the card on the LP the question names", () => {
    const market = (prompt: string) => {
      const answer = pledgeAnswer(prompt, heldLps(holder))
      return answer.kind === "card" ? answer.lp.marketId : answer.kind
    }
    expect(market("pledge my USDC/DAI LP")).toBe("sepolia-market-3-7")
    expect(market("use my ETH USDC LP as collateral")).toBe("sepolia-market-1-9")
    expect(market("pledge my v3 LP")).toBe("sepolia-market-1-9")
    expect(market("pledge my smallest LP")).toBe("sepolia-market-1-9")
    // Not held: said plainly, never another LP's card.
    expect(market("pledge my WBTC/USDC LP")).toBe("none")
    // Points back at the chat with several LPs held: the model reads which one from the conversation.
    expect(market("can you pledge it")).toBe("choose")
    expect(pledgeAnswer("can you pledge it", heldLps({ ...holder, walletLps: lps.slice(0, 1) })).kind).toBe("card")
    expect(pledgeAnswer("pledge my LP", []).kind).toBe("none")
  })

  it("answers 'how much can I borrow if I pledge it' with a number, in one model call", () => {
    for (const prompt of ["how much can I borrow if I pledge it", "If I pledge my USDC/USDT LP how much can I borrow", "how much could I borrow against my LPs", "What is the most I can borrow if I pledge everything?"]) {
      expect(routeAskAITurn(prompt).tools, prompt).toEqual(["read_borrow_capacity"])
    }
    const read = sandboxBorrowCapacity(holder) as unknown as { unpledgedLps: UnpledgedLp[]; unpledgedLpTotals: unknown }
    expect(read.unpledgedLps[0]).toMatchObject({ pair: "USDC / USDT", canBorrowIfPledgedUsd: 1_619.76 })
    expect(read.unpledgedLpTotals).toEqual({ count: 3, valueUsd: 5_435.12, canBorrowIfPledgedUsd: 4_310.53 })
  })

  it("answers 'which LPs can I pledge' from the unpledged ones, never the pledged", () => {
    for (const prompt of ["which LPs can I pledge", "Which LPs can I pledge?", "what can I use as collateral", "Do I have any unpledged LPs?", "show me the LPs I can pledge"]) {
      const route = routeAskAITurn(prompt)
      expect(route.tools, prompt).toEqual(["read_portfolio"])
    }
    expect(heldLps(holder).map((row) => row.pair)).toEqual(["USDC / USDT", "USDC / DAI", "USDC / WETH"])
    expect(heldLps(holder).some((row) => row.pair === "DAI / USDT")).toBe(false)
  })

  it.each([
    ["Do I have a loop open?", ["read_portfolio"]],
    ["what LPs do I have in my wallet", ["read_portfolio"]],
    ["how much is my USDC/USDT LP worth", ["read_portfolio"]],
    ["Do I have anything staked in Umbrella?", ["read_portfolio"]],
    ["what positions do I have open right now", ["read_portfolio"]],
    ["can you borrow 10 usdc now", ["propose_action"]],
    ["close my loop", ["read_portfolio", "propose_action"]],
    ["can you collect my fees", ["read_portfolio", "propose_action"]],
    ["remove the LP I pledged", ["read_portfolio", "propose_action"]],
    ["What was my last transaction?", ["read_activity"]],
    ["how much can I borrow", ["read_borrow_capacity"]],
    ["am I going to get liquidated", ["read_position_risk"]],
    ["What is an LP?", ["search_avana_knowledge"]],
  ])("sends '%s' to %j", (prompt, tools) => {
    expect(routeAskAITurn(prompt).tools).toEqual(tools)
  })

  // #67: "my last 3 activities" said it could not see Activity, while "Can you show my recent
  // activity?" listed it. Every plain way of asking reads the Activity.
  it.each([
    "my last 3 activities",
    "Can you show my recent activity?",
    "show my last 5 transactions",
    "my recent activities",
    "what are my latest activities",
    "list my past transactions",
    "show my transaction history",
    "what did I do yesterday",
    "what have I done today",
    "what were my last moves",
    "last 3 transactions",
    "recent activity",
  ])("reads the Activity for '%s'", (prompt) => {
    expect(routeAskAITurn(prompt).tools).toEqual(["read_activity"])
  })

  // One transaction named by when or what is read from the Activity, never taken as a new request.
  it.each([
    "hey, I made a transaction at 2 a.m. Can you show me what was that transaction about?",
    "What was the swap I did yesterday?",
    "I swapped 100 USDC to GHO last night, what was the fee?",
    "I borrowed GHO this morning, how much was it?",
    "what did this transaction do 0x5c504ed432cb51138bcf09aa5e8a410dd4a1e204ef84bfed1be16dfba1b22060",
    "I sent a transaction earlier and it shows as done, what was it?",
  ])("reads the Activity for one transaction: '%s'", (prompt) => {
    expect(routeAskAITurn(prompt).tools).toEqual(["read_activity"])
  })

  it.each([
    ["Swap 100 USDC to GHO", ["propose_swap"]],
    ["I want to borrow 50 GHO", ["propose_action"]],
    ["What is a transaction fee?", ["search_avana_knowledge"]],
  ])("still sends '%s' to %j", (prompt, tools) => {
    expect(routeAskAITurn(prompt).tools).toEqual(tools)
  })

  it("gives the model the loop, the stake and the LPs, and never reads 'still loading' as none", () => {
    const context = compactPortfolioContext(sandboxPortfolio(holder)) as Record<string, unknown>
    expect(context.loops).toEqual([expect.objectContaining({ pair: "Stable Loop · USDC / USDT", debtUsd: 1_979 })])
    expect(context.umbrella).toHaveLength(1)
    expect(context.unpledgedLps).toHaveLength(3)
    const { walletLps: _walletLps, ...loading } = { ...holder, notReadYet: ["wallet LPs"] }
    const waiting = JSON.parse(JSON.stringify(compactPortfolioContext(sandboxPortfolio(loading)))) as Record<string, unknown>
    expect("unpledgedLps" in waiting).toBe(false)
    expect(waiting.notReadYet).toEqual(["wallet LPs"])
  })

  it("keeps an answer's cost flat: ten LPs cost less than the ids and long decimals they replace", () => {
    const tokens = Array.from({ length: 17 }, (_, i) => ({ symbol: `TOKEN${i}`, amount: 12_345.123456789012 + i, valueUsd: 12_000 }))
    const accounts = Array.from({ length: 3 }, (_, i) => ({ ...wallet.borrow[0]!, marketId: `sepolia-market-1-${i}` }))
    const full: SandboxSnapshot = { ...holder, wallet: tokens, borrow: accounts, walletLps: Array.from({ length: 10 }, (_, i) => ({ ...lps[0]!, marketId: `sepolia-market-3-${i}` })) }
    const size = (value: unknown) => JSON.stringify(value).length
    const { walletLps: _walletLps, ...without } = full
    const added = size(compactPortfolioContext(sandboxPortfolio(full))) - size(compactPortfolioContext(sandboxPortfolio(without)))
    // About 300 tokens for ten LPs beside a system prompt of several thousand.
    expect(added).toBeLessThan(1_400)
    expect(size(compactPortfolioContext(sandboxPortfolio(full)))).toBeLessThan(4_500)
  })
})
