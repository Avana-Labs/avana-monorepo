import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  borrowAssetFromSnapshot,
  emptyBorrowSystemState,
  mergeConvexMarketSnapshots,
  type ConvexMarketSnapshot,
} from "@/app/lib/borrow-system/market-hydration"
import { selectBorrowableAssets, selectBorrowMarketSummaries } from "@/app/lib/borrow-system/selectors"
import { lendMarketFromSnapshot } from "@/app/lib/lend-system/market-hydration"
import { earnMarketApyFigures } from "@/app/lib/lend-system/earn-apy"
import { borrowAprAtUtilization, buildBorrowInterestRateCurve } from "@/app/lib/borrow-detail/interest-rate-curve"
import { loopMarketsFromRows, type ServerLoopMarketRow } from "@/app/lib/loop-system/data"
import {
  debtReserveFixtureRates,
  fixtureHubRates,
  fixtureInterestRateModel,
  fixtureMarketBorrowAprPct,
  fixturePremiumShare,
  hubUtilizationFromRates,
  lendFixtureRates,
  withLendFixture,
  withRiskFixture,
  withSupplyApyLineFixture,
} from "@/app/lib/market-fixtures"
import { aaveCurveOf, curveBorrowAprPct, curveSupplyApyPct } from "@/app/lib/rates/aave-reference"

/**
 * Sepolia's numbers reconcile as Aave V4 prices them: one rate per Hub asset, from its curve at the
 * Hub's usage; every Spoke row, rate card, pool and Loop debt of the token pays it (× (1 + collateral risk)); supply
 * APY = usage × rate × (1 − fee), compounded. A Hub under 5% real usage reads as Aave's own market of the token: Aave's
 * usage on Aave's curve. The figures below are a live Sepolia read (`markets.listMarketSnapshots`).
 */

/** A wad (18 decimals) or a 6-decimal USD amount as a number. */
const fixedToNumber = (value: bigint, decimals: number) => Number(value) / 10 ** decimals

const SEPOLIA = 11155111
const HUB = "0x12a18a0000000000000000000000000000000000"
const SPOKE = "0x00000000000000000000000000000000000000aa"

/** The 14 Hub assets under 5% real usage, with the chain's drawn rate at that usage. */
const FIXTURE_HUBS: ReadonlyArray<readonly [string, number]> = [
  ["USDT", 5.22],
  ["DAI", 0],
  ["WETH", 0],
  ["WBTC", 0],
  ["cbBTC", 0],
  ["tBTC", 0],
  ["LINK", 0],
  ["USDS", 0],
  ["USDe", 0],
  ["wstETH", 0],
  ["cbETH", 0],
  ["rETH", 0],
  ["AAVE", 0],
  ["UNI", 0],
]

const lendRow = (symbol: string, figures: Partial<ConvexMarketSnapshot> = {}) => ({
  slug: `sepolia-ethereum-${symbol.toLowerCase()}`,
  scope: "lend",
  symbol,
  name: symbol,
  chainId: SEPOLIA,
  hubId: HUB,
  assetPriceUsd: 1,
  suppliedUsd: 1_000_000,
  borrowedUsd: 0,
  availableUsd: 1_000_000,
  utilizationPct: 0,
  supplyApyPct: 0,
  borrowAprPct: 0,
  reserveFactorPct: 0,
  ...figures,
})

const spokeRow = (symbol: string, figures: Partial<ConvexMarketSnapshot> = {}): ConvexMarketSnapshot => ({
  slug: `sepolia-uniswap-v3-stable-ethereum-${symbol.toLowerCase()}`,
  scope: "asset",
  symbol,
  chainId: SEPOLIA,
  spokeId: SPOKE,
  hubId: HUB,
  hubAssetKey: `${SEPOLIA}:${HUB}:${symbol}`,
  hubLiquidityUsd: 1_000_000,
  suppliedUsd: 1_000_000,
  borrowedUsd: 0,
  availableUsd: 1_000_000,
  utilizationPct: 0,
  supplyApyPct: 0,
  borrowAprPct: 0,
  reserveFactorPct: 0,
  tvlUsd: 0,
  volumeUsd: 0,
  feesUsd: 0,
  ...figures,
})

