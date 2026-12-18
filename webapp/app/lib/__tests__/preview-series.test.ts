import { describe, expect, it } from "vitest"
import type { HotMarket } from "@/app/components/hot-markets/hot-markets-model"
import { buildLoopPageData, LOOP_BAND_FEE_MULTIPLIER, loopHeadline } from "@/app/lib/loop-system/read-model"
import type { LoopMarket } from "@/app/lib/loop-system/types"
import {
  configuredPoolFeeApr,
  historySpanDays,
  hotMarketPreviewSlugs,
  inPreview,
  loopPreviewBorrowApy,
  loopPreviewBandFeeApr,
  loopPreviewNetApy,
  loopPreviewQuote,
  PREVIEW_HISTORY_DAYS,
  PREVIEW_NET_APY_CAP,
  previewNetApyCap,
  previewSeries,
  readPreviewSpans,
  lendPreviewSupplyApy,
  withHotMarketPreviewLines,
  withHotMarketsPreview,
  withLoopPreview,
} from "@/app/lib/preview-series"
import { sandboxFeaturedReferenceSeries } from "@/app/lib/sandbox-mode/featured-reference-paths"
import { SANDBOX_POOL_FEE_APR } from "@sandbox/app/lib/sandbox-data/pool-fee-aprs"

const DAY = 86_400
const NOW = 400 * DAY

/** A daily TVL series (`markets.getPoolHeroSeries`) whose stored days start `days` before its last point. */
function daySeries(days: number) {
  const end = Date.UTC(2026, 11, 3)
  return {
    id: "x",
    label: "tvl",
    points: Array.from({ length: days + 1 }, (_, index) => ({
      t: new Date(end - (days - index) * DAY * 1000).toISOString().slice(0, 10),
      v: 1_000 + index,
    })),
  }
}

function market(id: string, slug: string, overrides: Partial<LoopMarket> = {}): LoopMarket {
  return {
    id,
    chainId: 31337,
    marketId: "1",
    integrationId: 3,
    poolSlug: slug,
    poolId: "0x01",
    hook: "0x02",
    pairLabel: "USDC / USDT",
    token0: { address: "0x00000000000000000000000000000000000000a1", symbol: "USDC", decimals: 6, priceUsd: 1 },
    token1: { address: "0x00000000000000000000000000000000000000b2", symbol: "USDT", decimals: 6, priceUsd: 1 },
    debt: {
      address: "0x00000000000000000000000000000000000000c3",
      symbol: "GHO",
      decimals: 18,
      priceUsd: 1,
      reserveId: "7",
      borrowApy: 0.03,
    },
    category: "stable",
    feeMode: "stable",
    bands: [
      {
        slug,
        marketId: "1",
        integrationId: 3,
        range: { kind: "full", lowerPct: 0, upperPct: 0 },
        tickLower: -887_272,
        tickUpper: 887_272,
        collateralFactor: 0.9,
        maxLeverage: 10,
        swapFeeApr: 0,
        tvlUsd: 1e6,
      },
    ],
    tickLower: -887_272,
    tickUpper: 887_272,
    collateralFactor: 0.9,
    minHealthFactor: 1,
    maxLeverage: 10,
    swapFeeApr: 0,
    donations24hUsd: 0,
    netApyAtMax: 0,
    targetLeverage: 5,
    tvlUsd: 1e6,
    availableLiquidityUsd: 1e6,
    status: "active",
    ...overrides,
  }
}

describe("preview history span", () => {
  it("reads the days between a daily series' first and last points", () => {
    expect(historySpanDays(daySeries(13))).toBe(13)
    expect(historySpanDays(daySeries(14))).toBe(14)
    expect(historySpanDays({ points: [] })).toBe(0)
    // #31: a history that never moved is no history yet, so the market keeps its preview line.
    const flat = daySeries(20)
    expect(historySpanDays({ ...flat, points: flat.points.map((point) => ({ ...point, v: 5 })) })).toBe(0)
    expect(historySpanDays(null)).toBeNull()
    expect(historySpanDays([])).toBeNull()
  })

  it("is a preview below 14 days, real data from 14 days on, and real data when the span is unknown", () => {
    expect(PREVIEW_HISTORY_DAYS).toBe(14)
    expect(inPreview(0)).toBe(true)
    expect(inPreview(13.9)).toBe(true)
    expect(inPreview(14)).toBe(false)
    expect(inPreview(undefined)).toBe(false)
  })

  it("reads each slug once and leaves out a read that fails", async () => {
    const asked: string[] = []
    const spans = await readPreviewSpans(["a", "b", "a"], async (slug) => {
      asked.push(slug)
      if (slug === "b") throw new Error("down")
      return daySeries(3)
    })
    expect(asked).toEqual(["a", "b"])
    expect([...spans]).toEqual([["a", 3]])
  })
})

