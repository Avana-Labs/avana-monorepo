// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Reads and jobs that must stay inside a transaction's limits as tables grow: the daily log prune catches up, the top
// holders, the risk score and the pool bands read stored totals instead of every row, the rate alerts and Ask AI
// check-ins reach every row, and a slug two chains share never throws.

import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { FIXTURE_LEND, FIXTURE_U, fixtureHubAsset, fixtureMarkets } from "@avana/services-common/fixtures"
import { api, internal } from "../../convex/_generated/api"
import type { Doc } from "../../convex/_generated/dataModel"
import schema from "../../convex/schema"
import { loadDetailWorld } from "../../convex/detailWorld"
import { topHolders } from "../../convex/holders"
import { ammProtocolOf, lendSpokesOf, resolver } from "../../convex/ingest/apply"
import { recordLoopLog, rewindLoopRows } from "../../convex/lib/loopIngest"
import { heldPerMarket, readPoolBands } from "../../convex/lib/poolBands"
import { marketScorer } from "../../convex/lib/riskInputs"
import { atRiskDebtShare } from "../../convex/lib/riskScore"
import { marketRisk, movePositionTotals } from "../../convex/lib/riskTotals"
import { atRisk } from "../../convex/lib/riskViews"
import { DEFAULT_ALERTS } from "../../convex/lib/preferences"
import { loadWorld } from "../../convex/model"

const modules = import.meta.glob("../../convex/**/*.*s")
const newT = () => convexTest(schema, modules)
const DAY = 86_400_000
const addr = (n: number, prefix = "a") => `0x${prefix}${n.toString(16).padStart(39, "0")}`

// Scheduled functions run only when a test lets them (`settle`), never between two of its steps.
beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const settle = (t: ReturnType<typeof newT>) => t.finishAllScheduledFunctions(vi.runAllTimers)

/** A ctx whose `db.query` counts the documents each read returns. */
function counting<C extends { db: object }>(ctx: C): { ctx: C; reads: { docs: number } } {
  const reads = { docs: 0 }
  const wrap = (q: object): object =>
    new Proxy(q, {
      get(target, prop) {
        const value = (target as Record<string | symbol, unknown>)[prop]
        if (typeof value !== "function") return value
        return (...args: unknown[]) => {
          const out = (value as (...a: unknown[]) => unknown).apply(target, args)
          if (prop === "collect" || prop === "take") return (out as Promise<unknown[]>).then((rows) => ((reads.docs += rows.length), rows))
          if (prop === "first" || prop === "unique") return (out as Promise<unknown>).then((row) => ((reads.docs += row ? 1 : 0), row))
          if (prop === "paginate") return (out as Promise<{ page: unknown[] }>).then((p) => ((reads.docs += p.page.length), p))
          return out && typeof out === "object" && !("then" in out) ? wrap(out) : out
        }
      },
    })
  const db = new Proxy(ctx.db, {
    get(target, prop) {
      const value = (target as Record<string | symbol, unknown>)[prop]
      if (prop === "query") return (table: string) => wrap((value as (t: string) => object).call(target, table))
      return typeof value === "function" ? value.bind(target) : value
    },
  })
  return { ctx: { ...ctx, db } as C, reads }
}

const marketRow = (m: (typeof fixtureMarkets)[number], slug: string, extra: Record<string, unknown> = {}) => {
  const { tokenPricesUsd8: _prices, ...rest } = m
  return { ...rest, tokens: [...m.tokens], tokenDecimals: [...m.tokenDecimals], borrow: [...m.borrow], tickLower: m.bandLower, tickUpper: m.bandUpper, ammProtocol: ammProtocolOf("uniswap-v3"), slug, updatedAt: 0, ...extra } as never
}

describe("P1: the daily log prune", () => {
  test("deletes every log and activity row past 30 days, a batch at a time, and keeps the rest", async () => {
    const t = newT()
    const old = Date.now() - 31 * DAY
    await t.run(async (ctx) => {
      for (let i = 0; i < 1_100; i++) {
        const key = `old-${i}`
        await ctx.db.insert("ingestedLogs", { key, chainId: 1, kind: "AaveSpoke.Supply", blockNumber: "1", blockHash: "0x", txHash: "0x", logIndex: i, address: FIXTURE_LEND, at: old, args: {} })
        await ctx.db.insert("walletActivity", { wallet: addr(1), chainId: 1, key, txHash: "0x", at: old, kind: "supply", amountLabel: "1", walletLabel: "w", txHashShort: "0x" })
      }
      await ctx.db.insert("ingestedLogs", { key: "new", chainId: 1, kind: "AaveSpoke.Supply", blockNumber: "2", blockHash: "0x", txHash: "0x", logIndex: 0, address: FIXTURE_LEND, at: Date.now(), args: {} })
    })
    await t.mutation(internal.ingest.apply.prune, {})
    await settle(t)
    const left = await t.run(async (ctx) => ({ logs: await ctx.db.query("ingestedLogs").collect(), activity: await ctx.db.query("walletActivity").collect() }))
    expect(left.logs.map((l) => l.key)).toEqual(["new"])
    expect(left.activity).toHaveLength(0)
  })
})