const poolRow = (symbols: readonly [string, string], premiumBps: number): ConvexMarketSnapshot => ({
  slug: `sepolia-${symbols.join("-").toLowerCase()}`,
  scope: "pool",
  name: symbols.join(" / "),
  chainId: SEPOLIA,
  spokeId: SPOKE,
  visuals: symbols.map((symbol) => ({ symbol, shortLabel: symbol, bgClassName: "", textClassName: "" })),
  maxLtvPct: 90,
  premiumBps,
  suppliedUsd: 0,
  borrowedUsd: 0,
  availableUsd: 0,
  utilizationPct: 0,
  supplyApyPct: 0,
  borrowAprPct: 0,
  tvlUsd: 0,
  volumeUsd: 0,
  feesUsd: 0,
})

const TOKEN0 = "0x00000000000000000000000000000000000000c1"
const TOKEN1 = "0x00000000000000000000000000000000000000c2"

function loopRowOf(pool: ConvexMarketSnapshot, symbols: readonly [string, string], chainBorrowApyPct: number): ServerLoopMarketRow {
  return {
    chainId: SEPOLIA,
    integrationId: 3,
    marketId: "4",
    slug: pool.slug,
    name: pool.name,
    kind: "full-range",
    active: true,
    poolId: `0x${"11".repeat(32)}`,
    hook: "0x00000000000000000000000000000000000000f4",
    pair: { tokens: [TOKEN0, TOKEN1], symbols, decimals: [18, 18] },
    feeType: "stable",
    tvlUsd: 0,
    swapFeeAprPct: 0,
    donations24hUsd: 0,
    borrow: [{ reserveId: "2", asset: TOKEN0, symbol: symbols[0], borrowApyPct: chainBorrowApyPct }],
    borrowApyPct: chainBorrowApyPct,
    maxLtvPct: 90,
    band: { lower: -887272, upper: 887272 },
  } as unknown as ServerLoopMarketRow
}

beforeEach(() => vi.stubEnv("NEXT_PUBLIC_MARKET_FIXTURES", "on"))
afterEach(() => vi.unstubAllEnvs())