describe("preview figures from the configured rates", () => {
  it("takes the pair's Sandbox fee APR, and the mean of its kind for an unlisted pair", () => {
    expect(configuredPoolFeeApr("USDT", "USDC")).toBeCloseTo(0.042, 9)
    expect(configuredPoolFeeApr("WETH", "USDC")).toBeCloseTo(0.296, 9)
    const stablePeer = configuredPoolFeeApr("USDS", "PYUSD")
    expect(stablePeer).not.toBeNull()
    expect(stablePeer!).toBeGreaterThan(0.02)
    expect(stablePeer!).toBeLessThan(0.05)
  })

  it("quotes a Loop's Net APY at its band's configured fee APR and its borrow APY, at a leverage that fits the cap", () => {
    const loop = market("usdc-usdt--gho", "usdc-usdt")
    const fee = 0.042 * LOOP_BAND_FEE_MULTIPLIER.stable
    const headline = loopHeadline(fee, 0.03, 0.9, "stable", 10)
    // The full target leverage would read about 33%: the preview lowers the leverage to the market's cap.
    expect(headline.netApy).toBeGreaterThan(PREVIEW_NET_APY_CAP)
    const quote = loopPreviewQuote(loop)!
    expect(quote.feeApr).toBeCloseTo(fee, 12)
    expect(quote.leverage).toBeGreaterThan(1)
    expect(quote.leverage).toBeLessThan(headline.targetLeverage)
    expect(quote.netApy).toBeCloseTo(previewNetApyCap(loop.id), 12)
    expect(loopPreviewNetApy(loop)).toBe(quote.netApy)
    // A market under the cap keeps its target leverage.
    const low = market("usdc-usdt--gho", "usdc-usdt", { collateralFactor: 0.5, maxLeverage: 2 })
    const lowHeadline = loopHeadline(fee, 0.03, 0.5, "stable", 2)
    expect(loopPreviewQuote(low)!.leverage).toBe(lowHeadline.targetLeverage)
    expect(loopPreviewNetApy(low)).toBeCloseTo(lowHeadline.netApy, 12)
  })

  // Coordinator's decision, 17 Dec: USDT/WETH read about 96% at the full target leverage.
  it("keeps every preview Net APY within 25% or at its fee APR, each market at its own cap, with a fee APR that adds up", () => {
    const pairs = Object.keys(SANDBOX_POOL_FEE_APR).map((key) => key.split("/") as [string, string])
    const shown = new Set<string>()
    for (const [a, b] of pairs) {
      for (const category of ["stable", "smart", "blue-chip"] as const) {
        const loop = market(`${a}-${b}--usdt-${category}`, "x", {
          category,
          token0: { ...market("x", "x").token0, symbol: a },
          token1: { ...market("x", "x").token1, symbol: b },
          debt: { ...market("x", "x").debt, symbol: "USDT", borrowApy: 0 },
        })
        const quote = loopPreviewQuote(loop)!
        // A band whose fee APR alone passes the cap is quoted at 1x and reads that fee APR, never cut.
        expect(quote.netApy).toBeLessThanOrEqual(Math.max(PREVIEW_NET_APY_CAP, quote.feeApr) + 1e-12)
        if (quote.feeApr > PREVIEW_NET_APY_CAP) expect(quote.leverage).toBe(1)
        expect(quote.leverage).toBeGreaterThanOrEqual(1)
        // Fees beat the borrow cost here, so the Net APY is never below the fee APR the row shows.
        if (quote.feeApr > quote.borrowApy) expect(quote.netApy).toBeGreaterThanOrEqual(quote.feeApr - 1e-12)
        shown.add((quote.netApy * 100).toFixed(2))
      }
    }
    // Capped markets do not all read one figure.
    expect(shown.size).toBeGreaterThan(10)
    expect(previewNetApyCap("a")).toBeGreaterThanOrEqual(0.19)
    expect(previewNetApyCap("a")).toBeLessThanOrEqual(PREVIEW_NET_APY_CAP)
  })

  it("draws the Sandbox's Featured shape the market id picks, ending at the figure, the same on every call", () => {
    const a = previewSeries("usdc-usdt--gho", 25, NOW)
    expect(previewSeries("usdc-usdt--gho", 25, NOW)).toEqual(a)
    expect(a.seeded).toBe(true)
    expect(a.values.at(-1)).toBeCloseTo(25, 9)
    expect(a.timestamps.at(-1)).toBe(NOW)
    expect(a.timestamps[0]).toBe(NOW - PREVIEW_HISTORY_DAYS * DAY)
    expect(new Set(a.values).size).toBeGreaterThan(1)
    const shapes = [0, 1, 2].map((index) => sandboxFeaturedReferenceSeries(index, 25))
    expect(shapes).toContainEqual(a.values)
  })
})