// Each test writes 2,200-2,500 rows one by one, which takes about 20 s here and over 30 s on CI's runners. The read
// count below is the speed check; the longer limit only covers the setup.
describe("P2: top holders", { timeout: 90_000 }, () => {
  const asset = { ...fixtureHubAsset, lendReserves: [...fixtureHubAsset.lendReserves], slug: "lend-usdc", updatedAt: 0 }

  test("one reserve: the largest holders and the stored totals, without reading every holder", async () => {
    const t = newT()
    const n = 2_500
    await t.run(async (ctx) => {
      await ctx.db.insert("hubAssets", asset as never)
      for (let i = 0; i < n; i++) {
        const user = addr(i)
        await ctx.db.insert("shareBalances", { chainId: 1, spoke: FIXTURE_LEND, reserveId: "0", side: "supply", user, holder: user, shares: String(1_000_000 * (i + 1)), lastActivityAt: i, blockNumber: "1" })
      }
    })
    // Rows written before the totals were kept: the backfill sums them.
    await t.mutation(internal.migrations.scaleTotals.reserveHolders, { chain: true, numItems: 500 })
    await settle(t)
    const result = await t.run(async (raw) => {
      const { ctx, reads } = counting(raw)
      const top = await topHolders(ctx as never, { chainId: 1, scope: "lend", slug: "lend-usdc", limit: 3 })
      return { top, reads: reads.docs }
    })
    expect(result.top!.total).toBe(n)
    expect(result.top!.rows.map((r) => [r.address, r.amount])).toEqual([
      [addr(n - 1), String(n)],
      [addr(n - 2), String(n - 1)],
      [addr(n - 3), String(n - 2)],
    ])
    expect(result.top!.totalAmount).toBe(String((n * (n + 1)) / 2))
    expect(result.reads).toBeLessThan(20)
  })

  test("several reserves past the full read: a wallet split across them ranks by its sum", async () => {
    const t = newT()
    const SECOND = `0x${"3".repeat(40)}`
    const split = addr(9, "f")
    await t.run(async (ctx) => {
      await ctx.db.insert("hubAssets", { ...asset, lendReserves: [...asset.lendReserves, { spoke: SECOND, reserveId: "0", paused: false, frozen: false }] } as never)
      for (const [s, spoke] of [FIXTURE_LEND, SECOND].entries()) {
        for (let i = 0; i < 1_100; i++) {
          const user = addr(i, String(s + 1))
          await ctx.db.insert("shareBalances", { chainId: 1, spoke, reserveId: "0", side: "supply", user, holder: user, shares: String(10_000 + i), lastActivityAt: 1, blockNumber: "1" })
        }
        await ctx.db.insert("shareBalances", { chainId: 1, spoke, reserveId: "0", side: "supply", user: split, holder: split, shares: s === 0 ? "10900" : "5000", lastActivityAt: 2, blockNumber: "1" })
      }
    })
    await t.mutation(internal.migrations.scaleTotals.reserveHolders, { chain: true, numItems: 500 })
    await settle(t)
    const top = await t.run((ctx) => topHolders(ctx, { chainId: 1, scope: "lend", slug: "lend-usdc", limit: 2 }))
    expect(top!.rows.map((r) => [r.address, r.amount])).toEqual([
      [split, "0.0159"],
      [addr(1_099, "1"), "0.011099"],
    ])
    // Past `COUNT_SCAN` holders the scope counts each reserve's holders: the split wallet twice.
    expect(top!.total).toBe(2 * 1_101)
  })
})

