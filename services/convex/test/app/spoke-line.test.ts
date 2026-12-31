// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// A Spoke's own line of a Hub asset (Aave V4: one Hub lends to many Spokes, each within its draw cap): draw cap =
// owed + min(cap room, Hub liquidity), utilization = owed ÷ draw cap. The Borrow asset page charts it (a Loop page
// reads its debt asset's), and the Hub asset's Spoke distribution lists it per Spoke, naming a Loop Spoke for its
// markets.

import { convexTest } from "convex-test"
import { describe, expect, test } from "vitest"
import { FIXTURE_U, FIXTURE_X, fixtureHubAsset, fixtureMarkets, fixtureSlices, fixtureSpokeReserves } from "@avana/services-common/fixtures"
import schema from "../../convex/schema"
import { api, internal } from "../../convex/_generated/api"

const modules = import.meta.glob("../../convex/**/*.*s")

const base = fixtureMarkets[0]!
const CHAIN = base.chainId
const POOL_ID = `0x${"7c".repeat(32)}`
const HOOK = "0x00000000000000000000000000000000000020c0"
const LP_VAULT = "0x0000000000000000000000000000000000000300"
const HASH = `0x${"ab".repeat(32)}`
const market = { ...base, integrationId: 3, pool: POOL_ID }
const HUB_KEY = `${CHAIN}:${fixtureHubAsset.hub}:${fixtureHubAsset.assetId}`
const D = 86_400
const TODAY = Math.floor(Date.now() / 1000 / D) * D
const USDC = (whole: number) => (BigInt(whole) * 1_000_000n).toString()

async function setup() {
  const t = convexTest(schema, modules)
  await t.run(async (ctx) => {
    await ctx.db.insert("deployments", {
      chainId: CHAIN, chainSlug: "ethereum", hubs: [], lendSpokes: [], cdpSpokes: [], explorerUrl: "", nativeUsdFeed: HOOK, release: "test",
      integrations: [{ integrationId: 3, kind: "uniswap-v4", lpVault: LP_VAULT, riskModule: "0x0000000000000000000000000000000000000301", liquidationModule: "0x0000000000000000000000000000000000000302", aaveAdapter: "0x0000000000000000000000000000000000000303", flashloanRepay: "0x0000000000000000000000000000000000000304" }],
      markets: [{ marketId: market.marketId, integrationId: 3, kind: market.kind, name: market.name, pool: POOL_ID, spoke: market.spoke, hub: market.hub, vaultToken: market.vaultToken, lpOracle: market.lpOracle, reserveId: market.reserveId, tokens: [...market.tokens] }],
    })
  })
  await t.mutation(internal.ingest.apply.applySnapshot, {
    snapshot: { chainId: CHAIN, blockNumber: base.blockNumber, timestamp: 0, hubs: [], hubAssets: [fixtureHubAsset], slices: fixtureSlices, spokeReserves: fixtureSpokeReserves, markets: [{ ...market, tokenPricesUsd8: ["100000000", "100000000"] }] },
  })
  const p = {
    schemaVersion: 1, pageHash: HASH, after: null, fromBlock: "5", toBlock: "5", toBlockHash: HASH,
    blocks: [{ number: "5", hash: HASH, timestamp: "1796000060" }],
    records: [
      { kind: "UniswapV4Integration.HookApprovalSet", address: LP_VAULT, args: { hook: HOOK, approved: true } },
      { kind: "LoopHookStable.FeeConfigUpdated", address: HOOK, args: { poolId: POOL_ID, feeConfig: { k: "1", optimalFeeE6: "100", targetMultiplier: "50", referenceSqrtPriceX96: "79228162514264337593543950336" } } },
      { kind: "UniswapV4Integration.PoolRegistered", address: LP_VAULT, args: { poolId: POOL_ID, currency0: market.tokens[0], currency1: market.tokens[1], fee: 8388608, tickSpacing: 1, hooks: HOOK } },
    ].map((r, i) => ({ key: `${CHAIN}:${HASH}:5:${i}`, blockNumber: "5", blockHash: HASH, txHash: HASH, logIndex: i, ...r })),
  }
  expect(await t.mutation(internal.ingest.apply.applyPage, { chainId: CHAIN, page: p })).toEqual({ applied: true })
  const slugs = await t.run(async (ctx) => ({
    hubAsset: (await ctx.db.query("hubAssets").first())!.slug,
    u: (await ctx.db.query("spokeReserves").collect()).find((r) => r.spoke === FIXTURE_U)!.slug,
    market: (await ctx.db.query("markets").first())!.slug,
  }))
  return { t, slugs }
}

