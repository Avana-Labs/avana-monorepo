/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Cross-page reconciliation: every figure a page shows must be the figure the other pages show for the same thing. Read from the Sandbox snapshot, the same reads the Hub, Borrow, Loop and Earn pages make.
 */
import { describe, expect, it } from "vitest"
import { resolveSnapshotQuery } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { boundedFeeUsd } from "@sandbox/app/lib/sandbox-engine/sandbox/transactions"
import { avanaPlatformFeeUsd } from "@sandbox/app/lib/action-system/formatters"
import { frontendFeeUsd } from "@/app/lib/fees/front-end-fee"
import { formatActionFeeSummary } from "@/app/lib/action-system/formatters"
import { formatLtvPct, formatMaxLtvPct } from "@/app/lib/borrow-market-rows"
import { formatMultiple } from "@/app/lib/format"
import { buildLoopDebtStats, buildLoopMarketRates, type LoopMarketDetail } from "@/app/lib/loop-system/detail"
import { loopMarketToRow } from "@/app/lib/loop-system/read-model"
import { sandboxLoopMarkets } from "@/app/lib/sandbox-mode/loop-markets"
import { hubSlugOf, withPremiumPct } from "@sandbox/app/lib/sandbox-data/hub-spoke-ledger"
import { sandboxTokenBorrowApy } from "@sandbox/app/lib/sandbox-data/token-borrow-apys"
import { aaveCurveOf, aprToApyPct, curveBorrowAprPct } from "@/app/lib/rates/aave-reference"

const HUBS = ["gho", "usdc", "usdt", "eth"] as const
const t = (text: string) => text
const usd = (value: number) => `$${Math.round(value)}`

async function lendRows(): Promise<any[]> {
  return (await resolveSnapshotQuery("markets:listLendMarketSnapshots", {})) as any[]
}

async function allocation(slug: string): Promise<{ rows: any[]; idleUsd: number }> {
  return (await resolveSnapshotQuery("hubAssets:allocationBySlug", { slug })) as any
}

