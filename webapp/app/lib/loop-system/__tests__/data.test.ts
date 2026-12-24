import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import type { PoolDetail } from "@/app/lib/borrow-detail"
import { buildHeroFeedFromConvexSeries } from "@/app/lib/chart-feeds"
import { describe, expect, it } from "vitest"
import {
  LOOP_PROTOCOL_MIN_HEALTH_FACTOR,
  loopFeeModeOf,
  loopMarketsFromRow,
  loopMarketSlug,
  parseLoopMarketSlug,
  loopMarketsFromRows,
  loopMarketForBand,
  defaultLoopDebtMarket,
  loopMaxLeverageFromLtv,
  loopPositionCashflowUsd,
  type ServerLoopMarketDetail,
  type ServerLoopMarketRow,
} from "@/app/lib/loop-system/data"
import {
  buildLoopMarketDetail,
  buildLoopMarketRates,
  buildLoopHookStats,
  buildLoopQuickStats,
  loopFeeModeLabel,
} from "@/app/lib/loop-system/detail"
import { loopAboutDescription, loopFaqs } from "@/app/lib/loop-system/content"
import { translateLoopMarketTitle } from "@/app/lib/loop-system/market-labels"

const USDC = "0x00000000000000000000000000000000000000c1"
const USDT = "0x00000000000000000000000000000000000000c2"
const GHO = "0x00000000000000000000000000000000000000c3"

const row: ServerLoopMarketRow = {
  chainId: 1,
  integrationId: 4,
  marketId: "7",
  slug: "v4-usdc-usdt",
  name: "USDC / USDT",
  kind: "custom-range",
  active: true,
  poolId: `0x${"11".repeat(32)}`,
  hook: "0x00000000000000000000000000000000000000f4",
  pair: { tokens: [USDC, USDT], symbols: ["USDC", "USDT"], decimals: [6, 6] },
  feeType: "stable",
  tvlUsd: 1_000_000,
  swapFeeAprPct: 8,
  donations24hUsd: 12,
  borrow: [
    { reserveId: "9", asset: GHO, symbol: "GHO", borrowApyPct: 1 },
    { reserveId: "3", asset: USDT, symbol: "USDT", borrowApyPct: 6 },
    { reserveId: "2", asset: USDC, symbol: "USDC", borrowApyPct: 5 },
  ],
  borrowApyPct: 1,
  maxLtvPct: 80,
  band: { lower: -100, upper: 100 },
}

