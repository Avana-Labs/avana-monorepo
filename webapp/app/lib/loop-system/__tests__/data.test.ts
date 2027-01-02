import type { PoolDetail } from "@/app/lib/borrow-detail"
import { buildHeroFeedFromConvexSeries } from "@/app/lib/chart-feeds"
import { describe, expect, it } from "vitest"
import {
  LOOP_PROTOCOL_MIN_HEALTH_FACTOR,
  loopFeeModeOf,
  loopMarketsFromRow,
  loopMarketsFromRows,
  loopMarketForBand,
  loopMaxLeverageFromLtv,
  loopPositionCashflowUsd,
  type ServerLoopMarketDetail,
  type ServerLoopMarketRow,
} from "@/app/lib/loop-system/data"
import {
  buildLoopMarketDetail,
  buildLoopMarketRates,
  buildLoopQuickStats,
  loopFeeModeLabel,
} from "@/app/lib/loop-system/detail"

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
    // Max LTV, the borrow limit: 80% / 1.10 = 72.7%, shown as 72%, so 1 / (1 − 0.72) = 3.57×, never the collateral factor's 5×.
    expect(market.maxLeverage).toBe(3.57)
    expect(market.minHealthFactor).toBe(LOOP_PROTOCOL_MIN_HEALTH_FACTOR)
    // Quoted at the Smart Loop's target health factor 1.10 (L = 1 / (1 − 0.8 / 1.1) = 3.667), within the 3.57× Max LTV the
    // row and the action's slider stop at, so swap fees on 3.57x the equity minus interest on 2.57x:
    // 0.08 × 3.57 − 0.05 × 2.57 = 0.1571, above the pool's own 8%.
    expect(market.targetLeverage).toBe(3.57)
    // The pool's 8% fee APR earns as an APY (8.33%); the borrow rate is already an APY.
    expect(market.netApyAtMax).toBeCloseTo(Math.expm1(0.08) * 3.57 - 0.05 * 2.57, 9)
    expect(market.availableLiquidityUsd).toBeNull()
    expect(market.liquidationThreshold).toBeUndefined()
    expect(market.tickLower).toBe(-100)
  })

  // A pool listed again has an older Custom range market that takes no new LP. The row quoted its best band,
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

  // The app's own markets read each asset in its market: its APR holds the premium, and the Loop splits it as Borrow does.
  it("splits an in-market asset's rate into Borrow's base APY and its premium", async () => {
    const { loopBaseBorrowApy, loopRiskPremiumLabel } = await import("@/app/lib/action-system/adapters/loop-preview-mapper")
    const { borrowApyFigures } = await import("@/app/lib/borrow-market-rows")
    const asset = { symbol: "USDC", borrowApr: 7.6, availableUsd: 1_000, utilization: 40, fixture: true, riskPremiumAprPct: 0.82 }
    const usdc = loopMarketsFromRow(row, { assets: [asset] }).find((entry) => entry.debt.symbol === "USDC")!
    const borrow = borrowApyFigures(asset.borrowApr, asset.riskPremiumAprPct)
    expect(usdc.debt.borrowApy * 100).toBeCloseTo(borrow.apyPct, 2)
    expect(loopBaseBorrowApy(usdc.debt.borrowApy, usdc.debt.riskPremiumBps) * 100).toBeCloseTo(borrow.baseApyPct, 2)
    expect(loopRiskPremiumLabel(usdc.debt.borrowApy, usdc.debt.riskPremiumBps)).toContain(String(borrow.premiumApyPct))
    // Without a premium in the market: Borrow's rate, nothing to split.
    const plain = loopMarketsFromRow(row, { assets: [{ ...asset, riskPremiumAprPct: 0 }] }).find((entry) => entry.debt.symbol === "USDC")!
    expect(plain.debt.riskPremiumBps).toBeUndefined()
    expect(plain.debt.borrowApy * 100).toBeCloseTo(borrow.apyPct, 2)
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
        walletLabel: "0x0000…00A7", // checksum case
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
    // The market's size has the Lend pages' name, and Borrow APY is left to the debt asset group.
    expect(buildLoopQuickStats(detail, t, (usd) => `$${usd}`)[0]?.label).toBe("Total Deposits")
    // Without a reported fee the Swap fee row is left out, never the mode alone ("Volatile fee").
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
})

describe("loopHeadline", () => {
  it("quotes the Net APY at the target leverage, negative when the borrow costs more than the fees", async () => {
    const { loopHeadline } = await import("../read-model")
    // Blue-chip at 80% CF and HF 1.20 is 3x: 34.8% fees against GHO 5.31% is 93.8% (design record, worked example).
    const blue = loopHeadline(0.348, 0.0531, 0.8, "blue-chip", 5)
    expect(blue.targetLeverage).toBeCloseTo(3, 9)
    expect(blue.netApy).toBeCloseTo(0.9378, 4)
    // Fees below the borrow rate: the loop still offers its safe leverage, and its Net APY there reads negative.
    const thin = loopHeadline(0.03, 0.0531, 0.85, "blue-chip", 6.67)
    // The leverage the row and the slider show: two decimals, floored inside the target health factor.
    const L = Math.floor((1 / (1 - 0.85 / 1.2)) * 100) / 100
    expect(thin.targetLeverage).toBe(L)
    expect(thin.netApy).toBeCloseTo(0.03 * L - 0.0531 * (L - 1), 9)
    expect(thin.netApy).toBeLessThan(0)
  })
})

describe("a chain Loop market's headline", () => {
  it("is quoted at the leverage a new loop opens at", async () => {
    const { loopOpeningLeverage } = await import("../leverage-limits")
    const market = loopMarketsFromRows([row]).find((entry) => entry.debt.symbol === "USDC")!
    expect(market.targetLeverage).toBe(loopOpeningLeverage(market))
    // Under the Smart Loop's 3.66x target: the form opens below the Risky line.
    expect(market.targetLeverage!).toBeLessThan(3.66)
    const band = loopMarketForBand(market, row.marketId)!
    expect(band.targetLeverage).toBe(loopOpeningLeverage(band))
  })
})
