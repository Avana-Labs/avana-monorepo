import { describe, expect, it } from "vitest"
import { earnApyFigures } from "@/app/lib/lend-system/earn-apy"
import { maxLtvPctFromCollateralFactor, shownMaxLtvPct } from "@/app/lib/borrow-market-rows"
import { sandboxMarketRows, sandboxMarketRowsFor } from "../sandbox-market-rows"
import { emptyBorrowSystemState, mergeConvexMarketSnapshots, type ConvexMarketSnapshot } from "@/app/lib/borrow-system/market-hydration"
import { selectBorrowMarketSummaries } from "@/app/lib/borrow-system/selectors"
import { buildFinancialCard } from "../ask-ai-page-client"
import { marketIcons } from "../components/ask-ai-card"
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
      // Its page, for the answer to link it.
      path: "/borrow/sandbox/borrowable/uniswap-v3-blue-chip/wbtc",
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

  it("carries the Borrow page's Collateral pledged on each Borrow row, as its header adds it up", async () => {
    const rows = await sandboxMarketRows("What's the weather, and what is the total collateral pledged?")
    const { resolveSnapshotQuery } = await import("@sandbox/app/lib/sandbox-data/snapshot-resolver")
    const { emptyBorrowSystemState, mergeConvexMarketSnapshots } = await import("@/app/lib/borrow-system/market-hydration")
    const { buildBorrowPageData } = await import("@/app/lib/borrow-system/read-model")
    const listed = (await resolveSnapshotQuery("markets:listBorrowMarketSnapshots")) as never[]
    const header = buildBorrowPageData(mergeConvexMarketSnapshots(emptyBorrowSystemState("w", 0), listed), "w").heroMetrics.totalTvlUsd
    const borrow = rows.filter((row) => row.kind === "borrow")
    expect(header).toBeGreaterThan(0)
    expect(borrow.length).toBeGreaterThan(0)
    expect(borrow.every((row) => row.listSuppliedUsd !== undefined && Math.abs(row.listSuppliedUsd - header) < 0.01)).toBe(true)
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

  it("sends the USDC Earn row at the APY the Earn page shows ('I don't have the USDC supply APY')", async () => {
    const rows = await sandboxMarketRows("What is the USDC supply APY on Earn?")
    const earn = rows.find((row) => row.kind === "earn" && row.name === "USDC")
    // The Earn list row's own APY (3.63%), the figure the Earn page shows.
    const { resolveSnapshotQuery } = await import("@sandbox/app/lib/sandbox-data/snapshot-resolver")
    const list = (await resolveSnapshotQuery("markets:listMarketSnapshots")) as Array<{ scope: string; slug: string; supplyApyPct: number; riskPremiumApyPct?: number }>
    const usdc = list.find((row) => row.scope === "lend" && row.slug === "usdc")!
    // The Earn headline: the base Deposit APY, the premium on top.
    expect(earn?.supplyApyPct).toBe(earnApyFigures(usdc.supplyApyPct, usdc.riskPremiumApyPct).baseApyPct)
    expect(earn?.supplyApyPct).toBeGreaterThan(0)
  })

  it("keeps a named token's Earn row past the row limit", () => {
    const spokes = Array.from({ length: 45 }, (_, i) => ({ scope: "asset", slug: `s${i}:usdc`, symbol: "USDC", borrowAprPct: 1 + i / 100 }))
    const rows = sandboxMarketRowsFor("USDC rates", [...spokes, { scope: "lend", slug: "usdc", symbol: "USDC", supplyApyPct: 3.63 }], [])
    expect(rows).toHaveLength(SANDBOX_SNAPSHOT_LIMITS.rows)
    expect(rows.at(-1)).toMatchObject({ kind: "earn", slug: "usdc", supplyApyPct: 3.63 })
  })

  it("sends every Loop market with the Loop list's net APY and leverage, and its borrow cost as an APY", async () => {
    const rows = await sandboxMarketRows("Which Loop market has the highest net APY, at what leverage, and what does it cost to borrow?")
    const loops = rows.filter((row) => row.kind === "loop")
    expect(loops).toHaveLength(20)
    // The Loop list's own figures, its best first (ETH / USDT 83.10% at 2.55×).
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

  it("sends every GHO Spoke the Hub page lists, at the Borrow list's APY and risk premium", async () => {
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

  // "best Loop by net APY is USDC / WETH at 17.85%" while the Loop page's top was USDT / WETH
  // 20.12%, and "its Max LTV isn't provided".
  it("ranks a best-Loop question over every Loop, whatever token it also names, each with its Max LTV", async () => {
    const rows = await sandboxMarketRows("What is the best Loop right now, and what is the USDC deposit APY?")
    const loops = rows.filter((row) => row.kind === "loop")
    const { resolveSnapshotQuery } = await import("@sandbox/app/lib/sandbox-data/snapshot-resolver")
    const { sandboxLoopMarkets } = await import("@/app/lib/sandbox-mode/loop-markets")
    const every = sandboxLoopMarkets(await resolveSnapshotQuery("markets:listMultiplyMarketSnapshots"))
    expect(loops).toHaveLength(every.length)
    const best = [...every].sort((a, b) => b.netApyAtMax - a.netApyAtMax)[0]!
    // The Loop page's Max LTV, never the raw collateral factor, and its "Liquidation at".
    const threshold = (best.liquidationThreshold ?? best.collateralFactor) * 100
    expect(loops[0]).toMatchObject({ name: best.pairLabel, maxLtvPct: shownMaxLtvPct(maxLtvPctFromCollateralFactor(best.collateralFactor * 100, threshold)), liquidationThresholdPct: Math.round(threshold * 10) / 10 })
    for (const row of loops) expect(row.maxLtvPct).toBeGreaterThan(0)
    expect(rows.some((row) => row.kind === "earn" && row.name === "USDC")).toBe(true)
  })

  // A one-market question drew 32 rows of every GHO and USDC Spoke, no pool named.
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

  // Asked about a pair's Leverage market, the card listed the Borrow Spokes that take the pair's LP.
  it("answers a pair's Leverage question with its Leverage markets, each sized by its deposits", async () => {
    const { resolveSnapshotQuery } = await import("@sandbox/app/lib/sandbox-data/snapshot-resolver")
    const { sandboxLoopMarkets } = await import("@/app/lib/sandbox-mode/loop-markets")
    const loops = sandboxLoopMarkets(await resolveSnapshotQuery("markets:listMultiplyMarketSnapshots"))
    const withPool = await Promise.all(
      loops.map(async (market) => {
        const [a, b] = market.pairLabel.split("/").map((token) => token.trim())
        const rows = await sandboxMarketRows(`What is the borrow APY against my ${a} / ${b} LP?`)
        return rows.some((row) => row.collateral) ? market : null
      }),
    )
    const market = withPool.find(Boolean)!
    const [a, b] = market.pairLabel.split("/").map((token) => token.trim())
    const question = `What is the GHO deposit APY, and the Borrow APY against a ${a} / ${b} Leverage position?`
    const rows = await sandboxMarketRows(question)
    expect(rows.some((row) => row.collateral)).toBe(false)
    const levered = rows.filter((row) => row.kind === "loop")
    expect(levered.length).toBeGreaterThan(0)
    const sameMarket = loops.find((loop) => loop.id === levered[0]!.slug)!
    expect(levered[0]!.suppliedUsd).toBe(sameMarket.tvlUsd)
    const answer = pageMarketsAnswer(rows, question)
    expect(answer.markets.every((row) => row.kind !== "borrow")).toBe(true)
    expect(answer.markets.some((row) => row.kind === "loop")).toBe(true)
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

  it("gives each asset an LP's venue lends what the Borrowable list shows left of it, beside the LP pledged", async () => {
    const question = "How is the USDC / USDT pool doing?"
    const rows = (await sandboxMarketRows(question)).filter((row) => row.collateral)
    expect(rows.length).toBeGreaterThan(0)
    for (const name of new Set(rows.map((row) => row.name))) {
      // The same asset on the same Spoke, as the Borrowable list's row for it reads.
      const listed = await sandboxMarketRows(`What does it cost to borrow ${name}?`)
      for (const row of rows.filter((entry) => entry.name === name)) {
        const spoke = listed.find((entry) => entry.slug === row.slug && !entry.collateral)
        expect(row.availableUsd).toBeGreaterThanOrEqual(0)
        if (spoke) expect(row.availableUsd).toBe(spoke.availableUsd)
        expect(row.pledgedUsd).toBeGreaterThan(0)
      }
    }
    // The answer's rows keep both figures.
    const answer = pageMarketsAnswer(rows, question)
    expect(answer.markets.every((row) => "availableUsd" in row && "pledgedUsd" in row)).toBe(true)
  })

  // Asked about GHO/USDC Uniswap v3, Ask AI had its Max LTV alone while the page showed Fee APY, Total Pledged, Total Borrowed and Utilization.
  it("gives an LP market's row the Fee APY, Total Pledged, Total Borrowed and Utilization its page shows", () => {
    const pool = { scope: "pool", slug: "gho-usdc-v3", symbol: "GHO/USDC", name: "GHO / USDC", chainId: 11155111, spokeId: "uni-v3-stable", venueLabel: "Uniswap v3", maxLtvPct: 68, liquidationThresholdPct: 75, tvlUsd: 1_040_000, borrowedUsd: 330_880, supplyApyPct: 8.11 }
    const asset = { scope: "asset", slug: "uni-v3-stable:usdc", symbol: "USDC", spokeId: "uni-v3-stable", borrowAprPct: 3, availableUsd: 1_000 }
    const rows = sandboxMarketRowsFor("What are the stats of GHO/USDC Uniswap v3 on Sepolia?", [pool, asset], [])
    const state = mergeConvexMarketSnapshots(emptyBorrowSystemState("list", 0), [pool, asset] as unknown as ConvexMarketSnapshot[])
    const page = selectBorrowMarketSummaries(state, "list").find((row) => row.id === "gho-usdc-v3")!
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows)
      expect(row).toMatchObject({
        collateral: "GHO / USDC",
        // The list's and page's Fee APY, its Total Pledged and Utilization.
        supplyApyPct: Math.round(page.aprMin * 100) / 100,
        pledgedUsd: page.tvlUsd,
        borrowedUsd: 330_880,
        utilizationPct: Math.round(page.capacityFilledPct * 100) / 100,
        maxLtvPct: expect.any(Number),
      })
    const answer = pageMarketsAnswer(rows, "What are the stats of GHO/USDC Uniswap v3 on Sepolia?")
    expect(answer.markets[0]).toMatchObject({ lpFeeApyPct: rows[0]!.supplyApyPct, pledgedUsd: 1_040_000, borrowedUsd: 330_880, utilizationPct: rows[0]!.utilizationPct })
  })

  it("keeps each venue's assets whole, so what it has left to lend adds up", () => {
    const pool = (spoke: string) => ({ scope: "pool", slug: `${spoke}:usdc-usdt`, symbol: "USDC/USDT", name: "USDC / USDT", spokeId: spoke, venueLabel: `Venue ${spoke}`, maxLtvPct: 80, liquidationThresholdPct: 85, tvlUsd: 1_000_000 })
    const assets = (spoke: string, count: number) =>
      Array.from({ length: count }, (_, index) => ({ scope: "asset", slug: `${spoke}:t${index}`, symbol: `TK${index}`, spokeId: spoke, borrowAprPct: 3, availableUsd: 1_000 }))
    const list = [pool("s1"), pool("s2"), pool("s3"), pool("s4"), ...assets("s1", 10), ...assets("s2", 10), ...assets("s3", 6), ...assets("s4", 3)]
    const rows = sandboxMarketRowsFor("How is the USDC / USDT pool doing?", list, [])
    const count = (spoke: string) => rows.filter((row) => row.slug.startsWith(`${spoke}:`)).length
    // Six more would cut the third venue short: it is left out whole, and the fourth still fits.
    expect([count("s1"), count("s2"), count("s3"), count("s4")]).toEqual([10, 10, 0, 3])
    expect(rows.every((row) => row.availableUsd === 1_000 && row.pledgedUsd === 1_000_000)).toBe(true)
  })
})

describe("the Market results card for Sandbox markets", () => {
  it("shows what each Spoke has borrowed, without its draw cap", () => {
    const card = buildFinancialCard("market", {
      simulated: true,
      markets: [
        { kind: "borrow", scope: "asset", slug: "uni-v3-bluechip:wbtc", symbol: "WBTC", venueLabel: "Uniswap v3 Blue-Chip", borrowAprPct: 3.63, tvlUsd: 7_162_760, borrowedUsd: 4_966_673, drawCapUsd: 7_162_760 },
        { kind: "earn", scope: "lend", slug: "wbtc", symbol: "WBTC", supplyApyPct: 2.58, tvlUsd: 14_370_000, suppliedUsd: 14_370_000, borrowedUsd: 10_490_000 },
        { kind: "loop", scope: "multiply", slug: "cbbtc-wbtc--wbtc", symbol: "cbBTC / WBTC", venueLabel: "Uniswap v4 Loop Smart", borrowAprPct: 3.94 },
      ],
      providerData: [],
    })!
    expect(card.columns).toEqual(["Market", "Rate", "Borrowed", "Venue"])
    // An APR saved before rows carried the APY reads as the APY the pages quote (3.63% APR = 3.70% APY). The Hub's
    // Earn row is left out beside its Spokes: a GHO borrow card ended with "GHO 5.05% APY — Avana".
    expect(card.rows!.map((row) => row.cells)).toEqual([
      ["WBTC", "3.70% APY", "$4.97M", "Uniswap v3 Blue-Chip"],
      ["cbBTC / WBTC", "4.02% borrow APY", "—", "Uniswap v4 Loop Smart"],
    ])
  })

  it("answers an Earn question with Asset, Deposit APY, Deposits and Utilization, best APY first", () => {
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

  it("states the leverage each Loop's Net APY is at (ETH / GHO 71.23% beside Portfolio's 1.50×)", () => {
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

  it("the table's Max LTV is the figure the words get, never divided again", () => {
    const card = buildFinancialCard("market", {
      simulated: true,
      markets: [
        { kind: "loop", scope: "multiply", slug: "eth-gho--gho", symbol: "ETH / GHO", venueLabel: "Uniswap v4 Loop Blue-Chip", netApyPct: 71.23, apyPct: 71.23, targetLeverage: 2.4, borrowApyPct: 4.1, maxLtvPct: 68, liquidationThresholdPct: 75 },
      ],
      providerData: [],
    })!
    expect(card.columns).toContain("Max LTV")
    expect(card.rows![0]!.cells).toContain("68%")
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
})

describe("the stress test card", () => {
  it("writes health factors with two decimals and draws both tokens of a weighted pool", () => {
    expect(marketIcons("80/20 AURA/WETH")).toEqual(["AURA", "WETH"])
    expect(marketIcons("ETH / GHO")).toEqual(["ETH", "GHO"])
    // A Spoke's or a suggestion's words are not coins.
    expect(marketIcons("Uniswap v3 Blue-chip")).toEqual([])
    expect(marketIcons("Uniswap v3 Gov/DeFi")).toEqual([])
    expect(marketIcons("Show my positions")).toEqual([])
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
    // The pair leads and draws its icons; collateral reads to the cent.
    expect(card.rows?.[0]?.icons).toEqual(["ETH", "GHO"])
    expect(card.rows?.[0]?.cells[2]).toBe("$32,000.00 → $29,900.00")
  })

  it("writes every row's collateral in one format, large or small", () => {
    const card = buildFinancialCard("stress_position", {
      stress: {
        shocks: [{ symbol: "ETH", changePct: -30 }],
        positions: [
          { where: "ETH / GHO · Blue-chip Loop", exposed: true, healthFactorBefore: 2.43, healthFactorAfter: 1.9, collateralUsd: 10_530, collateralAfterUsd: 7_371 },
          { where: "weETH / WETH · Curve Correlated LPs", exposed: true, healthFactorBefore: 1.8, healthFactorAfter: 1.4, collateralUsd: 9_021.18, collateralAfterUsd: 6_314.83 },
        ],
      },
    })!
    expect(card.rows?.map((row) => row.cells[2])).toEqual(["$10,530.00 → $7,371.00", "$9,021.18 → $6,314.83"])
  })

  it("says No debt for a position with no health factor, and keeps the arrow when debt appears", () => {
    const row = (healthFactorBefore: number | null, healthFactorAfter: number | null) =>
      buildFinancialCard("stress_position", {
        stress: {
          shocks: [{ symbol: "ETH", changePct: -30 }],
          positions: [{ where: "weETH / WETH · Curve Correlated LPs", exposed: true, healthFactorBefore, healthFactorAfter, collateralUsd: 10_380, collateralAfterUsd: 7_260 }],
        },
      })!.rows?.[0]?.cells[1]
    expect(row(null, null)).toBe("No debt")
    expect(row(null, 1.4)).toBe("∞ → 1.40")
  })
})
