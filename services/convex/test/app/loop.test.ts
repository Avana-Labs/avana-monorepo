// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Loop queries on imported data: a hooked v4 pool's markets are listed with their fee type, a pledged NFT's ledger is
// built from the LPVault and Spoke logs of the export and the indexer's per-NFT series, and the cashflow keeps swap
// fees, verified donations, borrow interest and execution costs apart. A rewind removes the Loop rows above it.

import { convexTest } from "convex-test"
import { describe, expect, test } from "vitest"
import { fixtureHubAsset, fixtureMarkets, fixtureSpokeReserves } from "@avana/services-common/fixtures"
import { SERIES_SCHEMA_VERSION } from "@avana/services-common/series"
import schema from "../../convex/schema"
import { api, internal } from "../../convex/_generated/api"

const modules = import.meta.glob("../../convex/**/*.*s")

const base = fixtureMarkets[0]!
const CHAIN = base.chainId
const POOL_ID = `0x${"7c".repeat(32)}`
const HOOK = "0x00000000000000000000000000000000000020c0"
const LP_VAULT = "0x0000000000000000000000000000000000000300"
const ADAPTER = "0x0000000000000000000000000000000000000303"
const WALLET = "0x00000000000000000000000000000000000000c0"
const PROXY = "0x00000000000000000000000000000000000000c1"
const KEY = `0x${"00".repeat(31)}2a`
const HASH = `0x${"ab".repeat(32)}`
const market = { ...base, integrationId: 3, pool: POOL_ID }

async function setup() {
  const t = convexTest(schema, modules)
  await t.run(async (ctx) => {
    await ctx.db.insert("deployments", {
      chainId: CHAIN, chainSlug: "ethereum", hubs: [], lendSpokes: [], cdpSpokes: [], explorerUrl: "", nativeUsdFeed: HOOK, release: "test",
      integrations: [{ integrationId: 3, kind: "uniswap-v4", lpVault: LP_VAULT, riskModule: "0x0000000000000000000000000000000000000301", liquidationModule: "0x0000000000000000000000000000000000000302", aaveAdapter: ADAPTER, flashloanRepay: "0x0000000000000000000000000000000000000304" }],
      markets: [{ marketId: market.marketId, integrationId: 3, kind: market.kind, name: market.name, pool: POOL_ID, spoke: market.spoke, hub: market.hub, vaultToken: market.vaultToken, lpOracle: market.lpOracle, reserveId: market.reserveId, tokens: [...market.tokens] }],
    })
  })
  await t.mutation(internal.ingest.apply.applySnapshot, { snapshot: { chainId: CHAIN, blockNumber: base.blockNumber, timestamp: 0, hubs: [], hubAssets: [], slices: [], spokeReserves: [], markets: [market] } })
  let logIndex = 0
  let after: string | null = null
  const page = async (block: number, records: { kind: string; address: string; args: Record<string, unknown> }[]) => {
    const n = String(block)
    const p = {
      schemaVersion: 1, pageHash: HASH, after: after === null ? null : { throughBlock: after }, fromBlock: n, toBlock: n, toBlockHash: HASH,
      blocks: [{ number: n, hash: HASH, timestamp: String(1_796_000_000 + block * 12) }],
      records: records.map((r) => ({ key: `${CHAIN}:${HASH}:${block}:${logIndex}`, blockNumber: n, blockHash: HASH, txHash: HASH, logIndex: logIndex++, ...r })),
    }
    expect(await t.mutation(internal.ingest.apply.applyPage, { chainId: CHAIN, page: p })).toEqual({ applied: true })
    after = n
  }
  // The hook's fee policy is set before the pool's registration; the indexer adds the key's hook to PoolRegistered.
  const policy = { k: "16000000", optimalFeeE6: "100", targetMultiplier: "50", referenceSqrtPriceX96: "79228162514264337593543950336" }
  await page(5, [
    { kind: "UniswapV4Integration.HookApprovalSet", address: LP_VAULT, args: { hook: HOOK, approved: true } },
    { kind: "LoopHookStable.FeeConfigUpdated", address: HOOK, args: { poolId: POOL_ID, feeConfig: policy } },
    // VolatilePair's per-block fee state is logged but is not a configuration.
    { kind: "LoopHookVolatile.FeeStateUpdated", address: HOOK, args: { poolId: POOL_ID, blockNumber: "5", sqrtPriceTopX96: "1", askPermFeeE6: "1", bidPermFeeE6: "1", tempFeeE6: "0", tempOnBid: false } },
    { kind: "UniswapV4Integration.PoolRegistered", address: LP_VAULT, args: { poolId: POOL_ID, currency0: market.tokens[0], currency1: market.tokens[1], fee: 8388608, tickSpacing: 1, hooks: HOOK } },
    // A hookless pool registered on the same LPVault is not a Loop pool.
    { kind: "UniswapV4Integration.PoolRegistered", address: LP_VAULT, args: { poolId: `0x${"5e".repeat(32)}`, currency0: market.tokens[0], currency1: market.tokens[1], fee: 100, tickSpacing: 1, hooks: `0x${"0".repeat(40)}` } },
  ])
  return { t, page, policy }
}