describe("P3: the market risk sums", () => {
  const m = fixtureMarkets[0]!
  const key = { chainId: 1, integrationId: m.integrationId, marketId: m.marketId }
  const position = (i: number, collateralUsd8: bigint, debtUsd8: bigint) => ({
    chainId: 1, spoke: FIXTURE_U, proxy: addr(i), integrationId: m.integrationId, marketId: m.marketId, collateralUnits: "1", collateralUsd8: collateralUsd8.toString(), debtUsd8: debtUsd8.toString(), blockNumber: "1", updatedAt: 0,
  })
  // HF = collateral × 0.9 / debt: every third account is at 1.0, below 1.10; the rest at 1.8.
  const values = (i: number): [bigint, bigint] => (i % 3 === 0 ? [1_000n * 10n ** 8n, 900n * 10n ** 8n] : [2_000n * 10n ** 8n, 1_000n * 10n ** 8n])

  async function seeded(n: number) {
    const t = newT()
    await t.run(async (ctx) => {
      await ctx.db.insert("markets", marketRow(m, "pool-full"))
      for (let i = 0; i < n; i++) await ctx.db.insert("positions", position(i, ...values(i)))
    })
    await t.mutation(internal.migrations.scaleTotals.riskTotals, {})
    await settle(t)
    return t
  }

  const expected = (rows: { collateralUsd8: string; debtUsd8: string }[], cf: number) => ({ ...atRisk(rows, cf), atRiskDebtShare: atRiskDebtShare(rows, cf) })

  test("the score reads the market's sums, which match every position", async () => {
    const t = await seeded(2_500)
    const result = await t.run(async (raw) => {
      const all = await raw.db.query("positions").collect()
      const w = await loadWorld(raw)
      const { ctx, reads } = counting(raw)
      const score = await marketScorer(ctx as never, w, Date.now())(w.markets[0]!)
      const risk = await marketRisk(raw, { ...key, collateralFactorBps: m.collateralFactorBps })
      return { score, risk, all, reads: reads.docs }
    })
    const { stale, ...risk } = result.risk
    expect(stale).toBe(false)
    expect(risk).toEqual(expected(result.all, m.collateralFactorBps))
    expect(result.score.factors.find((f) => f.id === "atRiskDebt")!.value).toBe(`${Math.round(risk.atRiskDebtShare * 1000) / 10}%`)
    expect(result.reads).toBeLessThan(100)
  })

  test("the sums follow each position the import writes, and a new collateral factor rebuilds them while writes go on", async () => {
    const t = await seeded(1_200)
    const write = (i: number, c: bigint, d: bigint) =>
      t.run(async (ctx) => {
        const before = await ctx.db.query("positions").withIndex("by_key", (q) => q.eq("chainId", 1).eq("spoke", FIXTURE_U).eq("proxy", addr(i))).unique()
        const row = position(i, c, d)
        if (before) {
          await ctx.db.replace(before._id, row)
          await movePositionTotals(ctx, before, row, before._creationTime)
        } else {
          const id = await ctx.db.insert("positions", row)
          await movePositionTotals(ctx, null, row, (await ctx.db.get(id))!._creationTime)
        }
      })
    const check = (cf: number) =>
      t.run(async (ctx) => {
        const all = await ctx.db.query("positions").collect()
        const { stale, ...risk } = await marketRisk(ctx, { ...key, collateralFactorBps: cf })
        return { stale, risk, want: expected(all, cf) }
      })
    await write(1, 1_000n * 10n ** 8n, 950n * 10n ** 8n)
    await write(5_000, 100n * 10n ** 8n, 100n * 10n ** 8n)
    let c = await check(m.collateralFactorBps)
    expect(c.stale).toBe(false)
    expect(c.risk).toEqual(c.want)

    // A governance change of the factor: the sums are out of date until the rebuild ends.
    await t.run(async (ctx) => {
      const row = await ctx.db.query("markets").first()
      await ctx.db.patch(row!._id, { collateralFactorBps: 8_000 })
    })
    await t.mutation(internal.migrations.scaleTotals.riskTotals, {})
    await t.mutation(internal.riskScores.rebuildTotals, key)
    // One position the first step read, one it has not, and a new one, written mid-rebuild.
    await write(2, 1_000n * 10n ** 8n, 10n * 10n ** 8n)
    await write(1_100, 1_000n * 10n ** 8n, 800n * 10n ** 8n)
    await write(6_000, 1_000n * 10n ** 8n, 750n * 10n ** 8n)
    expect((await check(8_000)).stale).toBe(true)
    await settle(t)
    c = await check(8_000)
    expect(c.stale).toBe(false)
    expect(c.risk).toEqual(c.want)
  })
})