describe("Hub ↔ Spokes", () => {
  it("Hub Borrowed is the sum of its Spoke rows, and Borrowed + idle is Deposited", async () => {
    const rows = await lendRows()
    let checked = 0
    for (const hub of rows) {
      const slug = hub.slug
      const split = await allocation(slug)
      if (!split) continue
      checked += 1
      const cdp = split.rows.filter((row) => row.kind === "cdp")
      const spokeBorrowed = cdp.reduce((sum, row) => sum + row.owedUsd, 0)
      // Each line is a whole dollar: the sum is off by at most a dollar a line.
      expect(Math.abs(spokeBorrowed - hub.borrowedUsd), slug).toBeLessThanOrEqual(cdp.length)
      expect(Math.abs(hub.borrowedUsd + split.idleUsd - hub.suppliedUsd), slug).toBeLessThan(2)
    }
    expect(checked).toBeGreaterThanOrEqual(HUBS.length)
  })

  it("prices every Hub asset on its Aave curve at its own usage, and pays suppliers usage × rate × (1 − fee)", async () => {
    const rows = await lendRows()
    expect(rows.length).toBeGreaterThan(30)
    for (const hub of rows) {
      const curve = aaveCurveOf(hub.symbol)
      const usage = (hub.borrowedUsd / hub.suppliedUsd) * 100
      expect(hub.utilizationPct, hub.slug).toBeCloseTo(usage, 6)
      expect(hub.borrowAprPct, hub.slug).toBeCloseTo(curveBorrowAprPct(curve, usage), 3)
      // Suppliers also earn what borrowers' collateral risk premiums pay (Aave V4): the row names that part, its "+X%".
      const base = aprToApyPct((usage / 100) * hub.borrowAprPct * (1 - curve.feePct / 100))
      expect(hub.riskPremiumApyPct, hub.slug).toBeGreaterThanOrEqual(0)
      expect(hub.supplyApyPct - hub.riskPremiumApyPct, hub.slug).toBeCloseTo(base, 3)
      expect(hub.reserveFactorPct, hub.slug).toBe(curve.feePct)
    }
    // USDC as Aave's V4 Core Hub reads it today: 84.52% used, 4.69% APR (4.80% APY), 3.63% supply APY before the
    // premiums; its Ethereum Spokes' collateral risk (debt-weighted, on Aave's scale; Solana's Spokes draw on no
    // Ethereum Hub since 22 Dec) adds 0.89%.
    const usdc = rows.find((row) => row.slug === "usdc")
    expect(usdc.utilizationPct).toBeCloseTo(84.52, 2)
    expect(aprToApyPct(usdc.borrowAprPct)).toBeCloseTo(4.797, 2)
    expect(usdc.supplyApyPct - usdc.riskPremiumApyPct).toBeCloseTo(3.63, 2)
    expect(usdc.riskPremiumApyPct).toBeCloseTo(0.89, 2)
  })

  it("charges every Spoke drawing an asset its Hub's one rate", async () => {
    const all = (await resolveSnapshotQuery("markets:listMarketSnapshots", {})) as any[]
    const hubs = new Map(all.filter((row) => row.scope === "lend").map((row) => [row.slug, row]))
    const spokes = all.filter((row) => row.scope === "asset")
    expect(spokes.length).toBeGreaterThan(50)
    for (const spoke of spokes) {
      const hub = hubs.get(hubSlugOf(spoke.symbol))
      expect(spoke.borrowAprPct, spoke.slug).toBe(hub.borrowAprPct)
      expect(spoke.supplyApyPct, spoke.slug).toBe(hub.supplyApyPct)
      // Its own utilization stays its own: its borrowed over its draw cap.
      expect(spoke.utilizationPct, spoke.slug).toBeCloseTo((spoke.borrowedUsd / spoke.suppliedUsd) * 100, 6)
    }
    // Its own page and rate history read the same rate.
    for (const slug of ["uni-v2:usdc", "uni-v3-stable:gho"]) {
      const spoke = spokes.find((row) => row.slug === slug)
      const detail = (await resolveSnapshotQuery("detailHydration:getBorrowAssetDetail", { slug })) as any
      expect(detail.snapshot.borrowAprPct, slug).toBe(spoke.borrowAprPct)
      const stats = (await resolveSnapshotQuery("markets:getQuickStats", { scope: "asset", slug })) as any[]
      expect(stats.find((stat) => stat.id === "borrowApy")?.value, slug).toBe(`${spoke.borrowAprPct.toFixed(2)}%`)
      const history = (await resolveSnapshotQuery("markets:getAssetHeroSeries", { slug, metric: "apy", range: "1W" })) as any
      expect(history.points.at(-1).v, slug).toBeCloseTo(spoke.borrowAprPct, 2)
    }
  })

  it("draws one rate model card for a token on its Hub page and every Borrow asset page", async () => {
    const all = (await resolveSnapshotQuery("markets:listMarketSnapshots", {})) as any[]
    for (const slug of HUBS) {
      const hub = all.find((row) => row.scope === "lend" && row.slug === slug)
      const curve = aaveCurveOf(hub.symbol)
      const card = (await resolveSnapshotQuery("lend/interestRateModel:getInterestRateModel", { slug })) as any
      const lendDetail = (await resolveSnapshotQuery("detailHydration:getLendDetail", { slug })) as any
      const shape = (model: any) => [
        model.baseBorrowRatePct,
        model.slopeBelowOptimalPct,
        model.optimalUtilizationPct,
        model.slopeAboveOptimalPct,
        model.utilizationPct,
        model.borrowAprPct,
      ]
      const expected = [curve.basePct, curve.slopeBelowPct, curve.optimalPct, curve.slopeAbovePct, hub.utilizationPct, hub.borrowAprPct]
      expect(shape(card), slug).toEqual(expected)
      expect(shape(lendDetail.interestRateModel), slug).toEqual(expected)
      for (const spoke of all.filter((row) => row.scope === "asset" && hubSlugOf(row.symbol) === slug)) {
        const assetCard = (await resolveSnapshotQuery("borrow/interestRateModel:getInterestRateModel", { slug: spoke.slug })) as any
        expect(shape(assetCard), spoke.slug).toEqual(expected)
        const assetDetail = (await resolveSnapshotQuery("detailHydration:getBorrowAssetDetail", { slug: spoke.slug })) as any
        if (assetDetail?.interestRateModel) expect(shape(assetDetail.interestRateModel), spoke.slug).toEqual(expected)
      }
    }
  })

  it("charges a borrower in a collateral pool the Hub's rate × (1 + the pool's premium)", async () => {
    const all = (await resolveSnapshotQuery("markets:listMarketSnapshots", {})) as any[]
    const hubs = new Map(all.filter((row) => row.scope === "lend").map((row) => [row.slug, row]))
    const pools = all.filter((row) => row.scope === "pool")
    expect(pools.length).toBeGreaterThan(50)
    for (const pool of pools) {
      const borrowables = (await resolveSnapshotQuery("borrow/poolBorrowables:getPoolBorrowables", { poolSlug: pool.slug })) as any[]
      const rates = borrowables.map((entry) => {
        const expected = withPremiumPct(hubs.get(hubSlugOf(entry.symbol)).borrowAprPct, pool.premiumBps)
        expect(entry.borrowAprPct, `${pool.slug} ${entry.id}`).toBe(expected)
        return { symbol: String(entry.symbol).toUpperCase(), rate: expected }
      })
      // The pool's own row quotes its main debt asset's (USDC, then GHO, USDT, DAI), on the list and its page.
      const page = (await resolveSnapshotQuery("detailHydration:getBorrowPoolDetail", { slug: pool.slug })) as any
      expect(page.snapshot.borrowAprPct, pool.slug).toBe(pool.borrowAprPct)
      const main = ["USDC", "GHO", "USDT", "DAI"].map((symbol) => rates.find((entry) => entry.symbol === symbol)).find(Boolean)
      if (main) expect(pool.borrowAprPct, pool.slug).toBeCloseTo(main.rate, 6)
    }
    // An asset's market allocation rows: the same rate per pool.
    const allocationRows = (await resolveSnapshotQuery("allocation:getForAsset", { slug: "uni-v2:usdc" })) as any[]
    for (const row of allocationRows) {
      const pool = pools.find((entry) => entry.slug === row.poolSlug)
      expect(row.borrowAprPct, row.poolSlug).toBe(withPremiumPct(hubs.get("usdc").borrowAprPct, pool.premiumBps))
    }
  })

  it("its detail page reads the list's figures (snapshot, Key Statistics, rate model)", async () => {
    const rows = await lendRows()
    for (const slug of HUBS) {
      const row = rows.find((entry) => entry.slug === slug)
      const detail = (await resolveSnapshotQuery("detailHydration:getLendDetail", { slug })) as any
      expect(detail.snapshot.supplyApyPct, slug).toBe(row.supplyApyPct)
      expect(detail.snapshot.borrowAprPct, slug).toBe(row.borrowAprPct)
      expect(Math.round(detail.snapshot.borrowedUsd), slug).toBe(Math.round(row.borrowedUsd))
      if (detail.interestRateModel) expect(detail.interestRateModel.borrowAprPct, slug).toBe(row.borrowAprPct)
      const stats = (await resolveSnapshotQuery("markets:getQuickStats", { scope: "lend", slug })) as any[]
      expect(stats.find((stat) => stat.id === "supplyApy")?.value, slug).toBe(`${row.supplyApyPct.toFixed(2)}%`)
      // The supply APY history ends on the list's figure.
      const tails = (await resolveSnapshotQuery("markets:getLendApyTails", {})) as Record<string, Array<{ v: number }>>
      expect(tails[slug]?.at(-1)?.v, slug).toBeCloseTo(row.supplyApyPct, 1)
    }
  })

  it("each Borrow asset (Spoke line) reads its Spoke distribution row on its own page", async () => {
    for (const slug of HUBS) {
      const split = await allocation(slug)
      for (const row of split.rows.filter((entry) => entry.kind === "cdp" && !entry.loop && entry.slug)) {
        const snapshot = (await resolveSnapshotQuery("markets:getMarketSnapshot", { scope: "asset", slug: row.slug })) as any
        expect(Math.abs(snapshot.borrowedUsd - row.owedUsd), row.slug).toBeLessThan(2)
        const detail = (await resolveSnapshotQuery("detailHydration:getBorrowAssetDetail", { slug: row.slug })) as any
        if (detail?.snapshot) expect(Math.abs(detail.snapshot.borrowedUsd - row.owedUsd), row.slug).toBeLessThan(2)
      }
    }
  })
})