describe("loop queries", () => {
  test("list the markets of a hooked pool with their fee type", async () => {
    const { t, policy } = await setup()
    const rows = await t.query(api.loop.markets, {})
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ marketId: market.marketId, poolId: POOL_ID, hook: HOOK, feeType: "stable", swapFeeAprPct: 0, donations24hUsd: 0, band: { lower: market.bandLower, upper: market.bandUpper } })
    expect(await t.query(api.loop.market, { slug: rows[0]!.slug })).toMatchObject({ feeConfig: policy, recentExecutions: [] })
  })

  test("drop a hook's markets once its LPVault removes it from the approved list, and list them again on re-approval", async () => {
    const { t, page } = await setup()
    const [row] = await t.query(api.loop.markets, {})
    await page(6, [{ kind: "UniswapV4Integration.HookApprovalSet", address: LP_VAULT, args: { hook: HOOK, approved: false } }])
    expect(await t.query(api.loop.markets, {})).toEqual([])
    expect(await t.query(api.loop.market, { slug: row!.slug })).toBeNull()
    // Another LPVault's approval of the same hook does not count for this pool.
    await page(7, [{ kind: "UniswapV4Integration.HookApprovalSet", address: "0x00000000000000000000000000000000000009a0", args: { hook: HOOK, approved: true } }])
    expect(await t.query(api.loop.markets, {})).toEqual([])
    await page(8, [{ kind: "UniswapV4Integration.HookApprovalSet", address: LP_VAULT, args: { hook: HOOK, approved: true } }])
    expect((await t.query(api.loop.markets, {})).map((m) => m.slug)).toEqual([row!.slug])
  })

  test("build a pledged NFT's ledger and cashflow from the import", async () => {
    const { t, page } = await setup()
    await page(10, [
      { kind: "AaveAdapter.AccountCreated", address: ADAPTER, args: { wallet: WALLET, marketId: market.marketId, account: PROXY } },
      { kind: "LPVault.PositionPledged", address: LP_VAULT, args: { positionKey: KEY, account: PROXY, marketId: market.marketId, from: WALLET, liquidity: "1000", credit: "900" } },
      { kind: "AaveAdapter.Pledged", address: ADAPTER, args: { wallet: WALLET, marketId: market.marketId, positionKey: KEY, credit: "900" } },
    ])
    await page(11, [
      { kind: "AaveSpoke.Borrow", address: market.spoke, args: { reserveId: "1", caller: ADAPTER, user: PROXY, drawnShares: "1", drawnAmount: "10000000000" } },
      { kind: "AaveSpoke.UpdateUserRiskPremium", address: market.spoke, args: { user: PROXY, riskPremium: "2000" } },
      // A stranger's borrow on the same Spoke is not the account's.
      { kind: "AaveSpoke.Borrow", address: market.spoke, args: { reserveId: "1", caller: ADAPTER, user: WALLET, drawnShares: "1", drawnAmount: "77" } },
    ])
    await page(12, [
      { kind: "AaveSpoke.Repay", address: market.spoke, args: { reserveId: "1", caller: ADAPTER, user: PROXY, drawnShares: "1", totalAmountRepaid: "2000000000", premiumDelta: { sharesDelta: "0", offsetRayDelta: "0", restoredPremiumRay: "0" } } },
      { kind: "LPVault.FeesCollected", address: LP_VAULT, args: { positionKey: KEY, recipient: WALLET, amount0: "50", amount1: "0" } },
    ])
    const totals = { borrowed: "1000", swappedIn: "500", swappedOut: "499", repaid: "1", refundedDebt: "0", refundedOther: "2", liquidityAdded: "700", finalDebt: "999", healthFactor: "1500000000000000000" }
    await page(13, [{ kind: "LoopExecutor.LoopExecuted", address: "0x00000000000000000000000000000000000020e0", args: { wallet: WALLET, positionKey: KEY, marketId: market.marketId, reserveId: "1", totals } }])
    const pledgedAt = (1_796_000_000 + 120) * 1000
    const hour = Math.floor(pledgedAt / 1000 / 3_600) * 3_600 + 3_600
    await t.run(async (ctx) => {
      await ctx.db.insert("series", { chainId: CHAIN, scopeKind: "nft", scopeKey: `${CHAIN}:${LP_VAULT}:${KEY}`, resolution: "hour", bucketStart: hour, source: "live", blockNumber: "13", values: { donations0: "25", donations1: "4", executionSwapFees0: "3", executionGasWei: "900", loops: "1" } })
    })

    expect(await t.query(api.loop.positionsForWallet, { wallet: WALLET })).toEqual([
      { chainId: CHAIN, lpVault: LP_VAULT, positionKey: KEY, integrationId: 3, marketId: market.marketId, marketSlug: expect.any(String), held: true },
    ])
    const view = await t.query(api.loop.position, {
      chainId: CHAIN, lpVault: LP_VAULT, positionKey: KEY,
      live: { held: ["30", "0"], uncollected: ["70", "10"], baseline: ["10", "0"], debts: [{ reserveId: "1", debt: "8040000000" }] },
    })
    expect(view?.position).toMatchObject({ account: PROXY, wallet: WALLET, held: true, integrationId: 3 })
    expect(view?.ledger).toMatchObject({ collected: ["50", "0"], donations: ["25", "4"], debt: [{ reserveId: "1", borrowed: "10000000000", repaid: "2000000000" }], riskPremiumBps: 2_000, loops: 1 })
    expect(view?.cashflow).toMatchObject({
      swapFeesEarned: ["115", "6"],
      donationsReceived: ["25", "4"],
      borrowInterest: [{ reserveId: "1", currentDebt: "8040000000", accrued: "40000000" }],
      executionCosts: { swapFees: ["3", "0"], gasWei: "900" },
    })
    expect(view?.history.map((h) => h.kind)).toEqual(["loop", "collected", "repay", "borrow", "pledged"])
    expect(view?.executions).toEqual([expect.objectContaining({ kind: "loop", liquidityDelta: "700", borrowed: "1000", finalDebt: "999", healthFactorWad: "1500000000000000000" })])
    const detail = await t.query(api.loop.market, { slug: view!.market!.slug })
    expect(detail?.recentExecutions.map((e) => e.kind)).toEqual(["loop"])
    // Every imported row of the account carries the wallet, so each is one wallet-first indexed read.
    await t.run(async (ctx) => {
      const positionRows = await ctx.db.query("positionEvents").withIndex("by_wallet", (q) => q.eq("wallet", WALLET)).collect()
      expect(positionRows.map((r) => r.kind).sort()).toEqual(["collected", "pledged", "wallet"])
      const debtRows = await ctx.db.query("accountDebtEvents").withIndex("by_wallet_at", (q) => q.eq("wallet", WALLET)).collect()
      expect(debtRows.map((r) => r.kind).sort()).toEqual(["borrow", "premium", "repay"])
      const executions = await ctx.db.query("loopExecutions").withIndex("by_wallet_at", (q) => q.eq("wallet", WALLET)).collect()
      expect(executions).toHaveLength(1)
    })
    // The band holds the one pledged NFT; no swap yet, so no price and no range.
    expect(detail?.bands).toMatchObject({ pool: POOL_ID, tick: null, asOf: null, bands: [{ marketId: market.marketId, positions: 1, tickLower: market.bandLower, tickUpper: market.bandUpper, inRange: null }] })
    await t.run(async (ctx) => {
      await ctx.db.insert("series", { chainId: CHAIN, scopeKind: "pool", scopeKey: `${CHAIN}:${POOL_ID}`, resolution: "hour", bucketStart: 7_200, source: "live", blockNumber: "14", values: { sqrtPriceX96: "79228162514264337593543950336", tick: "0" } })
    })
    const priced = await t.query(api.loop.market, { slug: view!.market!.slug })
    expect(priced?.bands).toMatchObject({ tick: 0, sqrtPriceX96: "79228162514264337593543950336", asOf: { bucketStart: 7_200, blockNumber: "14" }, bands: [{ inRange: market.bandLower <= 0 && 0 < market.bandUpper }] })
    expect(await t.query(api.detailHydration.getBorrowPoolDetail, { slug: view!.market!.slug }).then((d) => d.bands?.bands[0]?.positions)).toBe(1)

    // A rewind to block 11 removes the repay and the collection.
    // The pull calls rewind until it reports done: logs first, then the derived rows.
    while (!(await t.mutation(internal.ingest.apply.rewind, { chainId: CHAIN, throughBlock: "11", throughBlockHash: HASH, batch: 100 })).done);
    const rewound = await t.query(api.loop.position, { chainId: CHAIN, lpVault: LP_VAULT, positionKey: KEY })
    expect(rewound?.ledger).toMatchObject({ collected: ["0", "0"], debt: [{ reserveId: "1", borrowed: "10000000000", repaid: "0" }] })
    expect(rewound?.cashflow).toBeNull()
  })
})