describe("P4: pledged NFTs per band", () => {
  const LP_VAULT = `0x${"e".repeat(40)}`
  const dep = { chainId: 1, integrations: [{ integrationId: 1, kind: "uniswap-v3", lpVault: LP_VAULT }] } as unknown as Doc<"deployments">
  let logIndex = 0
  const log = (kind: string, positionKey: string, block: number, marketId?: string) => ({
    kind, address: LP_VAULT, args: { positionKey, ...(marketId ? { marketId, account: addr(1, "b") } : {}) }, blockNumber: String(block), logIndex: logIndex++, txHash: `0x${String(block).padStart(64, "0")}`,
  })

  test("the bands read one count per market, kept through pledges, releases, re-pledges and a rewind", async () => {
    const t = newT()
    await t.run(async (ctx) => {
      await ctx.db.insert("markets", marketRow(fixtureMarkets[0]!, "pool-full"))
      await ctx.db.insert("markets", marketRow(fixtureMarkets[1]!, "pool-custom"))
      for (let i = 0; i < 300; i++) await recordLoopLog(ctx, dep, log("LPVault.PositionPledged", addr(i, "c"), 10, "1") as never, 1)
      // 50 released, 30 of them pledged again in the Custom range, 20 moved there without a release.
      for (let i = 0; i < 50; i++) await recordLoopLog(ctx, dep, log("LPVault.PositionReleased", addr(i, "c"), 20) as never, 2)
      for (let i = 0; i < 30; i++) await recordLoopLog(ctx, dep, log("LPVault.PositionPledged", addr(i, "c"), 30, "2") as never, 3)
      for (let i = 100; i < 120; i++) await recordLoopLog(ctx, dep, log("LPVault.PositionPledged", addr(i, "c"), 30, "2") as never, 3)
    })
    const bands = (rewound = false) =>
      t.run(async (raw) => {
        if (rewound) await rewindLoopRows(raw, 1, "20")
        const { ctx, reads } = counting(raw)
        const read = await readPoolBands(ctx as never, { chainId: 1, pool: fixtureMarkets[0]!.pool })
        const held = heldPerMarket(await raw.db.query("positionEvents").collect())
        return { counts: Object.fromEntries(read.bands.map((b) => [b.marketId, b.positions])), want: { "1": held.get("1:1") ?? 0, "2": held.get("1:2") ?? 0 }, reads: reads.docs }
      })
    let b = await bands()
    expect(b.counts).toEqual({ "1": 230, "2": 50 })
    expect(b.counts).toEqual(b.want)
    expect(b.reads).toBeLessThan(10)
    // A reorg back to block 20: the re-pledges go, the releases stay.
    b = await bands(true)
    expect(b.counts).toEqual({ "1": 250, "2": 0 })
    expect(b.counts).toEqual(b.want)
  })

  test("the backfill counts NFTs pledged before the counts were kept, once", async () => {
    const t = newT()
    await t.run(async (ctx) => {
      await ctx.db.insert("markets", marketRow(fixtureMarkets[0]!, "pool-full"))
      for (let i = 0; i < 40; i++) {
        await ctx.db.insert("positionEvents", { chainId: 1, lpVault: LP_VAULT, positionKey: addr(i, "d"), kind: "pledged", integrationId: 1, marketId: "1", blockNumber: "1", logIndex: i, txHash: "0x", at: 1 })
        if (i < 10) await ctx.db.insert("positionEvents", { chainId: 1, lpVault: LP_VAULT, positionKey: addr(i, "d"), kind: "released", blockNumber: "2", logIndex: i, txHash: "0x", at: 2 })
      }
    })
    for (let run = 0; run < 2; run++) {
      await t.mutation(internal.migrations.scaleTotals.nftPledges, { chain: true, numItems: 7 })
      await settle(t)
    }
    const bands = await t.run((ctx) => readPoolBands(ctx, { chainId: 1, pool: fixtureMarkets[0]!.pool }))
    expect(bands.bands.find((x) => x.marketId === "1")!.positions).toBe(30)
  })
})