describe("Loop page preview", () => {
  const young = market("young--gho", "young")
  const old = market("old--gho", "old", { netApyAtMax: 0.12, pairLabel: "WETH / USDC" })
  const read = async (slug: string) => daySeries(slug === "young" ? 3 : 20)

  it("shows a young market's preview line and figure, keeps a market with 14 days' history real, and labels the average", async () => {
    const page = await withLoopPreview(buildLoopPageData([young, old], new Map(), NOW), read, NOW, "real")
    const preview = loopPreviewNetApy(young)! * 100
    const youngCard = page.featured.find((card) => card.marketId === "young--gho")!
    expect(youngCard.preview).toBe(true)
    expect(youngCard.netApyPct).toBeCloseTo(preview, 9)
    expect(youngCard.series.seeded).toBe(true)
    expect(youngCard.series.values.at(-1)).toBeCloseTo(preview, 9)
    const oldCard = page.featured.find((card) => card.marketId === "old--gho")!
    expect(oldCard.preview).toBeUndefined()
    expect(oldCard.netApyPct).toBeCloseTo(12, 9)
    expect(page.heroMetrics.preview).toBe(true)
    expect(page.heroMetrics.averageMaxApy).toBeCloseTo((preview / 100 + 0.12) / 2, 9)
  })

  it("S44: seeded (the default) gives the list, the cards and the average one figure, never negative", async () => {
    const page = await withLoopPreview(buildLoopPageData([young, old], new Map(), NOW), read, NOW)
    for (const card of page.featured) {
      const row = page.rows.find((entry) => entry.href.includes(card.marketId))!
      expect(row.apy).toBe(`${card.netApyPct.toFixed(2)}%`)
      expect(card.netApyPct).toBeGreaterThanOrEqual(0)
    }
  })

  // Checks 71, 72 (17 Dec): a row read a preview Net APY beside "Fee APR 0.00%" and "Utilization 0%".
  it("gives a preview row a Fee APR and a Utilization that agree with its Net APY", async () => {
    const page = await withLoopPreview(buildLoopPageData([young, old], new Map(), NOW), read, NOW)
    for (const row of page.rows) {
      expect(Number.parseFloat(row.swapFeeApr ?? "0")).toBeGreaterThan(0)
      expect(row.capacityFilledPct).toBeGreaterThanOrEqual(35)
      expect(row.capacityFilledPct).toBeLessThan(75)
      // The row names its preview figures (the table's "Preview" label reads these).
      expect(row.preview).toBe(true)
      expect(row.previewFeeApr).toBe(true)
    }
  })

  // Sepolia, 17 Dec: USDT/WETH read a 106% preview Net APY because nobody had borrowed yet (borrow APY 0).
  it("charges a preview market the debt token's configured borrow APY while the chain's is zero", async () => {
    const idle = { ...young, debt: { ...young.debt, symbol: "USDT", borrowApy: 0 } }
    expect(loopPreviewBorrowApy(idle)).toBe(0.048)
    expect(loopPreviewBorrowApy(young)).toBeNull()
    const free = loopHeadline(loopPreviewBandFeeApr(idle)!, 0, idle.collateralFactor, idle.category, idle.maxLeverage)
    expect(loopPreviewNetApy(idle)!).toBeLessThan(free.netApy)
    const page = await withLoopPreview(buildLoopPageData([idle], new Map(), NOW), read, NOW)
    expect(page.rows[0]!.borrowApy).toBe("4.80%")
    expect(page.rows[0]!.previewBorrowApy).toBe(true)
    // A market that already has a borrow rate keeps it, unlabelled.
    const kept = await withLoopPreview(buildLoopPageData([young], new Map(), NOW), read, NOW)
    expect(kept.rows[0]!.borrowApy).toBe("3.00%")
    expect(kept.rows[0]!.previewBorrowApy).toBeUndefined()
  })

  it("leaves the page as it was once every market has 14 days, or when the history cannot be read", async () => {
    const base = buildLoopPageData([young, old], new Map(), NOW)
    expect(await withLoopPreview(base, async () => daySeries(PREVIEW_HISTORY_DAYS), NOW, "real")).toBe(base)
    expect(await withLoopPreview(base, async () => Promise.reject(new Error("down")), NOW, "real")).toBe(base)
  })
})

