/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from "vitest"
import { liquidationThresholdPctFromMaxLtvPct } from "@sandbox/app/lib/borrow-system/liquidation-threshold"
import { isSnapshotPath, resolveSnapshotQuery } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { buildCollateralBands, type CollateralMarketDoc } from "@/app/lib/detail-page/collateral-bands"
import { canonicalBandSlug, poolBandSlugs } from "@/app/lib/borrow-system/pool-groups"
import { SANDBOX_TRANSLATIONS } from "../translations"
import { sandboxPairKind } from "../collateral-bands"

/** Sandbox band markets: every Borrow pool lists a Full range and a Custom range market. */

const ctx = {
  hasEngine: false,
  read: (path: string, args: Record<string, unknown> = {}) =>
    isSnapshotPath(path) ? resolveSnapshotQuery(path, args as any) : Promise.resolve(null),
}
const list = (args: Record<string, unknown> = {}) =>
  SANDBOX_TRANSLATIONS["collateralMarkets:list"]!(args, ctx) as Promise<CollateralMarketDoc[]>

const SLUG = "uni-v3-bluechip-weth-usdt"

describe("Sandbox collateralMarkets:list", () => {
  it("lists a Full range and a Custom range market for each pool, Full range only on a full-range venue", async () => {
    const docs = await list()
    const rows = (await resolveSnapshotQuery("markets:listBorrowMarketSnapshots", {})) as any[]
    const pools = rows.filter((row) => row.scope === "pool")
    // B17: Uniswap v2 and Aerodrome Basic LPs are full range only, so their pools list no Custom range.
    const fullRangeOnly = pools.filter((row) => /^(uniswap v2|aerodrome basic)\b/i.test(String(row.venueLabel ?? "")))
    expect(fullRangeOnly.length).toBeGreaterThan(0)
    expect(docs).toHaveLength(pools.length * 2 - fullRangeOnly.length)
    for (const row of fullRangeOnly) {
      expect(docs.filter((doc) => doc.slug === row.slug || doc.slug === `${row.slug}-custom`).map((doc) => doc.kind)).toEqual(["full-range"])
    }
    expect(poolBandSlugs(SLUG, docs)).toEqual([SLUG, `${SLUG}-custom`])
    expect(canonicalBandSlug(`${SLUG}-custom`, docs)).toBe(SLUG)
  })

  it("splits the pool's TVL across its bands and prices the Custom band around the pair's price", async () => {
    const docs = await list()
    const row = ((await resolveSnapshotQuery("markets:listBorrowMarketSnapshots", {})) as any[]).find(
      (entry) => entry.slug === SLUG,
    )
    const full = docs.find((doc) => doc.slug === SLUG)!
    const bands = buildCollateralBands(docs, { chainId: full.chainId, pool: full.pool })
    expect(bands.map((band) => band.kind)).toEqual(["full", "custom"])
    const [fullBand, custom] = bands as [(typeof bands)[number], (typeof bands)[number]]
    expect((fullBand.tvlUsd ?? 0) + (custom.tvlUsd ?? 0)).toBeCloseTo(row.tvlUsd, 0)
    expect(custom.tvlUsd!).toBeGreaterThan(fullBand.tvlUsd!)
    expect(fullBand.priceLower).toBeNull()
    expect(fullBand.priceUpper).toBeNull()
    // WETH at $1,934 in USDT: the Custom band holds the price.
    expect(custom.priceLower!).toBeLessThan(1934)
    expect(custom.priceUpper!).toBeGreaterThan(1934)
    expect(custom.priceInside).toBe(true)
    // R2#2, R5#9: both bands carry the pool's one Max LTV and the engine's liquidation threshold (Max LTV + 10, at
    // most 95%), the threshold the action's health factor uses, so the page and the action never disagree.
    expect(fullBand.ltv).toBeCloseTo(row.maxLtvPct / 100, 6)
    expect(custom.ltv).toBeCloseTo(fullBand.ltv, 6)
    expect(fullBand.liquidationThreshold).toBeCloseTo(liquidationThresholdPctFromMaxLtvPct(row.maxLtvPct) / 100, 4)
    expect(custom.liquidationThreshold).toBeCloseTo(fullBand.liquidationThreshold, 6)
    expect(fullBand.liquidationBonus).toBeCloseTo(0.07, 6)
    expect(fullBand.positions).toBeGreaterThan(0)
    expect(fullBand.venueHref).toBeNull()
  })

  it("keeps pegged pools' Custom band within 1% of the peg", async () => {
    const docs = await list()
    const full = docs.find((doc) => doc.slug === "uni-v3-stable-usdc-usdt")!
    const [, custom] = buildCollateralBands(docs, { chainId: full.chainId, pool: full.pool })
    expect(custom!.priceLower!).toBeGreaterThan(0.98)
    expect(custom!.priceUpper!).toBeLessThan(1.02)
    expect(custom!.liquidationBonus).toBeCloseTo(0.05, 6)
    expect(sandboxPairKind("USDC", "USDT")).toBe("stable")
    expect(sandboxPairKind("JitoSOL", "SOL")).toBe("smart")
  })

  it("filters by chain and reads the same on every call", async () => {
    const base = await list({ chainId: 8453 })
    expect(base.length).toBeGreaterThan(0)
    expect(base.every((doc) => doc.chainId === 8453)).toBe(true)
    expect(await list()).toEqual(await list())
  })
})