describe("Sepolia's fixture Hubs reconcile on Aave's curve", () => {
  for (const [symbol, chainRate] of FIXTURE_HUBS) {
    describe(symbol, () => {
      const curve = aaveCurveOf(symbol)
      const usage = curve.usagePct
      const rate = curveBorrowAprPct(curve, usage)
      const supply = curveSupplyApyPct(curve, usage)

      it("Earn row: Aave's usage, its curve's rate at that usage, and the supply APY that rate earns", () => {
        const hub = withLendFixture(lendRow(symbol, { borrowAprPct: chainRate }))
        expect(hub.fixture).toBe(true)
        expect(hub.utilizationPct).toBe(usage)
        expect(hub.borrowAprPct).toBeCloseTo(rate, 12)
        // The base Deposit APY (the headline) is the curve's at that usage, less the fee; the risk premiums borrowers pay
        // on top come in on the drawn rate × (1 + the premium share), Aave-like 10–50%.
        const share = fixturePremiumShare(symbol)
        expect(share).toBeGreaterThanOrEqual(0.1)
        expect(share).toBeLessThanOrEqual(0.5)
        expect(hub.supplyApyPct - hub.riskPremiumApyPct!).toBeCloseTo(supply, 12)
        expect(hub.supplyApyPct - hub.riskPremiumApyPct!).toBeCloseTo(
          Math.expm1(((usage / 100) * rate * (1 - curve.feePct / 100)) / 100) * 100,
          12,
        )
        expect(hub.supplyApyPct).toBeCloseTo(curveSupplyApyPct(curve, usage, rate * (1 + share)), 12)
        expect(hub.borrowedUsd + hub.availableUsd).toBeCloseTo(hub.suppliedUsd, 6)
        const market = lendMarketFromSnapshot(lendRow(symbol, { borrowAprPct: chainRate }), 1, 0)
        expect(market.supplyApy * 100).toBeCloseTo(hub.supplyApyPct, 12)
        expect(market.riskPremiumApy! * 100).toBeCloseTo(hub.riskPremiumApyPct!, 12)
        // Every row shows its green "+X%" (at least a cent), and its headline is the base.
        const figures = earnMarketApyFigures(market)
        expect(figures.premiumApyPct).toBeGreaterThanOrEqual(0.01)
        expect(figures.baseApyPct).toBeCloseTo(supply, 1)
        expect(market.utilization * 100).toBeCloseTo(usage, 12)
        expect(market.reserveFactor * 100).toBeCloseTo(curve.feePct, 12)
      })

      it("Borrow asset row = its Hub row (the Spoke's own debt stays real)", () => {
        const hub = withLendFixture(lendRow(symbol, { borrowAprPct: chainRate }))
        const record = borrowAssetFromSnapshot(spokeRow(symbol, { borrowAprPct: chainRate, borrowedUsd: 1_234 }), [])
        expect(record.fixture).toBe(true)
        expect(fixedToNumber(record.borrowConfig.baseBorrowAprWad, 18) * 100).toBeCloseTo(hub.borrowAprPct!, 9)
        expect(fixedToNumber(record.snapshot.totalBorrowedUsd6, 6)).toBe(1_234)
        // The Hub's drawn-only supply APY: the Earn row's base, its premium apart.
        expect(debtReserveFixtureRates(spokeRow(symbol, { borrowAprPct: chainRate }))!.supplyApyPct).toBeCloseTo(
          hub.supplyApyPct - hub.riskPremiumApyPct!,
          12,
        )
      })

      it("rate card: Aave's curve, its current point on the row's usage and rate", () => {
        const irm = fixtureInterestRateModel(lendFixtureRates(lendRow(symbol))!)
        expect(irm).toMatchObject({
          utilizationPct: usage,
          optimalUtilizationPct: curve.optimalPct,
          slopeBelowOptimalPct: curve.slopeBelowPct,
          slopeAboveOptimalPct: curve.slopeAbovePct,
          baseBorrowRatePct: curve.basePct,
        })
        expect(irm.borrowAprPct).toBeCloseTo(rate, 12)
        // The card anchors its curve on the current point: with Aave's own rate there, its base is Aave's base.
        expect(buildBorrowInterestRateCurve(irm.utilizationPct, irm.borrowAprPct, irm).baseApr).toBeCloseTo(curve.basePct, 9)
        for (const at of [0, 25, curve.optimalPct, 95, 100]) {
          expect(borrowAprAtUtilization(at, irm, { utilization: usage, apr: rate })).toBeCloseTo(curveBorrowAprPct(curve, at), 9)
        }
      })

      it("pool and Loop debt: the Hub's rate × (1 + the market's collateral risk)", () => {
        // 0 bps is every Sepolia market today.
        for (const bps of [0, 250]) {
          const pair = [symbol, symbol === "USDT" ? "DAI" : "USDT"] as const
          const pool = poolRow(pair, bps)
          const state = mergeConvexMarketSnapshots(emptyBorrowSystemState("w"), [pool, spokeRow(symbol, { borrowAprPct: chainRate })])
          const [inPool] = selectBorrowableAssets(state, "w", pool.slug)
          expect(inPool!.borrowApr).toBeCloseTo(rate * (1 + bps / 10_000), 9)
          // A Convex per-market rate (pool page borrowables, allocation rows) carries the risk on the chain's rate.
          const rates = fixtureHubRates(SEPOLIA, symbol, 0)!
          const chainMarket = chainRate * (1 + bps / 10_000)
          expect(fixtureMarketBorrowAprPct(rates, { chainMarketAprPct: chainMarket, chainHubAprPct: chainRate })).toBeCloseTo(
            chainRate > 0 ? rate * (1 + bps / 10_000) : rate,
            9,
          )
          expect(fixtureMarketBorrowAprPct(rates, { premiumBps: bps })).toBeCloseTo(rate * (1 + bps / 10_000), 12)
          const [summary] = selectBorrowMarketSummaries(state, "w")
          const loops = loopMarketsFromRows([loopRowOf(pool, pair, Math.expm1(chainMarket / 100) * 100)], () => ({
            pool: { tvlUsd: 0, spoke: SPOKE, riskPremiumBps: summary!.riskPremiumBps },
            assets: selectBorrowableAssets(state, "w"),
          }))
          for (const loop of loops) {
            expect(loop.debt.symbol).toBe(symbol)
            expect(loop.debt.borrowApy * 100).toBeCloseTo(Math.expm1((rate * (1 + bps / 10_000)) / 100) * 100, 9)
          }
        }
      })

      it("Risk Module row and supply-APY line end on the row's figures", () => {
        const risk = { factors: [{ id: "debtLiquidity", value: "0.00%" }] }
        expect(withRiskFixture(risk, SEPOLIA, symbol).factors[0]!.value).toBe(`${usage.toFixed(2)}%`)
        // The tag reads the shown usage, never the chain's near-zero one.
        const kink = aaveCurveOf(symbol).optimalPct
        const tagged = withRiskFixture({ factors: [{ id: "debtLiquidity", value: "0.00%", level: "low" }] }, SEPOLIA, symbol)
        expect(tagged.factors[0]!.level).toBe(usage >= Math.max(kink, 95) ? "high" : usage >= kink ? "moderate" : "low")
        const line = withSupplyApyLineFixture(
          { points: [0, 0, 0], timestamps: [1_000, 4_600, 8_200] },
          { fixture: true, symbol, supplyApyPct: supply },
        )
        expect(line.points.at(-1)).toBeCloseTo(supply, 12)
      })
    })
  }

  it("USDT reads on Aave's curve, raised to its 2.4% lowest supply APY: 71.83% usage, 3.67% borrow APY (3.74% APY), 2.40% supply APY +0.49% premium", () => {
    const hub = withLendFixture(lendRow("USDT", { borrowAprPct: 5.22 }))
    expect(hub.utilizationPct).toBe(71.83)
    expect(hub.borrowAprPct!.toFixed(2)).toBe("3.67")
    expect((Math.expm1(hub.borrowAprPct! / 100) * 100).toFixed(2)).toBe("3.74")
    // The headline is the base Deposit APY; the green "+X%" is what borrowers' risk premiums add.
    const figures = earnMarketApyFigures(lendMarketFromSnapshot(lendRow("USDT", { borrowAprPct: 5.22 }), 1, 0))
    expect(figures.baseApyPct.toFixed(2)).toBe("2.40")
    expect(figures.premiumApyPct.toFixed(2)).toBe("0.49")
  })
})

