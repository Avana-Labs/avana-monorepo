import { describe, expect, it } from "vitest"
import { chainMarketRows, sandboxMarketRowsFor } from "../sandbox-market-rows"
import { pageMarketsAnswer } from "@/convex/lib/askAI/sandboxSnapshot"

const CHAIN = 8453
const HUB = "0x12a18a0000000000000000000000000000000000"
const spokes = { stable: "0x00000000000000000000000000000000000000aa", blue: "0x00000000000000000000000000000000000000bb" }
const asset = (spoke: keyof typeof spokes, symbol: string, borrowAprPct: number) => ({
  slug: `${CHAIN}-${spoke}-${symbol.toLowerCase()}`, scope: "asset", symbol, chainId: CHAIN, spokeId: spokes[spoke], hubId: HUB, hubAssetKey: `${CHAIN}:${HUB}:${symbol}`,
  hubLiquidityUsd: 1_000_000, suppliedUsd: 1_000_000, borrowedUsd: 40_000, availableUsd: 960_000, utilizationPct: 4, supplyApyPct: 0.1, borrowAprPct, reserveFactorPct: 10, tvlUsd: 0, volumeUsd: 0, feesUsd: 0,
})
const pool = (spoke: keyof typeof spokes, venueLabel: string, symbols: [string, string], maxLtvPct: number, premiumBps: number) => ({
  slug: `${CHAIN}-${symbols.join("-").toLowerCase()}`, scope: "pool", name: symbols.join(" / "), chainId: CHAIN, spokeId: spokes[spoke], venueLabel,
  visuals: symbols.map((symbol) => ({ symbol, shortLabel: symbol, bgClassName: "", textClassName: "" })), maxLtvPct, premiumBps,
  suppliedUsd: 0, borrowedUsd: 0, availableUsd: 0, utilizationPct: 0, supplyApyPct: 0, borrowAprPct: 0, tvlUsd: 0, volumeUsd: 0, feesUsd: 0,
})
const LIST = [
  asset("blue", "GHO", 3), asset("blue", "USDC", 3.5), asset("stable", "GHO", 5), asset("stable", "USDC", 6),
  pool("blue", "Uniswap v3 Blue-Chip", ["AAVE", "WETH"], 75, 5000),
  pool("stable", "Uniswap v4 Stable", ["GHO", "USDC"], 90, 1300),
  pool("stable", "Uniswap v4 Stable", ["USDC", "USDT"], 90, 1100),
]

describe("the LP markets sent for the lowest-risk LP", () => {
  it.each(["Which LP is the safest?", "What's the lowest-risk LP to borrow against?", "¿Cuál es el LP más seguro?"])("%s", async (prompt) => {
    const rows = await chainMarketRows(prompt, { list: async () => LIST, loops: async () => [] })
    expect(rows.map((row) => row.collateral)).toEqual(["USDC / USDT", "GHO / USDC", "AAVE / WETH"])
    expect(rows[0]!.maxLtvPct).toBe(81)
    expect(pageMarketsAnswer(rows, prompt).note.join("\n")).toContain("highest Max LTV is 81%: USDC / USDT on Uniswap v4 Stable, GHO / USDC")
  })

  it("prices the asset they borrow, and keeps to the token named beside LP", () => {
    const usdc = sandboxMarketRowsFor("What is the safest LP to borrow USDC against?", LIST, [])
    expect(usdc.map((row) => row.name)).toEqual(["USDC", "USDC", "USDC"])
    expect(sandboxMarketRowsFor("What is the safest WETH LP to borrow USDC against?", LIST, []).map((row) => row.collateral)).toEqual(["AAVE / WETH"])
  })

  it("sends the borrow rows for a premium asked in Spanish", async () => {
    const prompt = "¿Qué prima de riesgo tiene GHO con LPs estables?"
    const rows = await chainMarketRows(prompt, { list: async () => LIST, loops: async () => [] })
    expect(pageMarketsAnswer(rows, prompt).note.join("\n")).toMatch(/GHO on Uniswap v4 Stable \+0\.\d\d% to \+0\.\d\d%/)
  })
})
