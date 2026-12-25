// @vitest-environment node
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The reads every visitor's pages run, on a chain the size of the Sepolia release (market-world.ts): each answers what
// the full read answered, from fewer documents. MEASURE_OUT=<file> writes each query's reads and answers.

import { writeFileSync } from "node:fs"
import { convexTest } from "convex-test"
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest"
import schema from "../../convex/schema"
import { internal } from "../../convex/_generated/api"
import type { MutationCtx } from "../../convex/_generated/server"
import { listRow, readMarketSnapshots } from "../../convex/markets"
import { rateHistory, readLoopMarkets } from "../../convex/loop"
import { readClocks } from "../../convex/deployments"
import { backfill } from "../../convex/migrations/poolHours"
import { borrowPrincipal } from "../../convex/wallet/positions"
import { combineSources, type StoredPoint } from "../../convex/lib/charts"
import { poolSeriesKey } from "../../convex/lib/format"
import { loopRateHistory } from "../../convex/lib/loop"
import { hubAssetKey } from "../../convex/lib/pages"
import { loadValues, loadWorld, poolPricing, scopePoints, snapshotRows } from "../../convex/model"
import { CHAIN, SIZE, WALLET, counted, debtReserveOf, kb, seedLogs, seedWorld, spokeOf, type Reads } from "./market-world"

const modules = import.meta.glob("../../convex/**/*.*s")
const NOW = 1_798_000_000
const HOUR = 3_600
const DAY = 86_400

const handler = <A, R>(fn: unknown) => (fn as { _handler: (ctx: unknown, args: A) => Promise<R> })._handler
const firstDebtOf = (spoke: string) => [...Array(SIZE.debtReserves).keys()].map(debtReserveOf).find((r) => r.spoke === spoke)!
const loopKeys = Array.from({ length: 12 }, (_, p) => ({ slug: `pool-${p}`, reserveId: firstDebtOf(spokeOf(p % SIZE.spokes)).reserveId }))
const signedIn = { getUserIdentity: async () => ({ subject: WALLET, scope: "wallet-dev", issuer: "test", tokenIdentifier: WALLET }) }

async function backfillPools(t: ReturnType<typeof convexTest>) {
  let cursor: string | null = null
  for (;;) {
    let next: string | null = null
    const scheduler = { runAfter: async (_ms: number, _fn: unknown, args: { cursor: string }) => void (next = args.cursor) }
    const r = await t.run((ctx) => handler<{ cursor: string | null }, { done: boolean }>(backfill)({ ...ctx, scheduler }, { cursor }))
    if (r.done) return
    cursor = next
  }
}

/** The rate chart from every stored bucket of its 7 days, as it read before. */
async function rateHistoryFromAllRows(ctx: MutationCtx, slug: string, reserveId: string) {
  const w = await loadValues(ctx)
  const m = w.markets.find((x) => x.slug === slug)!
  const reserve = w.reserves.find((r) => r.chainId === m.chainId && r.spoke === m.spoke && r.reserveId === reserveId)!
  const step = 6 * HOUR
  const from = Math.floor(NOW / step) * step - 7 * DAY
  const key = hubAssetKey(reserve)
  const debt = combineSources("hubAsset", (await scopePoints(ctx, "hubAsset", key, "hour", from - 2 * DAY)) as StoredPoint[])
  for (const [start, values] of combineSources("hubAsset", (await scopePoints(ctx, "hubAsset", key, "day", from - 90 * DAY)) as StoredPoint[])) {
    if (!debt.has(start + DAY - 1)) debt.set(start + DAY - 1, values)
  }
  const pool = combineSources("pool", (await scopePoints(ctx, "pool", poolSeriesKey(m), "hour", from - DAY)) as StoredPoint[])
  const points = loopRateHistory({ pool, debt, band: { tickLower: m.bandLower, tickUpper: m.bandUpper }, pricing: poolPricing(w, m), collateralRiskBps: m.collateralRiskBps, from, now: NOW, step })
  return { slug, reserveId, points }
}