describe("Sepolia's Hubs with real usage keep the chain's figures", () => {
  // USDC 35.24% at 6.786% / 2.421%; GHO 44.15% at 5.31% / 2.373%; both with a 0% liquidity fee.
  const LIVE = [
    ["USDC", 35.24, 6.786, 2.421],
    ["GHO", 44.15, 5.31, 2.373],
  ] as const

  for (const [symbol, usage, rate, supply] of LIVE) {
    it(`${symbol}: Earn row, Spoke rows (however little a Spoke owes), pool and Loop debt untouched`, () => {
      const hub = lendRow(symbol, { utilizationPct: usage, borrowAprPct: rate, supplyApyPct: supply })
      expect(withLendFixture(hub)).toBe(hub)
      expect(lendFixtureRates(hub)).toBeNull()
      // The Spoke rows carry their own draw-cap usage (0.67% for the v2 volatile USDC Spoke), not the Hub's.
      expect(hubUtilizationFromRates(rate, supply, 0)).toBeCloseTo(usage, 0)
      for (const own of [0, 0.67, 1.65, 17.93]) {
        const spoke = spokeRow(symbol, { utilizationPct: own, borrowAprPct: rate, supplyApyPct: supply, borrowedUsd: own * 10_000 })
        const record = borrowAssetFromSnapshot(spoke, [])
        expect(record.fixture).toBeUndefined()
        expect(fixedToNumber(record.borrowConfig.baseBorrowAprWad, 18) * 100).toBeCloseTo(rate, 9)
        expect(record.snapshot.utilizationPct).toBe(own)
        expect(fixedToNumber(record.snapshot.availableLiquidityUsd6, 6)).toBe(1_000_000)
      }
      const pair = [symbol, "USDT"] as const
      const pool = poolRow(pair, 0)
      const state = mergeConvexMarketSnapshots(emptyBorrowSystemState("w"), [
        pool,
        spokeRow(symbol, { utilizationPct: 0.67, borrowAprPct: rate, supplyApyPct: supply }),
      ])
      const chainApy = Math.expm1(rate / 100) * 100
      const [loop] = loopMarketsFromRows([loopRowOf(pool, pair, chainApy)], () => ({
        pool: { tvlUsd: 0, spoke: SPOKE, riskPremiumBps: 0 },
        assets: selectBorrowableAssets(state, "w"),
      }))
      expect(loop!.debt.borrowApy * 100).toBeCloseTo(chainApy, 12)
      const risk = { factors: [{ id: "debtLiquidity", value: `${usage.toFixed(2)}%` }] }
      expect(withRiskFixture(risk, SEPOLIA, symbol)).toEqual(risk)
    })
  }
})
