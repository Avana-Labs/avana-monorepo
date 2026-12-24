import { describe, expect, it } from "vitest"
import { earnApyFigures } from "@/app/lib/lend-system/earn-apy"
import { marketRowsForOlderBackend, sandboxMarketRows, sandboxMarketRowsFor } from "../sandbox-market-rows"
import { buildFinancialCard, marketIcons } from "../ask-ai-page-client"
import { SANDBOX_SNAPSHOT_LIMITS, assertSandboxSnapshotBounds, pageMarketsAnswer, type SandboxSnapshot } from "@/convex/lib/askAI/sandboxSnapshot"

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
      // The Borrow list's figure: the APR as the APY it compounds to, never the bare APR.
      borrowApyPct: 3.15,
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

  it("finds the LP a question names in either token order, ETH as WETH, ahead of other pairs of those tokens", async () => {
    for (const prompt of ["max USDC against my cbBTC/WETH LP", "max USDC against my ETH/cbBTC LP"]) {
      const rows = await sandboxMarketRows(prompt)
      expect(rows.length).toBeGreaterThan(0)
      expect(new Set(rows.map((row) => row.collateral))).toEqual(new Set(["cbBTC / WETH", "WETH / cbBTC"]))
      expect(rows.every((row) => row.name === "USDC" && row.borrowApyPct! > 0)).toBe(true)
    }
    const staked = await sandboxMarketRows("borrow against my weETH/ETH LP")
    expect(staked[0]!.collateral).toBe("weETH / WETH")
  })

  it("leaves the list totals and Spoke LPs out for an older backend", () => {
    const [row] = marketRowsForOlderBackend([
      { kind: "earn", name: "USDC", slug: "usdc", supplyApyPct: 3, listCount: 16, listSuppliedUsd: 1, listBorrowedUsd: 1, collaterals: ["WETH / cbBTC"] },
    ])
    expect(row).toEqual({ kind: "earn", name: "USDC", slug: "usdc", supplyApyPct: 3 })
  })

  it("sends the USDC Earn row at the APY the Earn page shows (23 Dec QA: 'I don't have the USDC supply APY')", async () => {
    const rows = await sandboxMarketRows("What is the USDC supply APY on Earn?")
    const earn = rows.find((row) => row.kind === "earn" && row.name === "USDC")
    // The Earn list row's own APY (3.63% on 23 Dec), the figure the Earn page shows.
    const { resolveSnapshotQuery } = await import("@sandbox/app/lib/sandbox-data/snapshot-resolver")
    const list = (await resolveSnapshotQuery("markets:listMarketSnapshots")) as Array<{ scope: string; slug: string; supplyApyPct: number; riskPremiumApyPct?: number }>
    const usdc = list.find((row) => row.scope === "lend" && row.slug === "usdc")!
    // The Earn headline: the base Deposit APY, the premium on top (owner, 23 Dec).
    expect(earn?.supplyApyPct).toBe(earnApyFigures(usdc.supplyApyPct, usdc.riskPremiumApyPct).baseApyPct)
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

  it("sends every GHO Spoke the Hub page lists, at the Borrow list's APY and risk premium (22 Dec review)", async () => {
    const rows = await sandboxMarketRows("What does it cost to borrow GHO?")
    const gho = rows.filter((row) => row.kind === "borrow" && row.name === "GHO")
    const { resolveSnapshotQuery } = await import("@sandbox/app/lib/sandbox-data/snapshot-resolver")
    const { isOffHubSpokeRow } = await import("@sandbox/app/lib/sandbox-data/hub-spoke-ledger")
    const { emptyBorrowSystemState, mergeConvexMarketSnapshots } = await import("@/app/lib/borrow-system/market-hydration")
    const { selectBorrowableAssets } = await import("@/app/lib/borrow-system/selectors")
    const { borrowApyFigures } = await import("@/app/lib/borrow-market-rows")
    const list = (await resolveSnapshotQuery("markets:listMarketSnapshots")) as Array<{ scope: string; slug: string; symbol: string; chainId?: number }>
    // No Solana Spoke: the GHO Hub page lists only the Spokes that lend from it.
    const hubSpokes = list.filter((row) => row.scope === "asset" && row.symbol === "GHO" && !isOffHubSpokeRow(row))
    expect(gho.map((row) => row.slug).sort()).toEqual(hubSpokes.map((row) => row.slug).sort())
    expect(list.some((row) => row.scope === "asset" && row.symbol === "GHO" && isOffHubSpokeRow(row))).toBe(true)
    // Each at the figures the Borrow list draws for it.
    const state = mergeConvexMarketSnapshots(emptyBorrowSystemState("w", 0), list as never)
    const page = new Map(selectBorrowableAssets(state, "w").map((asset) => [asset.id, borrowApyFigures(asset.borrowApr, asset.riskPremiumAprPct)]))
    // No collateral named: the base APY and the range of premiums by collateral, the list's green "+min–max%".
    const ranges = new Map(selectBorrowableAssets(state, "w").map((asset) => [asset.id, asset.riskPremiumRange]))
    for (const row of gho) {
      expect(row).not.toHaveProperty("borrowAprPct")
      expect(row.borrowApyPct).toBe(page.get(row.slug)!.apyPct)
      const range = ranges.get(row.slug)
      // One "+X%" where every collateral pays the same, as `riskPremiumRangeLabel` writes it.
      if (range && range.maxPct - range.minPct >= 0.005)
        expect([row.riskPremiumMinPct, row.riskPremiumMaxPct]).toEqual([range.minPct, range.maxPct])
      else expect(row.riskPremiumPct).toBe(range ? range.maxPct : page.get(row.slug)!.premiumApyPct)
    }
    expect(gho.some((row) => (row.riskPremiumMaxPct ?? row.riskPremiumPct ?? 0) > 0)).toBe(true)
  })

  // 23 Dec review, Sepolia: "best Loop by net APY is USDC / WETH at 17.85%" while the Loop page's top was USDT / WETH
  // 20.12%, and "its Max LTV isn't provided".
  it("ranks a best-Loop question over every Loop, whatever token it also names, each with its Max LTV", async () => {
    const rows = await sandboxMarketRows("What is the best Loop right now, and what is the USDC deposit APY?")
    const loops = rows.filter((row) => row.kind === "loop")
    const { resolveSnapshotQuery } = await import("@sandbox/app/lib/sandbox-data/snapshot-resolver")
    const { sandboxLoopMarkets } = await import("@/app/lib/sandbox-mode/loop-markets")
    const every = sandboxLoopMarkets(await resolveSnapshotQuery("markets:listMultiplyMarketSnapshots"))
    expect(loops).toHaveLength(every.length)
    const best = [...every].sort((a, b) => b.netApyAtMax - a.netApyAtMax)[0]!
    expect(loops[0]).toMatchObject({ name: best.pairLabel, maxLtvPct: Math.round(best.collateralFactor * 1000) / 10 })
    for (const row of loops) expect(row.maxLtvPct).toBeGreaterThan(0)
    expect(rows.some((row) => row.kind === "earn" && row.name === "USDC")).toBe(true)
  })

  // 23 Dec review, Sepolia: "GHO has no deposit APY listed" beside the Earn page's 2.37% +0.55%.
  it("sends every named token's Earn row, not only the first", async () => {
    const rows = await sandboxMarketRows("What are the GHO and USDC borrow and deposit rates?")
    const earn = rows.filter((row) => row.kind === "earn").map((row) => row.name)
    expect(earn).toEqual(expect.arrayContaining(["GHO", "USDC"]))
  })

  // 23 Dec review, Sepolia: a one-market question drew 32 rows of every GHO and USDC Spoke, no pool named.
  it("answers a one-market question with that market's rows alone, each naming its pool", async () => {
    const { resolveSnapshotQuery } = await import("@sandbox/app/lib/sandbox-data/snapshot-resolver")
    const list = (await resolveSnapshotQuery("markets:listMarketSnapshots")) as Array<{ scope: string; name?: string; symbol?: string }>
    const pair = (list.find((row) => row.scope === "pool" && /\//.test(row.name ?? row.symbol ?? ""))!.name ?? "").replace(/\s+LPs?$/i, "")
    const [a, b] = pair.split("/").map((token) => token.trim())
    const rows = await sandboxMarketRows(`What does borrowing cost on the ${a} / ${b} market?`)
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(row).toMatchObject({ kind: "borrow", collateral: expect.stringMatching(new RegExp(`${a}\\s*/\\s*${b}`, "i")) })
    // Two tokens on their own still get their Spokes.
    const spokes = await sandboxMarketRows(`What are the ${a} and ${b} borrow rates?`)
    expect(spokes.some((row) => row.kind === "borrow" && !row.collateral)).toBe(true)
  })

  it("keeps a token's Earn row, and the pledged total, when one question asks of a deposit and a pool", async () => {
    const question = "GHO deposit APY and total GHO deposited? And for the GHO / USDC collateral market: total pledged and max LTV?"
    const rows = await sandboxMarketRows(question)
    expect(rows.some((row) => row.kind === "earn" && row.name === "GHO")).toBe(true)
    expect(rows.find((row) => row.collateral)?.pledgedUsd).toBeGreaterThan(0)
    const answer = pageMarketsAnswer(rows, question)
    expect(answer.markets.some((row) => row.kind === "earn" && row.symbol === "GHO")).toBe(true)
    expect(answer.markets.some((row) => "pledgedUsd" in row)).toBe(true)
  })

  it("sends a backend from before the Loop figures the rows it takes", () => {
    const older = marketRowsForOlderBackend([
      { kind: "loop", name: "ETH / USDT", slug: "eth-usdt--usdt", netApyPct: 83.1, targetLeverage: 2.55, borrowApyPct: 3.77, maxLeverage: 3.7 },
      { kind: "earn", name: "USDC", slug: "usdc", supplyApyPct: 3.63 },
      { kind: "borrow", name: "GHO", slug: "a:gho", borrowApyPct: 5.02, riskPremiumPct: 0.51 },
    ])
    expect(older).toEqual([
      { kind: "loop", name: "ETH / USDT", slug: "eth-usdt--usdt", borrowAprPct: 3.77, maxLeverage: 3.7 },
      { kind: "earn", name: "USDC", slug: "usdc", supplyApyPct: 3.63 },
      { kind: "borrow", name: "GHO", slug: "a:gho", borrowAprPct: 5.02 },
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
    // An APR saved before rows carried the APY reads as the APY the pages quote (3.63% APR = 3.70% APY). The Hub's
    // Earn row is left out beside its Spokes: a GHO borrow card ended with "GHO 5.05% APY — Avana" (23 Dec deep dive).
    expect(card.rows!.map((row) => row.cells)).toEqual([
      ["WBTC", "3.70% APY", "$4.97M", "$7.16M", "Uniswap v3 Blue-Chip"],
      ["cbBTC / WBTC", "4.02% borrow APY", "—", "—", "Uniswap v4 Loop Smart"],
    ])
  })

  it("answers an Earn question with Asset, Deposit APY, Deposits and Utilization, best APY first (23 Dec review)", () => {
    const card = buildFinancialCard("market", {
      simulated: true,
      markets: [
        { kind: "earn", scope: "lend", slug: "usdc", symbol: "USDC", supplyApyPct: 3.63, suppliedUsd: 20_000_000, utilizationPct: 71.2 },
        { kind: "earn", scope: "lend", slug: "gho", symbol: "GHO", supplyApyPct: 5.18, tvlUsd: 9_000_000, suppliedUsd: 9_000_000 },
      ],
      providerData: [],
    })!
    expect(card.columns).toEqual(["Asset", "Deposit APY", "Deposits", "Utilization"])
    expect(card.rows!.map((row) => row.cells)).toEqual([
      ["GHO", "5.18%", "$9.00M", "—"],
      ["USDC", "3.63%", "$20.00M", "71.20%"],
    ])
  })

  it("drops a figure column no Earn row has", () => {
    const card = buildFinancialCard("market", {
      simulated: true,
      markets: [{ kind: "earn", scope: "lend", slug: "usdc", symbol: "USDC", supplyApyPct: 3.63, suppliedUsd: 20_000_000 }],
      providerData: [],
    })!
    expect(card.columns).toEqual(["Asset", "Deposit APY", "Deposits"])
  })

  it("states the leverage each Loop's Net APY is at (23 Dec review: ETH / GHO 71.23% beside Portfolio's 1.50×)", () => {
    const card = buildFinancialCard("market", {
      simulated: true,
      markets: [
        { kind: "loop", scope: "multiply", slug: "eth-gho--gho", symbol: "ETH / GHO", venueLabel: "Uniswap v4 Loop Blue-Chip", netApyPct: 71.23, apyPct: 71.23, targetLeverage: 2.4, borrowApyPct: 4.1 },
        { kind: "loop", scope: "multiply", slug: "eth-usdt--usdt", symbol: "ETH / USDT", venueLabel: "Uniswap v4 Loop Blue-Chip", netApyPct: 60.5, apyPct: 60.5, targetLeverage: 2.55, borrowApyPct: 3.77 },
      ],
      providerData: [],
    })!
    expect(card.columns).toEqual(["Market", "Net APY", "Leverage", "Borrow APY", "Venue"])
    expect(card.rows![0]!.cells).toEqual(["ETH / GHO", "71.23%", "2.40×", "4.10%", "Uniswap v4 Loop Blue-Chip"])
  })

  it("writes a Spoke's rate as the Borrow list does: its APY, then the risk premium's +X%", () => {
    const card = buildFinancialCard("market", {
      simulated: true,
      markets: [
        { kind: "borrow", scope: "asset", slug: "a:gho", symbol: "GHO", venueLabel: "Aerodrome Slipstream", borrowApyPct: 5.02, riskPremiumPct: 2.54, borrowedUsd: 1_000_000, drawCapUsd: 2_000_000 },
        { kind: "borrow", scope: "asset", slug: "b:gho", symbol: "GHO", venueLabel: "Uniswap v3 Stable", borrowApyPct: 5.02 },
      ],
      providerData: [],
    })!
    expect(card.rows!.map((row) => row.cells[1])).toEqual(["5.02% APY +2.54%", "5.02% APY"])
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
    expect(card.rows?.[0]?.cells[2]).toBe("$32.00K → $29.90K")
  })

  it("writes every rate with two decimals, as the pages do", () => {
    const card = buildFinancialCard("market", { markets: [{ symbol: "USDC", supplyApyPct: 4.8, tvlUsd: 1_000_000 }], providerData: [] })!
    expect(card.rows?.[0]?.cells[1]).toBe("4.80% APY")
  })
})