describe("reads on a Sepolia-size chain", () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(NOW * 1000)
  })
  afterAll(() => vi.useRealTimers())

  test("each read answers as the full read did, from fewer documents", async () => {
    const t = convexTest(schema, modules)
    await t.run((ctx) => seedWorld(ctx, NOW))
    await t.run((ctx) => seedLogs(ctx, NOW))
    const reads: Record<string, Reads> = {}
    const answers: Record<string, unknown> = {}
    const measure = (name: string, read: (ctx: MutationCtx) => Promise<unknown>) =>
      t.run(async (raw) => {
        const { ctx, reads: r } = counted(raw)
        answers[name] = await read(ctx)
        reads[name] = r
        return answers[name]
      })

    // Before any pool row exists the lists read the series, and answer as the full read does.
    const fullRead = await t.run(async (ctx) => (await snapshotRows(ctx, await loadWorld(ctx), NOW)).map(listRow))
    expect(await t.run((ctx) => readMarketSnapshots(ctx))).toEqual(fullRead)
    const loopFromSeries = await t.run((ctx) => readLoopMarkets(ctx))

    await backfillPools(t)
    expect(await t.run((ctx) => ctx.db.query("poolHours").collect())).toHaveLength(SIZE.pools)

    expect(await measure("markets.listMarketSnapshots", (ctx) => readMarketSnapshots(ctx))).toEqual(fullRead)
    expect(await measure("loop.markets", (ctx) => readLoopMarkets(ctx))).toEqual(loopFromSeries)
    const history = await measure("loop.rateHistory (12)", (ctx) => handler(rateHistory)(ctx, { markets: loopKeys }))
    expect(history).toEqual(await t.run(async (ctx) => Promise.all(loopKeys.map((k) => rateHistoryFromAllRows(ctx, k.slug, k.reserveId)))))
    expect((history as { points: unknown[] }[]).map((h) => h.points.length)).toEqual(loopKeys.map(() => 29))
    await measure("deployments.clocks", (ctx) => readClocks(ctx))
    await measure("wallet.positions.borrowPrincipal", (ctx) => handler(borrowPrincipal)({ ...ctx, auth: signedIn }, { wallet: WALLET }))

    if (process.env.MEASURE_OUT) {
      writeFileSync(process.env.MEASURE_OUT, JSON.stringify(answers))
      writeFileSync(`${process.env.MEASURE_OUT}.txt`, Object.entries(reads).map(([k, r]) => `${k}: ${r.docs} docs, ${kb(r.bytes)} ${JSON.stringify(r.tables)}`).join("\n"))
    }
    expect(reads["markets.listMarketSnapshots"]!.tables.series).toBeUndefined()
    expect(reads["markets.listMarketSnapshots"]!.docs).toBeLessThan(2_000)
    expect(reads["loop.markets"]!.docs).toBeLessThan(700)
    expect(reads["loop.rateHistory (12)"]!.docs).toBeLessThan(5_000)
    expect(reads["deployments.clocks"]!.tables.ingestedLogs).toBe(1)
    expect(reads["wallet.positions.borrowPrincipal"]!.docs).toBe(60)
  }, 120_000)

  test("a pool's row follows each series page as a rebuild from its rows would", async () => {
    const t = convexTest(schema, modules)
    const key = `${CHAIN}:0x${"78".padEnd(40, "0")}`
    const hour = Math.floor(NOW / HOUR) * HOUR
    await t.run(async (ctx) => {
      await ctx.db.insert("ingestCheckpoints", { chainId: CHAIN, throughBlock: "1", throughBlockHash: "0x", schemaVersion: 1, lastPageHash: "0x", seriesThroughTime: -1, updatedAt: 0 })
    })
    const record = (bucketStart: number, values: Record<string, string>) => ({ chainId: CHAIN, scopeKind: "pool", scopeKey: key, resolution: "hour", bucketStart, blockNumber: "2", values })
    const page = (after: number | null, next: number, records: unknown[]) => ({ schemaVersion: 1, chainId: CHAIN, after: after === null ? null : { throughTime: after }, next: { throughTime: next }, records, finalizedBlock: "2", pageHash: "0x" })
    const pages = [
      page(null, hour - HOUR, [record(hour - 30 * HOUR, { fees0: "9" }), record(hour - 2 * HOUR, { volume0: "5", fees0: "1", liquidity: "7", swaps: "1" })]),
      page(hour - HOUR, hour, [record(hour - 2 * HOUR, { volume0: "6", fees0: "2", liquidity: "8", swaps: "2" }), record(hour, { sqrtPriceX96: "79228162514264337593543950336", liquidity: "9" })]),
    ]
    const rebuilt = () =>
      t.run(async (ctx) => {
        const rows = combineSources("pool", (await scopePoints(ctx, "pool", key, "hour", hour - 26 * HOUR)) as StoredPoint[])
        return [...rows.entries()].map(([at, v]) => ({ t: at, values: Object.fromEntries(Object.entries(v).filter(([k]) => k !== "swaps")) }))
      })
    for (const p of pages) {
      expect(await t.mutation(internal.ingest.apply.applySeriesPage, { chainId: CHAIN, page: p })).toEqual({ applied: true })
      const row = await t.run((ctx) => ctx.db.query("poolHours").withIndex("by_key", (q) => q.eq("scopeKey", key)).unique())
      expect(row?.from).toBe(hour - 26 * HOUR)
      expect(row?.buckets).toEqual(await rebuilt())
    }
  })
})