describe("loop markets from services/convex", () => {
  it("borrows the cheapest pool-token reserve and derives leverage and net APY", () => {
    const markets = loopMarketsFromRow(row)
    // One Loop market per pool token the market lends, plus GHO (routed into both tokens).
    expect(markets.map((entry) => entry.id)).toEqual(["v4-usdc-usdt--gho", "v4-usdc-usdt--usdt", "v4-usdc-usdt--usdc"])
    const gho = markets.find((entry) => entry.debt.symbol === "GHO")!
    expect(gho).toMatchObject({ debtRouted: true, category: "stable" })
    expect(gho.debt).toMatchObject({ reserveId: "9", decimals: 18 })
    expect(markets.find((entry) => entry.debt.symbol === "USDT")).toMatchObject({
      debtRouted: false,
      category: "smart",
    })
    const market = markets.find((entry) => entry.debt.symbol === "USDC")!
    expect(market.debt).toMatchObject({ reserveId: "2", symbol: "USDC", decimals: 6, borrowApy: 0.05 })
    expect(market.poolSlug).toBe("v4-usdc-usdt")
    expect(market.pairLabel).toBe("USDC / USDT")
    expect(market.feeMode).toBe("stable")
    expect(market.collateralFactor).toBe(0.8)
    expect(market.maxLeverage).toBeCloseTo(5, 9)
    expect(market.minHealthFactor).toBe(LOOP_PROTOCOL_MIN_HEALTH_FACTOR)
    // Quoted at the Smart Loop's target health factor 1.10: L = 1 / (1 − 0.8 / 1.1) = 3.667, floored to the 3.66× the
    // row and the action's slider show (R2#20), so swap fees on 3.66x the equity minus interest on 2.66x:
    // 0.08 × 3.66 − 0.05 × 2.66 = 0.1598, above the pool's own 8%.
    expect(market.targetLeverage).toBe(3.66)
    // The pool's 8% fee APR earns as an APY (8.33%); the borrow rate is already an APY.
    expect(market.netApyAtMax).toBeCloseTo(Math.expm1(0.08) * 3.66 - 0.05 * 2.66, 9)
    expect(market.availableLiquidityUsd).toBeNull()
    expect(market.liquidationThreshold).toBeUndefined()
    expect(market.tickLower).toBe(-100)
  })

  it("lists a pool's bands as one market per debt token, read as the Full range band", () => {
    const full: ServerLoopMarketRow = {
      ...row,
      marketId: "8",
      slug: "v4-usdc-usdt-full",
      kind: "full-range",
      maxLtvPct: 50,
      tvlUsd: 400_000,
      band: { lower: -887272, upper: 887272 },
    }
    const markets = loopMarketsFromRows([row, full])
    expect(markets.map((entry) => entry.id)).toEqual([
      "v4-usdc-usdt-full--gho",
      "v4-usdc-usdt-full--usdt",
      "v4-usdc-usdt-full--usdc",
    ])
    const usdc = markets.find((entry) => entry.debt.symbol === "USDC")!
    expect(usdc.bands.map((band) => band.marketId)).toEqual(["8", "7"])
    expect(usdc.marketId).toBe("8")
    // Up to the best band's leverage; TVL summed over the bands.
    expect(usdc.maxLeverage).toBeCloseTo(5, 9)
    expect(usdc.collateralFactor).toBe(0.8)
    expect(usdc.tvlUsd).toBe(1_400_000)
  })

  // S7-105: a pool listed again has an older Custom range market that takes no new LP. The row quoted its best band,
  // which could be that older one; the older market stays in `bands` so a position in it still finds its market.
  it("quotes the pool's newest Custom range, and keeps the replaced one for its positions", () => {
    const full: ServerLoopMarketRow = { ...row, marketId: "8", slug: "full", kind: "full-range", maxLtvPct: 50, tvlUsd: 400_000, band: { lower: -887272, upper: 887272 } }
    const older: ServerLoopMarketRow = { ...row, marketId: "9", slug: "older", swapFeeAprPct: 30, maxLtvPct: 90, tvlUsd: 50_000, band: { lower: -10000, upper: 10000 } }
    const newer: ServerLoopMarketRow = { ...row, marketId: "12", slug: "newer", swapFeeAprPct: 8, maxLtvPct: 80, tvlUsd: 1_000_000 }
    const usdc = loopMarketsFromRows([older, newer, full]).find((entry) => entry.debt.symbol === "USDC")!
    const alone = loopMarketsFromRows([newer, full]).find((entry) => entry.debt.symbol === "USDC")!
    expect(usdc.bands.map((band) => band.marketId)).toEqual(["8", "12", "9"])
    for (const key of ["maxLeverage", "swapFeeApr", "netApyAtMax", "collateralFactor"] as const) expect(usdc[key]).toBe(alone[key])
    expect(usdc.tvlUsd).toBe(1_450_000)
    expect(loopMarketForBand(usdc, "9")?.tickLower).toBe(-10000)
  })

  it("leaves out a debt reserve that is neither a pool token nor GHO", () => {
    // A second band of the same pool whose Spoke lends only another asset adds no market of its own.
    const noDebt = {
      ...row,
      slug: `${row.slug}-band`,
      marketId: String(Number(row.marketId) + 1),
      borrow: [{ reserveId: "11", asset: `0x${"0".repeat(38)}d1`, symbol: "DAI", borrowApyPct: 1 }],
    }
    expect(loopMarketsFromRow(noDebt)).toEqual([])
    expect(loopMarketsFromRows([noDebt, row])).toHaveLength(3)
    expect(loopMarketsFromRows([noDebt, row]).every((market) => market.bands.length === 1)).toBe(true)
  })

  it("defaults the debt to GHO where the pool offers it", () => {
    expect(defaultLoopDebtMarket(loopMarketsFromRow(row))?.debt.symbol).toBe("GHO")
    expect(defaultLoopDebtMarket(loopMarketsFromRow({ ...row, borrow: row.borrow.slice(1) }))?.debt.symbol).toBe("USDT")
  })

  it("takes the pool and debt figures from the Borrow data", () => {
    const usdt = loopMarketsFromRow(row, {
      pool: { tvlUsd: 2_000_000, spoke: "spoke-a" },
      assets: [{ symbol: "USDT", borrowApr: 4, availableUsd: 750_000, utilization: 60, spokeId: "spoke-a" }],
    }).find((entry) => entry.debt.symbol === "USDT")
    expect(usdt).toMatchObject({ tvlUsd: 2_000_000, availableLiquidityUsd: 750_000, utilizationPct: 60 })
    // The rate is the market's own (its collateral premium included), the one the review and Portfolio use.
    expect(usdt!.debt.borrowApy).toBeCloseTo(0.06, 9)
  })

  it("names a market by its pool and the debt it borrows", () => {
    expect(translateLoopMarketTitle((key) => key, "USDC / USDT", "USDC")).toBe("USDC / USDT · Borrow USDC")
  })

  it("round-trips the market slug", () => {
    expect(parseLoopMarketSlug(loopMarketSlug("v4-usdc-usdt", "USDC"))).toEqual({
      poolSlug: "v4-usdc-usdt",
      debtSymbol: "usdc",
    })
    expect(parseLoopMarketSlug("v4-usdc-usdt")).toBeNull()
  })

  it("reads the pool's fee mode: StablePair for pegged pairs, VolatilePair otherwise", () => {
    expect(loopFeeModeOf("dynamic-stable-pair")).toBe("stable")
    expect(loopFeeModeOf("stable")).toBe("stable")
    expect(loopFeeModeOf("volatile")).toBe("volatile")
    expect(loopMarketsFromRow({ ...row, feeType: "volatile" as never })[0]!.feeMode).toBe("volatile")
  })

  it("caps leverage from the max LTV at the action ceiling", () => {
    expect(loopMaxLeverageFromLtv(0.9)).toBeCloseTo(10, 9)
    expect(loopMaxLeverageFromLtv(0.95)).toBe(10)
    expect(loopMaxLeverageFromLtv(0)).toBe(1)
  })
})

