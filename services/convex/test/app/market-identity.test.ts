// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Each integration's RiskModule numbers its own markets from 1, so a chain with two integrations lists two markets of
// the same ID. A market is (chain, integration, market ID): each gets its own row, page and lookup.

import { convexTest } from "convex-test"
import { describe, expect, test } from "vitest"
import { fixtureHubAsset, fixtureMarkets } from "@avana/services-common/fixtures"
import schema from "../../convex/schema"
import { api, internal } from "../../convex/_generated/api"

const modules = import.meta.glob("../../convex/**/*.*s")

const base = fixtureMarkets[0]!
const OTHER_SPOKE = "0x00000000000000000000000000000000000000e9"
const snapshot = {
  chainId: base.chainId,
  blockNumber: base.blockNumber,
  timestamp: 0,
  hubs: [],
  hubAssets: [],
  slices: [],
  spokeReserves: [],
  markets: [base, { ...base, integrationId: 3, spoke: OTHER_SPOKE }],
}

describe("market identity", () => {
  test("two integrations' markets of one ID are two rows with their own pages", async () => {
    const t = convexTest(schema, modules)
    await t.mutation(internal.ingest.apply.applySnapshot, { snapshot })
    // A second run replaces each row in place.
    await t.mutation(internal.ingest.apply.applySnapshot, { snapshot })
    const rows = await t.run(async (ctx) => ctx.db.query("markets").collect())
    expect(rows.map((m) => [m.integrationId, m.marketId, m.spoke, m.slug]).sort()).toEqual([
      [1, base.marketId, base.spoke, `ethereum-market-1-${base.marketId}`],
      [3, base.marketId, OTHER_SPOKE, `ethereum-market-3-${base.marketId}`],
    ])
    const got = await t.query(api.collateralMarkets.get, { chainId: base.chainId, integrationId: 3, marketId: base.marketId })
    expect(got?.market.spoke).toBe(OTHER_SPOKE)
    // Without the integration, an ID two integrations list is refused rather than answered with either.
    await expect(t.query(api.collateralMarkets.get, { chainId: base.chainId, marketId: base.marketId })).rejects.toThrow(/pass integrationId/)
  })

  test("replays address-keyed v2 volume without changing the chain checkpoint or other markets", async () => {
    const t = convexTest(schema, modules)
    const { chainId } = base
    const pair = `0x${"a1".repeat(20)}` as const
    const pool = `0x${"0".repeat(24)}${pair.slice(2)}` as const
    const bucketStart = Math.floor(Date.now() / 3_600_000) * 3_600 - 3_600
    await t.run(async (ctx) => {
      await ctx.db.insert("deployments", {
        chainId, chainSlug: "ethereum", hubs: [], lendSpokes: [], cdpSpokes: [], firstLossReserves: [],
        explorerUrl: "", nativeUsdFeed: pair, release: "test",
        integrations: [{ integrationId: 4, kind: "uniswap-v2", lpVault: pair, riskModule: pair, liquidationModule: pair, aaveAdapter: pair, flashloanRepay: pair }],
      })
      await ctx.db.insert("ingestCheckpoints", { chainId, throughBlock: "42", throughBlockHash: "0x", schemaVersion: 1, lastPageHash: "0x", seriesThroughTime: bucketStart + 3_600, updatedAt: 0 })
    })
    await t.mutation(internal.ingest.apply.applySnapshot, {
      snapshot: {
        ...snapshot, hubAssets: [{ ...fixtureHubAsset, chainId, hub: base.hub, underlying: base.tokens[0]! }],
        markets: [{ ...base, integrationId: 4, pool, tokenPricesUsd8: ["100000000", "100000000"] }],
      },
    })
    const record = {
      chainId, scopeKind: "pool", scopeKey: `${chainId}:${pair}`, resolution: "hour", bucketStart,
      blockNumber: "40", values: { swaps: "1", volume0: "10000000", fees0: "30000" },
    }
    const records = [record, { ...record, scopeKey: `${chainId}:${OTHER_SPOKE}` }]
    for (let retry = 0; retry < 2; retry++) {
      expect(await t.mutation(internal.ingest.apply.applyV2Replay, { chainId, records })).toBe(1)
    }
    const [market] = await t.query(api.markets.listBorrowMarketSnapshots, {})
    expect(market).toMatchObject({ venueLabel: "Uniswap v2", volumeUsd: 10, feesUsd: 0.03 })
    const series = await t.query(api.markets.getPoolHeroSeries, { slug: market!.slug, metric: "volume", range: "1D" })
    expect(series?.points.some((point) => point.v === 10)).toBe(true)
    await t.run(async (ctx) => {
      expect(await ctx.db.query("series").collect()).toHaveLength(1)
      expect(await ctx.db.query("ingestCheckpoints").first()).toMatchObject({ throughBlock: "42", seriesThroughTime: bucketStart + 3_600 })
    })
  })
})
