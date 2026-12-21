import { describe, expect, it } from "vitest"
import { routeAskAITurn } from "../../convex/lib/askAI/domainGate"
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

describe("Ask AI answers from the wallet's own position read (17 Dec run)", () => {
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
  it("keeps Umbrella stakes and loops (it said a 100 GHO stake was not there, 21 Dec)", () => {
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