describe("loop position cash flow", () => {
  it("values each part apart at the given prices", () => {
    const market = loopMarketsFromRow(row).find((entry) => entry.debt.symbol === "USDC")!
    const cashflow = loopPositionCashflowUsd(
      {
        position: { pledgedAt: 1_700_000_000_000 } as never,
        ledger: {
          collected: ["0", "0"],
          donations: ["1000000", "0"],
          donatesUnverified: 1,
          executionCosts: { swapFees: ["0", "500000"], gasWei: "1000000000000000" },
          loops: 1,
          unwinds: 0,
          debt: [{ reserveId: "2", borrowed: "10000000000", repaid: "2000000000" }],
          deficitReported: false,
          riskPremiumBps: 2000,
        },
        cashflow: {
          swapFeesEarned: ["3000000", "4000000"],
          donationsReceived: ["1000000", "0"],
          borrowInterest: [
            {
              reserveId: "2",
              currentDebt: "8040000000",
              accrued: "40000000",
              projectedPerYear: "482400000",
              projectedApyPct: 6,
            },
          ],
          executionCosts: { swapFees: ["0", "500000"], gasWei: "1000000000000000" },
        },
      },
      market,
      { token0: 1, token1: 1, eth: 3_000 },
    )!
    expect(cashflow.swapFeesUsd).toBeCloseTo(7, 9)
    expect(cashflow.donationsUsd).toBeCloseTo(1, 9)
    expect(cashflow.donationsVerified).toBe(false)
    expect(cashflow.borrowInterestUsd).toBeCloseTo(40, 9)
    expect(cashflow.debtPrincipalUsd).toBeCloseTo(8_000, 9)
    // 0.5 USDT of loop swap fees plus 0.001 ETH of gas at $3,000.
    expect(cashflow.executionCostsUsd).toBeCloseTo(3.5, 9)
    expect(cashflow.projectedInterestApyPct).toBe(6)
  })

  it("is null until the live reads were passed", () => {
    const market = loopMarketsFromRow(row).find((entry) => entry.debt.symbol === "USDC")!
    expect(loopPositionCashflowUsd({ cashflow: null } as never, market, { token0: 1, token1: 1, eth: null })).toBeNull()
  })
})