describe("P5: jobs reach every row", () => {
  test("a rate change notifies holders past the first 2,000 balances", async () => {
    const t = newT()
    const lend = fixtureHubAsset.lendReserves[0]!
    const last = addr(1, "e")
    const assetId = await t.run(async (ctx) => {
      for (let i = 0; i < 2_050; i++) {
        await ctx.db.insert("shareBalances", { chainId: 1, spoke: lend.spoke, reserveId: lend.reserveId, side: "supply", user: addr(i), holder: addr(i), shares: "100", lastActivityAt: 1, blockNumber: "1" })
      }
      await ctx.db.insert("shareBalances", { chainId: 1, spoke: lend.spoke, reserveId: lend.reserveId, side: "supply", user: last, holder: last, shares: "100", lastActivityAt: 1, blockNumber: "1" })
      await ctx.db.insert("walletProfiles", { wallet: last, preferences: { alerts: { ...DEFAULT_ALERTS, rateChanges: true } }, createdAt: 1, updatedAt: 1 })
      return ctx.db.insert("hubAssets", { ...fixtureHubAsset, slug: "ethereum-usdc", updatedAt: 0, lendReserves: [...fixtureHubAsset.lendReserves] } as never)
    })
    await t.mutation(internal.alerts.scanRates, {})
    await t.run((ctx) => ctx.db.patch(assetId, { supplyRateRay: (30n * 10n ** 24n).toString() }))
    expect(await t.mutation(internal.alerts.scanRates, {})).toMatchObject({ moved: 1 })
    await settle(t)
    const notes = await t.run((ctx) => ctx.db.query("notifications").withIndex("by_wallet_created", (q) => q.eq("wallet", last)).collect())
    expect(notes.map((n) => n.kind)).toEqual(["rate-change"])
  })

  test("the check-in run checks every active check-in, a page at a time", async () => {
    const t = newT()
    const wallet = addr(2, "e")
    await t.run(async (ctx) => {
      await ctx.db.insert("tokenPrices", { symbol: "eth", llamaId: "coingecko:ethereum", priceUsd: 2_000, source: "defillama", status: "fresh", updatedAt: Date.now() })
      for (let i = 0; i < 520; i++) await ctx.db.insert("askAICheckins", { wallet, kind: "price", symbol: "eth", direction: "above", threshold: 1_000 + i, paused: false, createdAt: i })
    })
    await t.mutation(internal.askAICheckins.run, {})
    await settle(t)
    const fired = await t.run(async (ctx) => (await ctx.db.query("askAICheckins").collect()).filter((c) => c.lastFiredAt !== undefined).length)
    expect(fired).toBe(520)
  })
})

describe("P5: the import's Hub reads", () => {
  test("read the page's chain only, and its Hub assets once for every record", async () => {
    const t = newT()
    await t.run(async (ctx) => {
      for (const chainId of [1, 2, 3]) {
        for (let h = 0; h < 30; h++) {
          const hub = addr(h, String(chainId))
          await ctx.db.insert("hubs", { chainId, hub, slug: `hub-${chainId}-${h}`, label: null, tier: 0, assetCount: 1, lendAssetIds: [], lendSpokes: [addr(h, "9")], cdpSpokes: [], blockNumber: "1", updatedAt: 0 })
          await ctx.db.insert("hubAssets", { ...fixtureHubAsset, chainId, hub, assetId: "1", lendReserves: [{ spoke: FIXTURE_LEND, reserveId: String(h), paused: false, frozen: false }], slug: `a-${chainId}-${h}`, updatedAt: 0 } as never)
        }
      }
    })
    const out = await t.run(async (raw) => {
      const dep = { chainId: 1, lendSpokes: [] } as unknown as Doc<"deployments">
      const { ctx, reads } = counting(raw)
      const spokes = await lendSpokesOf(ctx as never, dep)
      const res = resolver(ctx as never, dep, new Set([...spokes, FIXTURE_LEND]))
      const keys = []
      for (let r = 0; r < 20; r++) keys.push(await res.hubAssetOfReserve(FIXTURE_LEND, String(r)))
      return { spokes: spokes.size, keys, reads: reads.docs }
    })
    expect(out.spokes).toBe(30)
    expect(out.keys[3]).toBe(`1:${addr(3, "1")}:1`)
    // 30 Hubs and 30 Hub assets of chain 1, each read once.
    expect(out.reads).toBe(60)
  })
})

describe("C6: a slug two chains share", () => {
  test("the detail world and the page content open one row instead of throwing", async () => {
    const t = newT()
    await t.run(async (ctx) => {
      await ctx.db.insert("markets", marketRow(fixtureMarkets[0]!, "shared"))
      await ctx.db.insert("markets", marketRow(fixtureMarkets[0]!, "shared", { chainId: 2 }))
      for (const chainId of [1, 2]) await ctx.db.insert("marketContent", { scope: "pool", chainId, key: "1:1", slug: "shared", name: "Shared", description: "", contentHash: "0x", operationId: "0x", loadedAt: 0 })
    })
    expect(await t.run(async (ctx) => (await loadDetailWorld(ctx, "pool", "shared")).markets.map((m) => m.chainId))).toEqual([1])
    expect(await t.query(api.marketContent.get, { scope: "pool", slug: "shared" })).toMatchObject({ chainId: 1 })
  })
})