describe("Hot markets preview", () => {
  const row = (product: HotMarket["product"], id: string, apyPct: number, iconSymbols: string[]): HotMarket => ({
    id,
    product,
    name: id,
    apyPct,
    tvlUsd: 1e6,
    active: true,
    iconSymbols,
    series: [apyPct, apyPct],
    href: `/${product}/${id}`,
    changePct: 0,
  })
  const loops = [market("usdc-usdt--gho", "usdc-usdt")]
  const rows = [
    row("lend", "usdc", 4, ["USDC"]),
    row("loop", "usdc-usdt--gho", 0, ["USDC", "USDT"]),
    row("borrow", "weth-usdc", 0, ["WETH", "USDC"]),
  ]

  it("reads a Loop's history by its quoted band and a Borrow pool's by its slug", () => {
    expect(hotMarketPreviewSlugs(rows, loops)).toEqual(["usdc-usdt", "weth-usdc"])
  })

  it("gives young Loop and Borrow rows their preview line and APY, and leaves an earning Lend row alone", () => {
    const spans = new Map([
      ["usdc-usdt", 2],
      ["weth-usdc", 5],
    ])
    const out = withHotMarketsPreview(rows, loops, spans)
    const loop = out.find((entry) => entry.product === "loop")!
    const borrow = out.find((entry) => entry.product === "borrow")!
    expect(loop.preview).toBe(true)
    expect(loop.apyPct).toBeCloseTo(loopPreviewNetApy(loops[0]!)! * 100, 9)
    expect(loop.series?.at(-1)).toBeCloseTo(loop.apyPct, 9)
    expect(borrow.preview).toBe(true)
    expect(borrow.apyPct).toBeCloseTo(29.6, 9)
    expect(out.find((entry) => entry.product === "lend")).toEqual(rows[0])
  })

  it("keeps real data for a market with 14 days of history, and never lists a market that shows no rate", () => {
    const earning = rows.map((entry) => ({ ...entry, apyPct: entry.apyPct || 3 }))
    expect(withHotMarketsPreview(earning, loops, new Map([["usdc-usdt", 14], ["weth-usdc", 30]]))).toEqual(earning)
    // The Loop and Borrow rows read 0% and have their 14 days: they drop out, the Lend row stays.
    expect(withHotMarketsPreview(rows, loops, new Map([["usdc-usdt", 14], ["weth-usdc", 30]]))).toEqual([rows[0]])
  })

  it("gives a Lend market earning nothing its preview supply APY, or leaves it out without a configured rate", () => {
    const out = withHotMarketsPreview([row("lend", "usdt", 0, ["USDT"]), row("lend", "zzz", 0, ["ZZZ"])], loops, new Map())
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ id: "usdt", preview: true })
    expect(out[0]!.apyPct).toBeCloseTo(lendPreviewSupplyApy("USDT", "usdt")! * 100, 9)
    expect(out[0]!.apyPct).toBeGreaterThan(0)
  })

  it("draws the preview line to a row's own rate while its history has not moved, and keeps a line that has", () => {
    const level = row("umbrella", "gho", 9.58, ["GHO"])
    const real = { ...row("lend", "usdc", 4, ["USDC"]), series: [3.2, 3.6, 4], changePct: 0.8 }
    const [first, second] = withHotMarketPreviewLines([level, real])
    expect(first).toMatchObject({ apyPct: 9.58, preview: true })
    expect(first!.series!.length).toBeGreaterThan(2)
    expect(first!.series!.at(-1)).toBeCloseTo(9.58, 9)
    expect(first!.changePct).toBeCloseTo(first!.series!.at(-1)! - first!.series![0]!, 9)
    expect(second).toEqual(real)
  })
})