describe("loop market detail", () => {
  const detailDoc: ServerLoopMarketDetail = {
    ...row,
    feeConfig: { kind: "stable" },
    bands: { pool: row.poolId, tick: null, sqrtPriceX96: null, asOf: null, bands: [] },
    swapFeeApr30dPct: 7.5,
    donations30dUsd: 300,
    donatesUnverified30d: 2,
    recentExecutions: [
      {
        kind: "loop",
        txHash: `0x${"ab".repeat(32)}`,
        blockNumber: "10",
        at: 1_700_000_000_000,
        wallet: "0x00000000000000000000000000000000000000a7",
        reserveId: "2",
        amountUsd: 2_500,
        liquidityDelta: "1000",
        borrowed: "2500000000",
        repaid: "0",
        swappedIn: "1250000000",
        swappedOut: "1249000000",
        refundedDebtToken: "0",
        refundedOtherToken: "0",
        finalDebt: "2500000000",
        healthFactorWad: "1500000000000000000",
      },
    ],
  }

  it("ends the Deposited chart and headline at the market's current total, not the chart's last sample", () => {
    const market = buildLoopMarketDetail(detailDoc, "usdc")!.market
    const sampled = buildHeroFeedFromConvexSeries(
      [
        { t: new Date(Date.now() - 86_400_000).toISOString(), v: 1_000 },
        { t: new Date().toISOString(), v: market.tvlUsd * 0.9 },
      ],
      "usdCompact",
    )!
    const pool = { hero: {}, row: {}, heroFeed: sampled } as unknown as PoolDetail
    const { heroFeed } = buildLoopMarketDetail(detailDoc, "usdc", { pool })!
    expect(market.tvlUsd).toBeGreaterThan(0)
    expect(heroFeed!.rangeData.All.at(-1)!.value).toBe(market.tvlUsd)
    expect(heroFeed!.rangeData.All[0]!.value).toBe(1_000)
    expect(heroFeed!.headlineValue).not.toBe(sampled.headlineValue)
  })

  it("builds the page from loop.market without inventing figures", () => {
    const detail = buildLoopMarketDetail(detailDoc, "usdc")!
    expect(detail.cashflow).toEqual({
      swapFeeApr: expect.closeTo(Math.expm1(0.075), 10),
      borrowApr: 0.05,
      donationsUsd30d: 300,
      swapFeesUsd30d: null,
      donationsUnverified30d: 2,
    })
    expect(detail.transactions).toEqual([
      expect.objectContaining({
        kind: "loop",
        amountLabel: "2,500.00 USDC",
        amountUsd: 2_500,
        tokenSymbol: "USDC",
        walletLabel: "0x0000…00A7", // checksum case (T15)
        txHash: `0x${"ab".repeat(32)}`,
      }),
    ])
    // The GHO page covers the same pool: the USDC loop shows in USDC, from the server's debt token.
    const usdcLoop = { ...detailDoc.recentExecutions[0]!, debtSymbol: "USDC", debtDecimals: 6 }
    expect(buildLoopMarketDetail({ ...detailDoc, recentExecutions: [usdcLoop] }, "gho")!.transactions).toEqual([
      expect.objectContaining({ amountLabel: "2,500.00 USDC", tokenSymbol: "USDC", amountUsd: 2_500 }),
    ])
    // A row stored before executions named their reserve has no known token: it is left out, not shown as GHO.
    const { reserveId: _reserveId, ...unnamed } = detailDoc.recentExecutions[0]!
    expect(buildLoopMarketDetail({ ...detailDoc, recentExecutions: [unnamed] }, "gho")!.transactions).toEqual([])
    expect(detail.hero.contract?.explorerHref).toBeNull()
    const t = (key: string) => key
    expect(buildLoopQuickStats(detail, t, (usd) => `$${usd}`).map((stat) => stat.value)).toEqual([
      "$1000000",
      "8.33%",
      "7.79%",
      "$12",
    ])
    // L10: the market's size has the Lend pages' name, and Borrow APY is left to the debt asset group.
    expect(buildLoopQuickStats(detail, t, (usd) => `$${usd}`)[0]?.label).toBe("Total Deposits")
    // R2#11: without a reported fee the Swap fee row is left out, never the mode alone ("Volatile fee").
    expect(buildLoopMarketRates(detail, t).map((stat) => stat.id)).toEqual(["maxLtv", "leverage", "netApyAtMax"])
    expect(
      buildLoopMarketRates({ ...detail, feeConfig: { optimalFeeE6: "100" } }, t).find((stat) => stat.id === "feeType")?.value,
    ).toBe("Stable fee 0.01%")
    expect(loopFeeModeLabel("stable", t, { optimalFeeE6: "100" })).toBe("Stable fee 0.01%")
    expect(loopFeeModeLabel("volatile", t, { restingSpreadE6: "6000" })).toBe("Volatile fee 0.30%")
    expect(buildLoopQuickStats(detail, t, (usd) => `$${usd}`).find((stat) => stat.id === "donations24h")?.label).toBe(
      "Donations (24h)",
    )
  })

  // LoopHook.getHookPermissions: before and after add liquidity, and before swap; nothing on removal (Josue, 24 Dec:
  // the page said nothing about the hook).
  it("says what the pool's hook does at each of its three points", () => {
    const contract = readFileSync(resolve(__dirname, "../../../../../contracts/src/hooks/LoopHook.sol"), "utf8")
    const permissions = contract.slice(contract.indexOf("function getHookPermissions"))
    const on = [...permissions.slice(0, permissions.indexOf("\n    }")).matchAll(/permissions\.(\w+) = true/g)].map((match) => match[1])
    const rows = buildLoopHookStats((text) => text)
    expect(rows.map((row) => row.id)).toEqual(["hook", ...on])
    expect(rows.map((row) => row.value)).toEqual(["LoopHook", "Checks price range", "Records the amount", "Sets the swap fee"])
    for (const row of rows) expect(row.tooltip).toBeTruthy()
  })

  it("fills the static copy with the market", () => {
    const market = loopMarketsFromRow(row).find((entry) => entry.debt.symbol === "USDC")!
    expect(loopAboutDescription(market)).toContain("Loop USDC / USDT levers")
    expect(loopFaqs(market)[0]!.answer).toContain("borrows USDC against your pledged USDC / USDT position")
  })
})

describe("loopHeadline", () => {
  it("quotes the Net APY at the target leverage, negative when the borrow costs more than the fees (B17)", async () => {
    const { loopHeadline } = await import("../read-model")
    // Blue-chip at 80% CF and HF 1.20 is 3x: 34.8% fees against GHO 5.31% is 93.8% (design record, worked example).
    const blue = loopHeadline(0.348, 0.0531, 0.8, "blue-chip", 5)
    expect(blue.targetLeverage).toBeCloseTo(3, 9)
    expect(blue.netApy).toBeCloseTo(0.9378, 4)
    // Fees below the borrow rate: the loop still offers its safe leverage, and its Net APY there reads negative.
    const thin = loopHeadline(0.03, 0.0531, 0.85, "blue-chip", 6.67)
    // The leverage the row and the slider show: two decimals, floored inside the target health factor (R2#20).
    const L = Math.floor((1 / (1 - 0.85 / 1.2)) * 100) / 100
    expect(thin.targetLeverage).toBe(L)
    expect(thin.netApy).toBeCloseTo(0.03 * L - 0.0531 * (L - 1), 9)
    expect(thin.netApy).toBeLessThan(0)
  })
})