describe("loop rate history", () => {
  test("read each market's swap-fee and borrow APRs from the stored series, and nothing without them", async () => {
    const { t } = await setup()
    await t.mutation(internal.ingest.apply.applySnapshot, { snapshot: { chainId: CHAIN, blockNumber: base.blockNumber, timestamp: 0, hubs: [], hubAssets: [fixtureHubAsset], slices: [], spokeReserves: fixtureSpokeReserves, markets: [{ ...market, tokenPricesUsd8: ["100000000", "100000000"] }] } })
    const [row] = await t.query(api.loop.markets, {})
    const reserveId = fixtureSpokeReserves.find((r) => r.spoke === market.spoke)!.reserveId
    // An unlisted market is left out; a listed one without series has no points (the app then seeds its line).
    expect(await t.query(api.loop.rateHistory, { markets: [{ slug: "nope", reserveId }, { slug: row!.slug, reserveId }] })).toEqual([{ slug: row!.slug, reserveId, points: [] }])

    const HOUR = 3_600
    const now = Math.floor(Date.now() / 1000 / HOUR) * HOUR
    const hubKey = `${CHAIN}:${fixtureHubAsset.hub}:${fixtureHubAsset.assetId}`
    await t.run(async (ctx) => {
      for (let at = now - 3 * 86_400; at <= now; at += HOUR) {
        await ctx.db.insert("series", { chainId: CHAIN, scopeKind: "pool", scopeKey: `${CHAIN}:${POOL_ID}`, resolution: "hour", bucketStart: at, source: "live", blockNumber: "20", values: { sqrtPriceX96: "79228162514264337593543950336", tick: "0", liquidity: "1000000000000", fees0: "1000", fees1: "1000" } })
      }
      await ctx.db.insert("series", { chainId: CHAIN, scopeKind: "hubAsset", scopeKey: hubKey, resolution: "day", bucketStart: Math.floor(now / 86_400) * 86_400 - 10 * 86_400, source: "live", blockNumber: "20", values: { drawnRateRay: "40000000000000000000000000" } })
    })
    const [history] = await t.query(api.loop.rateHistory, { markets: [{ slug: row!.slug, reserveId }] })
    // Points start once the pool has a full 24 h behind them, every 6 h; the drawn 4 % carries the market's collateral risk.
    expect(history!.points.length).toBeGreaterThanOrEqual(7)
    for (const p of history!.points) {
      expect(p.t % (6 * HOUR)).toBe(0)
      expect(p.borrowAprPct).toBeCloseTo(4 * (1 + market.collateralRiskBps / 10_000), 4)
      expect(p.swapFeeAprPct).toBeGreaterThanOrEqual(0)
    }
  })
})

