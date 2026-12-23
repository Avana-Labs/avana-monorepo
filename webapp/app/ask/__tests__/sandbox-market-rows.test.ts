import { describe, expect, it } from "vitest"
import { marketRowsForOlderBackend, sandboxMarketRows, sandboxMarketRowsFor } from "../sandbox-market-rows"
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

  it("sends the USDC Earn row at the APY the Earn page shows (23 Dec QA: 'I don't have the USDC supply APY')", async () => {
    const rows = await sandboxMarketRows("What is the USDC supply APY on Earn?")
    const earn = rows.find((row) => row.kind === "earn" && row.name === "USDC")
    // The Earn list row's own APY (3.63% on 23 Dec), the figure the Earn page shows.
    const { resolveSnapshotQuery } = await import("@sandbox/app/lib/sandbox-data/snapshot-resolver")
    const list = (await resolveSnapshotQuery("markets:listMarketSnapshots")) as Array<{ scope: string; slug: string; supplyApyPct: number }>
    expect(earn?.supplyApyPct).toBe(list.find((row) => row.scope === "lend" && row.slug === "usdc")!.supplyApyPct)
    expect(earn?.supplyApyPct).toBeGreaterThan(0)
  })

  it("keeps a named token's Earn row past the row limit", () => {
    const spokes = Array.from({ length: 45 }, (_, i) => ({ scope: "asset", slug: `s${i}:usdc`, symbol: "USDC", borrowAprPct: 1 + i / 100 }))
    const rows = sandboxMarketRowsFor("USDC rates", [...spokes, { scope: "lend", slug: "usdc", symbol: "USDC", supplyApyPct: 3.63 }], [])
    expect(rows).toHaveLength(SANDBOX_SNAPSHOT_LIMITS.rows)
    expect(rows.at(-1)).toMatchObject({ kind: "earn", slug: "usdc", supplyApyPct: 3.63 })
  })

  it("sends every Loop market with the Loop list's net APY and leverage, and its borrow cost as an APY (23 Dec QA)", async () => {
    const rows = await sandboxMarketRows("Which Loop market has the highest net APY, at what leverage, and what does it cost to borrow?")
    const loops = rows.filter((row) => row.kind === "loop")
    expect(loops).toHaveLength(20)
    // The Loop list's own figures, its best first (ETH / USDT 83.10% at 2.55× on 23 Dec).
    const { resolveSnapshotQuery } = await import("@sandbox/app/lib/sandbox-data/snapshot-resolver")
    const { sandboxLoopMarkets } = await import("@/app/lib/sandbox-mode/loop-markets")
    const best = sandboxLoopMarkets(await resolveSnapshotQuery("markets:listMultiplyMarketSnapshots")).sort((a, b) => b.netApyAtMax - a.netApyAtMax)[0]!
    expect(loops[0]).toMatchObject({
      name: best.pairLabel,
      netApyPct: Math.round(best.netApyAtMax * 10_000) / 100,
      targetLeverage: Math.round(best.targetLeverage! * 100) / 100,
    })
    for (const row of loops) {
      expect(row.borrowApyPct).toBeGreaterThan(0)
      // A Loop's borrow cost is an APY, never sent under an APR's name.
      expect(row).not.toHaveProperty("borrowAprPct")
      expect(row.drawCapUsd).toBeGreaterThan(0)
      expect(row.borrowedUsd).toBeGreaterThanOrEqual(0)
    }
    const top = loops.map((row) => row.netApyPct ?? 0)
    expect([...top].sort((a, b) => b - a)).toEqual(top)
    expect(() => assertSandboxSnapshotBounds({ markets: rows } as unknown as SandboxSnapshot)).not.toThrow()
  })

  it("sends a backend from before the Loop figures the rows it takes", () => {
    const older = marketRowsForOlderBackend([
      { kind: "loop", name: "ETH / USDT", slug: "eth-usdt--usdt", netApyPct: 83.1, targetLeverage: 2.55, borrowApyPct: 3.77, maxLeverage: 3.7 },
      { kind: "earn", name: "USDC", slug: "usdc", supplyApyPct: 3.63 },
    ])
    expect(older).toEqual([
      { kind: "loop", name: "ETH / USDT", slug: "eth-usdt--usdt", borrowAprPct: 3.77, maxLeverage: 3.7 },
      { kind: "earn", name: "USDC", slug: "usdc", supplyApyPct: 3.63 },
    ])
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
        positions: [{ where: "ETH / GHO · Blue-chip Loop", exposed: true, healthFactorBefore: 2.43, healthFactorAfter: 2.2, collateralUsd: 32_000, collateralAfterUsd: 29_900 }],
      },
    })!
    expect(card.metrics?.find((metric) => metric.label === "Lowest health factor")).toMatchObject({ value: "1.80" })
    expect(card.rows?.[0]?.cells[1]).toBe("2.43 → 2.20")
    // The pair leads and draws its icons; both collateral figures keep one decimal ("$32K" beside "$29.9K", 22 Dec QA).
    expect(card.rows?.[0]?.icons).toEqual(["ETH", "GHO"])
    expect(card.rows?.[0]?.cells[2]).toBe("$32.0K → $29.9K")
  })

  it("writes every rate with two decimals, as the pages do", () => {
    const card = buildFinancialCard("market", { markets: [{ symbol: "USDC", supplyApyPct: 4.8, tvlUsd: 1_000_000 }], providerData: [] })!
    expect(card.rows?.[0]?.cells[1]).toBe("4.80% supply")
  })
})