/** Three past days of U's slice and the Hub: [owed, drawCap (whole; undefined = not stored), Hub liquidity] → draw cap, utilization. */
const DAYS = [
  { at: TODAY - 3 * D, owed: USDC(1_000_000), drawCap: undefined, liquidity: USDC(7_000_000), cap: 4_000_000, util: 25 },
  { at: TODAY - 2 * D, owed: USDC(500_000), drawCap: "4000000", liquidity: USDC(1_000_000), cap: 1_500_000, util: 100 / 3 },
  { at: TODAY - D, owed: USDC(1_000_000), drawCap: "2000000", liquidity: USDC(7_000_000), cap: 2_000_000, util: 50 },
] as const

async function withSeries(t: Awaited<ReturnType<typeof setup>>["t"]) {
  await t.run(async (ctx) => {
    for (const d of DAYS) {
      const slice = { owed: d.owed, deficit: "0", ...(d.drawCap ? { drawCap: d.drawCap } : {}) }
      await ctx.db.insert("series", { chainId: CHAIN, scopeKind: "hubAssetSpoke", scopeKey: `${HUB_KEY}:${FIXTURE_U}`, resolution: "day", bucketStart: d.at, source: "live", blockNumber: "1", values: slice })
      await ctx.db.insert("series", { chainId: CHAIN, scopeKind: "hubAsset", scopeKey: HUB_KEY, resolution: "day", bucketStart: d.at, source: "live", blockNumber: "1", values: { priceUsd8: "100000000", liquidity: d.liquidity, added: USDC(10_000_000), owed: USDC(3_000_000), utilizationBps: "3000" } })
    }
  })
}

// U: owed 1,000,000.000001, cap 4,000,000, liquidity 7,000,000 → draw cap ≈ 4,000,000, utilization ≈ 25 %.
// X: owed 2,000,000, cap 3,000,000 → draw cap 3,000,000, utilization ≈ 66.67 %.
describe("a Spoke's line", () => {
  test("the Borrow asset charts chart the Spoke's draw cap and utilization, ending at the header's figures", async () => {
    const { t, slugs } = await setup()
    await withSeries(t)
    const head = (await t.query(api.markets.getMarketSnapshot, { scope: "asset", slug: slugs.u }))!
    expect(head.suppliedUsd).toBeCloseTo(4_000_000, 2)
    expect(head.utilizationPct).toBeCloseTo(25, 4)

    const supply = (await t.query(api.markets.getAssetHeroSeries, { slug: slugs.u, metric: "supply", range: "1M" }))!
    expect(supply.points.map((p) => p.v)).toEqual([...DAYS.map((d) => d.cap), head.suppliedUsd])
    const util = (await t.query(api.markets.getAssetHeroSeries, { slug: slugs.u, metric: "utilization", range: "1M" }))!
    util.points.slice(0, 3).forEach((p, i) => expect(p.v).toBeCloseTo(DAYS[i]!.util, 3))
    expect(util.points.at(-1)!.v).toBe(head.utilizationPct)
    // ALL carries the last 24 hours too, ending at the same tip.
    const all = (await t.query(api.markets.getAssetHeroSeries, { slug: slugs.u, metric: "supply", range: "ALL" }))!
    expect(all.intradayPoints!.at(-1)!.v).toBe(head.suppliedUsd)
    // Price stays the Hub's.
    const price = (await t.query(api.markets.getAssetHeroSeries, { slug: slugs.u, metric: "price", range: "1M" }))!
    expect(price.points.at(-1)!.v).toBe(1)

    const sb = (await t.query(api.markets.getSupplyBorrow, { slug: slugs.u }))!
    expect(sb.supplied.points.map((p) => p.v)).toEqual([...DAYS.map((d) => d.cap), head.suppliedUsd])
    expect(sb.utilization.points.at(-1)!.v).toBe(head.utilizationPct)
    expect(sb.utilization.points[2]!.v).toBeCloseTo(50, 4)
  })

  test("the Hub asset's Spoke distribution gives each Spoke its draw cap and utilization, and names the Loop Spoke", async () => {
    const { t, slugs } = await setup()
    const alloc = (await t.query(api.hubAssets.allocationBySlug, { slug: slugs.hubAsset }))!
    const u = alloc.rows.find((r) => r.spoke === FIXTURE_U)!
    const x = alloc.rows.find((r) => r.spoke === FIXTURE_X)!
    expect(u.drawCapUsd).toBeCloseTo(4_000_000, 2)
    expect(u.drawCapUsd).toBeCloseTo(u.owedUsd + u.headroomUsd, 6)
    expect(u.utilizationPct).toBeCloseTo(25, 4)
    expect(u).toMatchObject({ loop: true, loopMarkets: [expect.stringMatching(/ \/ /)], name: "Uniswap v4 Leverage" })
    expect(x.drawCapUsd).toBeCloseTo(3_000_000, 2)
    expect(x.utilizationPct).toBeCloseTo(200 / 3, 4)
    expect(x).not.toHaveProperty("loop")
    expect(x).not.toHaveProperty("name")
  })
})