describe("series schema version", () => {
  test("a checkpoint imported under another version restarts the series import once, and a page keeps the version", async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      await ctx.db.insert("deployments", { chainId: CHAIN, chainSlug: "ethereum", hubs: [], lendSpokes: [], cdpSpokes: [], explorerUrl: "", nativeUsdFeed: HOOK, release: "test" })
      await ctx.db.insert("ingestCheckpoints", { chainId: CHAIN, throughBlock: "0", throughBlockHash: HASH, schemaVersion: 1, lastPageHash: "0x", seriesThroughTime: 7_200, updatedAt: 0 })
    })
    const checkpoint = () => t.run(async (ctx) => ctx.db.query("ingestCheckpoints").first())
    expect(await t.mutation(internal.ingest.apply.resetSeriesCursor, { chainId: CHAIN, version: SERIES_SCHEMA_VERSION })).toEqual({ reset: true })
    expect(await checkpoint()).toMatchObject({ seriesThroughTime: -1, seriesSchemaVersion: SERIES_SCHEMA_VERSION })
    // An event page rewrites the checkpoint row and keeps the recorded series version.
    const p = { schemaVersion: 1, pageHash: HASH, after: { throughBlock: "0" }, fromBlock: "1", toBlock: "1", toBlockHash: HASH, blocks: [{ number: "1", hash: HASH, timestamp: "1796000000" }], records: [] }
    expect(await t.mutation(internal.ingest.apply.applyPage, { chainId: CHAIN, page: p })).toEqual({ applied: true })
    expect(await checkpoint()).toMatchObject({ throughBlock: "1", seriesSchemaVersion: SERIES_SCHEMA_VERSION })
    expect(await t.mutation(internal.ingest.apply.resetSeriesCursor, { chainId: CHAIN, version: SERIES_SCHEMA_VERSION })).toEqual({ reset: false })
  })
})