describe("one rate per token: Earn, Borrow and Loop", () => {
  it("a Loop's debt pays its Hub's rate × (1 + the market's premium), on its list row and its page", async () => {
    const all = (await resolveSnapshotQuery("markets:listMarketSnapshots", {})) as any[]
    const hubs = new Map(all.filter((row) => row.scope === "lend").map((row) => [row.slug, row]))
    const rows = (await resolveSnapshotQuery("markets:listMultiplyMarketSnapshots", {})) as any[]
    const markets = sandboxLoopMarkets(rows)
    expect(markets.length).toBe(rows.length)
    for (const market of markets) {
      const row = rows.find((entry) => entry.slug === market.poolSlug)
      const hub = hubs.get(hubSlugOf(market.debt.symbol))
      const apr = withPremiumPct(hub.borrowAprPct, row.premiumBps)
      expect(row.borrowAprPct, market.id).toBe(apr)
      // The Loop quotes it as an APY, as on Sepolia.
      expect(market.debt.borrowApy * 100, market.id).toBeCloseTo(aprToApyPct(apr), 9)
      const page = (await resolveSnapshotQuery("markets:getMarketSnapshot", { scope: "multiply", slug: market.poolSlug })) as any
      expect(page.borrowAprPct, market.id).toBe(apr)
      const listed = all.find((entry) => entry.scope === "multiply" && entry.slug === market.poolSlug)
      if (listed) expect(listed.borrowAprPct, market.id).toBe(withPremiumPct(hub.borrowAprPct, listed.premiumBps))
    }
  })

  it("the Earn row, every Borrow (Borrowable) row and the Loop rows of a token read one Hub rate", async () => {
    const all = (await resolveSnapshotQuery("markets:listMarketSnapshots", {})) as any[]
    const loops = sandboxLoopMarkets((await resolveSnapshotQuery("markets:listMultiplyMarketSnapshots", {})) as any[])
    const borrowList = (await resolveSnapshotQuery("markets:listBorrowMarketSnapshots", {})) as any[]
    for (const hub of all.filter((row) => row.scope === "lend")) {
      const borrowables = borrowList.filter((row) => row.scope === "asset" && hubSlugOf(row.symbol) === hub.slug)
      for (const row of borrowables) expect(row.borrowAprPct, `${hub.slug} ${row.slug}`).toBe(hub.borrowAprPct)
      for (const market of loops.filter((entry) => hubSlugOf(entry.debt.symbol) === hub.slug)) {
        // Base rate × (1 + its collateral risk), as an APY.
        expect(market.debt.riskPremiumBps, market.id).toBeGreaterThan(0)
        const withRisk = aprToApyPct(hub.borrowAprPct * (1 + market.debt.riskPremiumBps! / 10_000))
        expect(market.debt.borrowApy * 100, market.id).toBeCloseTo(withRisk, 3)
      }
    }
    // The token table the Loop previews read (Sandbox `token-borrow-apys`): the Hub's base rate as an APY.
    for (const symbol of ["USDC", "USDT", "GHO", "ETH", "WBTC"]) {
      const hub = all.find((row) => row.scope === "lend" && row.slug === hubSlugOf(symbol))
      expect(sandboxTokenBorrowApy(symbol)! * 100, symbol).toBeCloseTo(aprToApyPct(hub.borrowAprPct), 2)
    }
  })
})

