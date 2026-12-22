import { describe, expect, it } from "vitest"
import { sandboxMarketRows, sandboxMarketRowsFor } from "../sandbox-market-rows"
import { buildFinancialCard, marketIcons } from "../ask-ai-page-client"
import { SANDBOX_SNAPSHOT_LIMITS, assertSandboxSnapshotBounds, type SandboxSnapshot } from "@/convex/lib/askAI/sandboxSnapshot"

const LIST = [
  { scope: "pool", slug: "p1", symbol: "WETH/USDC", spokeId: "uni-v3-bluechip", venueLabel: "Uniswap v3 Blue-Chip LPs" },
  { scope: "asset", slug: "uni-v3-bluechip:wbtc", symbol: "WBTC", spokeId: "uni-v3-bluechip", borrowAprPct: 3.1, borrowedUsd: 4_970_000, suppliedUsd: 7_160_000, availableUsd: 2_190_000, utilizationPct: 69.4 },
  { scope: "asset", slug: "uni-v2:wbtc", symbol: "WBTC", spokeId: "uni-v2", borrowAprPct: 4, borrowedUsd: 7_308_026, suppliedUsd: 10_799_507 },
  { scope: "asset", slug: "uni-v2:usdc", symbol: "USDC", spokeId: "uni-v2", borrowAprPct: 2 },
  { scope: "lend", slug: "wbtc", symbol: "WBTC", supplyApyPct: 0.4, suppliedUsd: 20_000_000 },
]

describe("the Sandbox markets Ask AI is sent", () => {
  it("puts the asset a question names first, cheapest Spoke first, with its Spoke, borrowed and draw cap", () => {
    const rows = sandboxMarketRowsFor("What is the cheapest place to borrow WBTC right now?", LIST, [])
    expect(rows.map((row) => row.slug)).toEqual(["uni-v3-bluechip:wbtc", "uni-v2:wbtc", "wbtc"])
    expect(rows[0]).toEqual({
      kind: "borrow",
      name: "WBTC",
      slug: "uni-v3-bluechip:wbtc",
      spoke: "Uniswap v3 Blue-Chip",
      borrowAprPct: 3.1,
      borrowedUsd: 4_970_000,
      drawCapUsd: 7_160_000,
      availableUsd: 2_190_000,
      utilizationPct: 69.4,
    })
    // A figure the list does not carry is left out, never sent as zero.
    expect(rows[1]).not.toHaveProperty("utilizationPct")
  })

  it("sends the cheapest Spokes and best Earn rates when the question names no token", () => {
    const rows = sandboxMarketRowsFor("Where is borrowing cheapest?", LIST, [])
    expect(rows.map((row) => row.slug)).toEqual(["uni-v2:usdc", "uni-v3-bluechip:wbtc", "uni-v2:wbtc", "wbtc"])
  })

  it("reads the real Sandbox list within the snapshot's bounds, and carries the Loop markets' ids", async () => {
    const rows = await sandboxMarketRows("Loop ETH / GHO at 2x, or borrow WBTC?")
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.length).toBeLessThanOrEqual(SANDBOX_SNAPSHOT_LIMITS.rows)
    const wbtc = rows.filter((row) => row.kind === "borrow" && row.name === "WBTC")
    expect(wbtc.length).toBeGreaterThan(0)
    for (const row of wbtc) {
      expect(row.spoke).toBeTruthy()
      expect(row.drawCapUsd).toBeGreaterThan(row.borrowedUsd ?? 0)
    }
    const loop = rows.find((row) => row.kind === "loop" && /ETH \/ GHO/i.test(row.name))
    expect(loop?.slug).toMatch(/--gho$/)
    const shot = { markets: rows } as unknown as SandboxSnapshot
    expect(() => assertSandboxSnapshotBounds(shot)).not.toThrow()
  })
})

describe("the Market results card for Sandbox markets", () => {
  it("shows each Spoke's borrowed and draw cap, never the draw cap as TVL", () => {
    const card = buildFinancialCard("market", {
      simulated: true,
      markets: [
        { kind: "borrow", scope: "asset", slug: "uni-v3-bluechip:wbtc", symbol: "WBTC", venueLabel: "Uniswap v3 Blue-Chip", borrowAprPct: 3.63, tvlUsd: 7_162_760, borrowedUsd: 4_966_673, drawCapUsd: 7_162_760 },
        { kind: "earn", scope: "lend", slug: "wbtc", symbol: "WBTC", supplyApyPct: 2.58, tvlUsd: 14_370_000, suppliedUsd: 14_370_000, borrowedUsd: 10_490_000 },
        { kind: "loop", scope: "multiply", slug: "cbbtc-wbtc--wbtc", symbol: "cbBTC / WBTC", venueLabel: "Uniswap v4 Loop Smart", borrowAprPct: 3.94 },
      ],
      providerData: [],
    })!
    expect(card.columns).toEqual(["Market", "Rate", "Borrowed", "Draw cap", "Venue"])
    expect(card.rows!.map((row) => row.cells)).toEqual([
      ["WBTC", "3.63% borrow", "$4.97M", "$7.16M", "Uniswap v3 Blue-Chip"],
      ["WBTC", "2.58% supply", "$10.49M", "—", "Avana"],
      ["cbBTC / WBTC", "3.94% borrow", "—", "—", "Uniswap v4 Loop Smart"],
    ])
  })

  it("keeps the TVL column for chain markets", () => {
    const card = buildFinancialCard("market", { markets: [{ symbol: "USDC", supplyApyPct: 4, tvlUsd: 1_000_000 }], providerData: [] })!
    expect(card.columns).toContain("TVL")
  })
})

describe("the stress test card (22 Dec localhost)", () => {
  it("writes health factors with two decimals and draws both tokens of a weighted pool", () => {
    expect(marketIcons("80/20 AURA/WETH")).toEqual(["AURA", "WETH"])
    expect(marketIcons("ETH / GHO")).toEqual(["ETH", "GHO"])
    const card = buildFinancialCard("stress_position", {
      stress: {
        shocks: [{ symbol: "ETH", changePct: -20 }],
        lowestHealthFactorBefore: 1.8,
        lowestHealthFactorAfter: 1.8,
        positions: [{ where: "Blue-chip Loop · ETH / GHO", exposed: true, healthFactorBefore: 2.43, healthFactorAfter: 2.2, collateralUsd: 30_000, collateralAfterUsd: 26_900 }],
      },
    })!
    expect(card.metrics?.find((metric) => metric.label === "Lowest health factor")).toMatchObject({ value: "1.80" })
    expect(card.rows?.[0]?.cells[1]).toBe("2.43 → 2.20")
  })
})