describe("Loop", () => {
  it("a Loop Spoke's borrowed is the sum of its loop markets', and each market page reads its Spoke row", async () => {
    const markets = sandboxLoopMarkets()
    const bySpoke = new Map<string, { borrowedUsd: number; drawCapUsd: number; sum: number }>()
    for (const market of markets) {
      const spoke = (await resolveSnapshotQuery("loop:debtSpokeBySlug", { slug: market.poolSlug })) as any
      if (!spoke) continue
      const key = `${market.debt.symbol}:${spoke.name}`
      const at = bySpoke.get(key) ?? { borrowedUsd: spoke.borrowedUsd, drawCapUsd: spoke.drawCapUsd, sum: 0 }
      // Every loop on one Spoke reads the same Spoke figures.
      expect(spoke.borrowedUsd, key).toBe(at.borrowedUsd)
      expect(spoke.drawCapUsd, key).toBe(at.drawCapUsd)
      at.sum += spoke.loopBorrowedUsd
      bySpoke.set(key, at)
    }
    expect(bySpoke.size).toBeGreaterThan(0)
    for (const [key, spoke] of bySpoke) expect(Math.abs(spoke.sum - spoke.borrowedUsd), key).toBeLessThan(markets.length)
  })

  it("the Loop debt stats add up: Spoke borrowed ÷ Draw cap = Utilization, Draw cap − Spoke borrowed = Available", () => {
    const market = sandboxLoopMarkets()[0]!
    const detail = {
      market,
      asset: null,
      debtSpoke: { name: "Spoke", marketBorrowedUsd: 400, borrowedUsd: 900, drawCapUsd: 1_200, utilizationPct: 75 },
    } as unknown as LoopMarketDetail
    const stats = Object.fromEntries(buildLoopDebtStats(detail, t, usd).map((stat) => [stat.id, stat.value]))
    expect(stats).toMatchObject({ marketBorrowed: "$400", spokeBorrowed: "$900", drawCap: "$1200", utilization: "75.00%", spokeAvailable: "$300" })
  })

  it("quotes the same Net APY, at the same stated leverage, on the list and the detail page (N2)", () => {
    for (const market of sandboxLoopMarkets()) {
      const row = loopMarketToRow(market)
      const rates = buildLoopMarketRates({ market, feeConfig: null } as unknown as LoopMarketDetail, t)
      // The Net APY's leverage, never read as the asker's own on the slider beside it.
      expect(rates.find((stat) => stat.id === "leverage")?.label).toBe("APY leverage")
      const netApy = rates.find((stat) => stat.id === "netApyAtMax")!
      expect(netApy.value, market.id).toBe(row.apy)
      // The leverage it is quoted at stays on the row's data (no "at X×" is shown beside Net APY).
      if (market.targetLeverage != null) expect(row.apyLeverage, market.id).toBe(formatMultiple(market.targetLeverage))
      // Max LTV as the list shows it: the borrow limit at a safe health factor.
      expect(rates.find((stat) => stat.id === "maxLtv")?.value, market.id).toBe(formatMaxLtvPct(row.collateralFactor * 100, row.liquidationThreshold != null ? row.liquidationThreshold * 100 : undefined))
      // A 50% collateral factor under a 65% liquidation threshold stays 50%: the safe limit (65 / 1.10) is above it.
      if (market.id === "aave-gho--gho") expect(rates.find((stat) => stat.id === "maxLtv")?.value).toBe("50%")
    }
  })
})

describe("one format per field", () => {
  it("Max LTV keeps its half point and drops a bare .0 (N9)", () => {
    expect(formatLtvPct(93.5)).toBe("93.5%")
    expect(formatLtvPct(94)).toBe("94%")
    expect(formatLtvPct(73.5)).toBe("73.5%")
  })

  it("a leverage multiple reads two decimals and ×, everywhere (U12)", () => {
    expect(formatMultiple(2)).toBe("2.00×")
    expect(formatMultiple(1.93)).toBe("1.93×")
  })
})

describe("fees", () => {
  it("the engine charges the fee the review shows, in full (N5)", () => {
    for (const action of ["borrow", "repay", "pledge", "withdrawCollateral", "loop"]) {
      for (const amountUsd of [100, 9.99, 25_000]) {
        const shown = frontendFeeUsd(action, amountUsd)
        expect(boundedFeeUsd(shown, amountUsd), `${action} ${amountUsd}`).toBe(shown)
      }
    }
    expect(formatActionFeeSummary("borrow", 100)).toBe("~ $0.10")
    // One fee: the Loop page's Avana fee is the app's, not a separate 15 bps.
    expect(avanaPlatformFeeUsd(10_000)).toBe(frontendFeeUsd("loop", 10_000))
  })
})
