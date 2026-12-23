// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Made-up history on Ethereum Sepolia (convex/seed/sepoliaHistory.ts): refused on any other chain and on a deployments
// row that is not Sepolia's; written only before each scope's first real sample, never over a stored row; marked so a
// second run changes nothing and a stopped run resumes; read by the charts like any history; replaced by a real import
// of the same bucket; and removable.

import { convexTest } from "convex-test"
import { describe, expect, test, vi } from "vitest"
import { fixtureHubAsset, fixtureMarkets, fixtureSlices, fixtureSpokeReserves } from "@avana/services-common/fixtures"
import schema from "../../convex/schema"
import { api, internal } from "../../convex/_generated/api"
import { ammProtocolOf } from "../../convex/ingest/apply"
import { SEED_DAYS } from "../../convex/lib/seedHistory"

const modules = import.meta.glob("../../convex/**/*.*s")

const CHAIN = 11_155_111
const H = 3_600
const D = 86_400
const hourOf = (t: number) => Math.floor(t / H) * H
const dayOf = (t: number) => Math.floor(t / D) * D
// The run's clock: a live chain's charts read the wall clock. Pinned to midday UTC so samples placed hours back never
// cross midnight into yesterday's day bucket (the S7-100 case failed in the first hours after 00:00 UTC).
vi.useFakeTimers({ toFake: ["Date"], now: Math.floor(Date.now() / 86_400_000) * 86_400_000 + 12 * 3_600_000 })
const NOW = Math.floor(Date.now() / 1000)
/** The Hub asset's first real sample, three hours ago. */
const HOUR0 = hourOf(NOW) - 3 * H
const HUB_KEY = `${CHAIN}:${fixtureHubAsset.hub}:${fixtureHubAsset.assetId}`
const SLICE = fixtureSlices[2]!
const SLICE_KEY = `${HUB_KEY}:${SLICE.spoke}`
const MARKET = fixtureMarkets[0]!
const MARKET_KEY = `${CHAIN}:${MARKET.integrationId}:${MARKET.marketId}`
const ADDR = "0x0000000000000000000000000000000000000001"

/** The Hub asset's first real sample: less supplied than its current row, at the same utilization. */
const a = fixtureHubAsset
const REAL = {
  priceUsd8: a.priceUsd8,
  added: "9500000000000",
  addedShares: "9500000000000",
  drawn: "2840000000000",
  premium: a.premium,
  owed: "2850000000000",
  liquidity: "6660000000000",
  deficit: a.deficit,
  accruedFees: a.accruedFees,
  drawnIndexRay: a.drawnIndexRay,
  drawnRateRay: a.drawnRateRay,
  supplyRateRay: a.supplyRateRay,
  utilizationBps: String(a.utilizationBps),
}

/** |value − join| / join. */
const rel = (value: string | undefined, join: string) => Math.abs(Number(BigInt(value ?? "0") - BigInt(join))) / Number(BigInt(join))

async function setup(deployment: { chainSlug?: string; explorerUrl?: string } = {}) {
  const t = convexTest(schema, modules)
  await t.run(async (ctx) => {
    await ctx.db.insert("deployments", {
      chainId: CHAIN,
      chainSlug: deployment.chainSlug ?? "sepolia",
      hubs: [],
      lendSpokes: [],
      cdpSpokes: [],
      explorerUrl: deployment.explorerUrl ?? "https://sepolia.etherscan.io",
      nativeUsdFeed: ADDR,
      release: "r",
    })
    await ctx.db.insert("hubAssets", { ...a, chainId: CHAIN, slug: "sepolia-ethereum-usdc", updatedAt: 0, lendReserves: [...a.lendReserves] })
    await ctx.db.insert("hubAssetSpokes", { ...SLICE, chainId: CHAIN, updatedAt: 0 })
    await ctx.db.insert("spokeReserves", { ...fixtureSpokeReserves[0]!, chainId: CHAIN, slug: "sepolia-u-usdc", updatedAt: 0 })
    await ctx.db.insert("markets", {
      ...MARKET,
      chainId: CHAIN,
      tickLower: MARKET.bandLower,
      tickUpper: MARKET.bandUpper,
      ammProtocol: ammProtocolOf("uniswap-v3"),
      slug: "sepolia-market-1-1",
      updatedAt: 0,
    } as never)
    // The Hub asset's real samples: its first hourly bucket and that day's bucket, of the same block.
    for (const [resolution, bucketStart] of [["hour", HOUR0], ["day", dayOf(HOUR0)]] as const) {
      await ctx.db.insert("series", { chainId: CHAIN, scopeKind: "hubAsset", scopeKey: HUB_KEY, resolution, bucketStart, source: "live", blockNumber: "100", values: REAL })
    }
  })
  return t
}

type T = Awaited<ReturnType<typeof setup>>

async function seedAll(t: T) {
  for (let i = 0; i < 10; i++) {
    const r = await t.mutation(internal.seed.sepoliaHistory.seedBatch, { chainId: CHAIN, nowSeconds: NOW })
    if (r.done || r.seeded + r.skipped === 0) return r
  }
  throw new Error("the seed did not finish")
}

const allRows = (t: T) => t.run((ctx) => ctx.db.query("series").collect())
const seededOf = async (t: T, scopeKey: string) => (await allRows(t)).filter((r) => r.scopeKey === scopeKey && r.seeded === true)
const marks = (t: T) => t.run((ctx) => ctx.db.query("seededHistory").collect())
const counts = async (t: T) => ({ series: (await allRows(t)).length, marks: (await marks(t)).length })

/** Buckets each scope gets: hourly from 10 days back to the cutoff, daily from 90 days back to the cutoff's day. */
const HOURS = (HOUR0 - hourOf(NOW - 10 * D)) / H
const DAYS = (dayOf(HOUR0) - dayOf(NOW - SEED_DAYS * D)) / D

describe("chain guard", () => {
  test("refuses every chain but Ethereum Sepolia, mainnets by name, and writes nothing", async () => {
    const t = await setup()
    const before = await counts(t)
    for (const chainId of [1, 8453, 42161, 10, 137]) {
      await expect(t.mutation(internal.seed.sepoliaHistory.seedBatch, { chainId })).rejects.toThrow(/mainnet/)
    }
    await expect(t.mutation(internal.seed.sepoliaHistory.seedBatch, { chainId: 84532 })).rejects.toThrow(/not Ethereum Sepolia/)
    await expect(t.mutation(internal.seed.sepoliaHistory.seedBatch, { chainId: 31337 })).rejects.toThrow(/not Ethereum Sepolia/)
    await expect(t.action(internal.seed.sepoliaHistory.run, { chainId: 1 })).rejects.toThrow(/mainnet/)
    await expect(t.mutation(internal.seed.sepoliaHistory.removeBatch, { chainId: 1 })).rejects.toThrow(/only 11155111/)
    expect(await counts(t)).toEqual(before)
  })

  test("refuses Sepolia when its deployments row is not Sepolia's", async () => {
    const other = await setup({ chainSlug: "ethereum" })
    await expect(other.mutation(internal.seed.sepoliaHistory.seedBatch, { chainId: CHAIN, nowSeconds: NOW })).rejects.toThrow(/not "sepolia"/)
    const explorer = await setup({ explorerUrl: "https://etherscan.io" })
    await expect(explorer.mutation(internal.seed.sepoliaHistory.seedBatch, { chainId: CHAIN, nowSeconds: NOW })).rejects.toThrow(/not a Sepolia explorer/)
    expect(await counts(explorer)).toEqual({ series: 2, marks: 0 })
  })
})

describe("seeding", () => {
  test("writes only before each scope's first real sample, leaves stored rows as they were, and joins them", async () => {
    const t = await setup()
    const real = await allRows(t)
    const r = await seedAll(t)
    expect(r).toMatchObject({ done: true, alreadyDone: false, pending: 0 })
    // The stored real rows are untouched.
    const after = await allRows(t)
    for (const row of real) expect(after.find((x) => x._id === row._id)).toEqual(row)

    // The Hub asset walks back from its first real sample (not from its current row).
    const hub = await seededOf(t, HUB_KEY)
    const hubHours = hub.filter((x) => x.resolution === "hour")
    const hubDays = hub.filter((x) => x.resolution === "day")
    expect(hubHours).toHaveLength(HOURS)
    expect(hubDays).toHaveLength(DAYS)
    for (const x of hubHours) expect(x.bucketStart).toBeLessThan(HOUR0)
    for (const x of hubDays) expect(x.bucketStart).toBeLessThan(dayOf(HOUR0))
    for (const x of hub) expect(x).toMatchObject({ chainId: CHAIN, scopeKind: "hubAsset", source: "live", blockNumber: "0", seeded: true })
    const join = hubHours.find((x) => x.bucketStart === HOUR0 - H)!
    expect(rel(join.values.added, REAL.added)).toBeLessThan(1e-4)
    expect(rel(join.values.owed, REAL.owed)).toBeLessThan(1e-4)
    for (const x of hub) expect(BigInt(x.values.owed!)).toBeLessThanOrEqual(BigInt(x.values.added!))

    // The slice and the market have no real sample yet: they join their current rows where the chain's samples start.
    const slice = await seededOf(t, SLICE_KEY)
    expect(slice.filter((x) => x.resolution === "hour")).toHaveLength(HOURS)
    expect(slice.filter((x) => x.resolution === "day")).toHaveLength(DAYS)
    expect(rel(slice.find((x) => x.resolution === "hour" && x.bucketStart === HOUR0 - H)!.values.owed, SLICE.owed)).toBeLessThan(1e-4)
    const market = await seededOf(t, MARKET_KEY)
    expect(market.filter((x) => x.resolution === "hour")).toHaveLength(HOURS)
    const marketJoin = market.find((x) => x.resolution === "hour" && x.bucketStart === HOUR0 - H)!
    expect(rel(marketJoin.values.suppliedUsd8, MARKET.suppliedUsd8)).toBeLessThan(1e-4)
    // No debt is stored for the market: its debt stays 0.
    for (const x of market) expect(x.values.debtUsd8).toBe("0")
    for (const x of [...slice, ...market]) expect(x.bucketStart).toBeLessThan(HOUR0)

    // The pool has no real swaps: nothing is written for it, and it is marked skipped.
    expect(after.filter((x) => x.scopeKind === "pool")).toEqual([])
    const byKey = new Map((await marks(t)).map((m) => [m.key, m]))
    expect(byKey.get("chain")).toMatchObject({ status: "done", now: NOW, cutoff: HOUR0, rows: hub.length + slice.length + market.length })
    expect(byKey.get(`hubAsset:${HUB_KEY}`)).toMatchObject({ status: "seeded", rows: hub.length })
    expect(byKey.get(`hubAssetSpoke:${SLICE_KEY}`)).toMatchObject({ status: "seeded", rows: slice.length })
    expect(byKey.get(`market:${MARKET_KEY}`)).toMatchObject({ status: "seeded", rows: market.length })
    expect([...byKey.values()].filter((m) => m.key.startsWith("pool:")).map((m) => m.status)).toEqual(["skipped"])
  })

  test("a second run changes nothing", async () => {
    const t = await setup()
    await seedAll(t)
    const before = await allRows(t)
    expect(await t.mutation(internal.seed.sepoliaHistory.seedBatch, { chainId: CHAIN, nowSeconds: NOW + 7 * D })).toEqual({
      done: true,
      alreadyDone: true,
      seeded: 0,
      skipped: 0,
      rows: 0,
      pending: 0,
    })
    expect(await t.action(internal.seed.sepoliaHistory.run, { chainId: CHAIN })).toMatchObject({ done: true, batches: 1, rows: 0 })
    expect(await allRows(t)).toEqual(before)
  })

  test("a stopped run resumes with its first clock, and the chain is done only once every scope is", async () => {
    const t = await setup()
    const first = await t.mutation(internal.seed.sepoliaHistory.seedBatch, { chainId: CHAIN, nowSeconds: NOW, kinds: ["hubAsset"] })
    expect(first).toMatchObject({ done: false, seeded: 1, skipped: 0, pending: 3 })
    expect((await marks(t)).find((m) => m.key === "chain")).toMatchObject({ status: "running", now: NOW })
    const hub = await seededOf(t, HUB_KEY)
    // Again: the Hub asset is marked, so nothing more is written.
    expect(await t.mutation(internal.seed.sepoliaHistory.seedBatch, { chainId: CHAIN, nowSeconds: NOW, kinds: ["hubAsset"] })).toMatchObject({ done: false, seeded: 0, rows: 0, pending: 3 })
    // Resumed two days later: the remaining scopes keep the first call's clock.
    const rest = await t.action(internal.seed.sepoliaHistory.run, { chainId: CHAIN, nowSeconds: NOW + 2 * D })
    expect(rest).toMatchObject({ done: true, seeded: 2, skipped: 1, pending: 0 })
    expect(await seededOf(t, HUB_KEY)).toEqual(hub)
    const market = (await seededOf(t, MARKET_KEY)).filter((x) => x.resolution === "hour")
    expect(Math.min(...market.map((x) => x.bucketStart))).toBe(hourOf(NOW - 10 * D))
    expect((await marks(t)).find((m) => m.key === "chain")).toMatchObject({ status: "done", now: NOW })
  })
})

describe("readers", () => {
  test("the detail charts read the seeded buckets like any history", async () => {
    const t = await setup()
    await seedAll(t)
    const lend = await t.query(api.markets.getLendHeroSeries, { slug: "sepolia-ethereum-usdc", metric: "supply", range: "ALL" })
    expect(lend!.points.length).toBeGreaterThanOrEqual(SEED_DAYS - 1)
    expect(lend!.intradayPoints!.length).toBeGreaterThanOrEqual(20)
    const lendSb = await t.query(api.markets.getLendSupplyBorrow, { slug: "sepolia-ethereum-usdc" })
    expect(lendSb!.borrowed.points.length).toBeGreaterThanOrEqual(SEED_DAYS - 1)
    expect(lendSb!.utilization.points.length).toBeGreaterThanOrEqual(SEED_DAYS - 1)
    const asset = await t.query(api.markets.getSupplyBorrow, { slug: "sepolia-u-usdc" })
    expect(asset!.borrowed.points.length).toBeGreaterThanOrEqual(SEED_DAYS - 1)
    const pool = await t.query(api.markets.getPoolHeroSeries, { slug: "sepolia-market-1-1", metric: "tvl", range: "3M" })
    expect(pool!.points.length).toBeGreaterThanOrEqual(80)
  })

  test("a real bucket imported later replaces the seeded one", async () => {
    const t = await setup()
    await seedAll(t)
    await t.run(async (ctx) => {
      await ctx.db.insert("ingestCheckpoints", { chainId: CHAIN, throughBlock: "0", throughBlockHash: "0x", schemaVersion: 1, lastPageHash: "0x", seriesThroughTime: -1, updatedAt: 0 })
    })
    const at = HOUR0 - 5 * H
    const record = { chainId: CHAIN, scopeKind: "hubAsset", scopeKey: HUB_KEY, resolution: "hour", bucketStart: at, blockNumber: "90", values: REAL }
    const res = await t.mutation(internal.ingest.apply.applySeriesPage, {
      chainId: CHAIN,
      page: { schemaVersion: 1, chainId: CHAIN, after: null, next: { throughTime: at + H }, records: [record], finalizedBlock: "90", pageHash: "0x" },
    })
    expect(res).toEqual({ applied: true })
    const rows = (await allRows(t)).filter((x) => x.scopeKey === HUB_KEY && x.resolution === "hour" && x.bucketStart === at)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ blockNumber: "90", values: REAL })
    expect(rows[0]!.seeded).toBeUndefined()
  })
})

describe("a market nobody used at first (S7-100)", () => {
  /** Real samples of the market: empty for its first four hours, today's figures since the last hour. */
  async function withEmptyStart() {
    const t = await setup()
    const at = (bucketStart: number, resolution: "hour" | "day", full: boolean) => ({
      chainId: CHAIN,
      scopeKind: "market",
      scopeKey: MARKET_KEY,
      resolution,
      bucketStart,
      source: "live" as const,
      blockNumber: "100",
      values: { suppliedUnits: full ? MARKET.suppliedUnits : "0", acceptedPrice: MARKET.acceptedPrice, suppliedUsd8: full ? MARKET.suppliedUsd8 : "0", debtUsd8: "0", borrowers: "0" },
    })
    const now = hourOf(NOW)
    await t.run(async (ctx) => {
      for (let h = 5; h >= 2; h--) await ctx.db.insert("series", at(now - h * H, "hour", false))
      await ctx.db.insert("series", at(now - H, "hour", true))
      await ctx.db.insert("series", at(dayOf(NOW) - D, "day", false))
    })
    return { t, joined: now - H }
  }

  test("leads up to today's figure instead of 90 flat days, and removal puts the real samples back", async () => {
    const { t, joined } = await withEmptyStart()
    const real = await allRows(t)
    await seedAll(t)
    const rows = (await allRows(t)).filter((r) => r.scopeKey === MARKET_KEY)
    const before = rows.filter((r) => r.resolution === "hour" && r.bucketStart < joined)
    expect(before.length).toBeGreaterThan(200)
    for (const r of [...before, ...rows.filter((x) => x.resolution === "day")]) {
      expect(r.seeded).toBe(true)
      expect(rel(r.values.suppliedUsd8, MARKET.suppliedUsd8)).toBeLessThanOrEqual(0.2001)
    }
    expect(new Set(before.map((r) => r.bucketStart)).size).toBe(before.length)
    expect(before.filter((r) => r.real).every((r) => r.real!.values.suppliedUsd8 === "0")).toBe(true)
    expect(rows.find((r) => r.resolution === "hour" && r.bucketStart === joined)!.seeded).toBeUndefined()
    await t.action(internal.seed.sepoliaHistory.remove, { chainId: CHAIN })
    expect(await allRows(t)).toEqual(real)
  })

  // Fable, 22 Dec: the day the seeded days join the real ones keeps that day's first sample, from before the market was
  // used, so every chart fell to about $0 for that one day. The day reads its first hour, seeded like the days before.
  test("the day it joins the real samples runs on from the seeded days, never near zero", async () => {
    const { t } = await withEmptyStart()
    const today = dayOf(NOW)
    await t.run(async (ctx) => {
      await ctx.db.insert("series", {
        chainId: CHAIN,
        scopeKind: "market",
        scopeKey: MARKET_KEY,
        resolution: "day",
        bucketStart: today,
        source: "live",
        blockNumber: "100",
        values: { suppliedUnits: "0", acceptedPrice: MARKET.acceptedPrice, suppliedUsd8: "0", debtUsd8: "0", borrowers: "0" },
      })
    })
    await seedAll(t)
    vi.setSystemTime((NOW + D) * 1000)
    try {
      const series = await t.query(api.markets.getPoolHeroSeries, { slug: "sepolia-market-1-1", metric: "tvl", range: "1W" })
      const joinDay = series!.points.find((p) => p.t === new Date(today * 1000).toISOString().slice(0, 10))
      expect(joinDay).toBeDefined()
      expect(joinDay!.v).toBeGreaterThan((Number(BigInt(MARKET.suppliedUsd8)) / 1e8) * 0.5)
    } finally {
      vi.setSystemTime(NOW * 1000)
    }
  })

  // Reviewer, 22 Dec: the band markets relisted on 21 Dec have seeded days and a real day bucket from before their
  // pledges, but no hour at the day's start (their first hour is 07:00), so the pool and Loop charts dipped for a day.
  test("a relisted band whose hours start later that day reads its first hour, not the empty day bucket", async () => {
    const t = await setup()
    const today = dayOf(NOW)
    const row = (resolution: "hour" | "day", bucketStart: number, full: boolean, seeded: boolean) => ({
      chainId: CHAIN,
      scopeKind: "market",
      scopeKey: MARKET_KEY,
      resolution,
      bucketStart,
      source: "live" as const,
      blockNumber: seeded ? "0" : "100",
      values: { suppliedUnits: full ? MARKET.suppliedUnits : "0", acceptedPrice: MARKET.acceptedPrice, suppliedUsd8: full ? MARKET.suppliedUsd8 : "0", debtUsd8: "0", borrowers: "0" },
      ...(seeded ? { seeded: true } : {}),
    })
    await t.run(async (ctx) => {
      for (let d = 3; d >= 1; d--) await ctx.db.insert("series", row("day", today - d * D, true, true))
      await ctx.db.insert("series", row("day", today, false, false))
      await ctx.db.insert("series", row("hour", today + 7 * H, true, false))
    })
    vi.setSystemTime((NOW + D) * 1000)
    try {
      const series = await t.query(api.markets.getPoolHeroSeries, { slug: "sepolia-market-1-1", metric: "tvl", range: "1W" })
      const joinDay = series!.points.find((p) => p.t === new Date(today * 1000).toISOString().slice(0, 10))
      expect(joinDay!.v).toBeCloseTo(Number(BigInt(MARKET.suppliedUsd8)) / 1e8, 2)
    } finally {
      vi.setSystemTime(NOW * 1000)
    }
  })

  // Prod, 23 Dec (sepolia-market-3-118 and 52 other bands): seeded days end on 2 Dec, nothing until a real 22 Dec day
  // bucket read at block 12386641 with $0, and real hours from 07:00 ($356,585). ALL showed $0 on 22 Dec.
  test("a band seeded weeks before its first real day reads that day's first hour, not $0", async () => {
    const t = await setup()
    const today = dayOf(NOW)
    const row = (resolution: "hour" | "day", bucketStart: number, suppliedUsd8: string, seeded: boolean) => ({
      chainId: CHAIN,
      scopeKind: "market",
      scopeKey: MARKET_KEY,
      resolution,
      bucketStart,
      source: "live" as const,
      blockNumber: seeded ? "0" : "12386641",
      values: { suppliedUnits: suppliedUsd8 === "0" ? "0" : MARKET.suppliedUnits, acceptedPrice: MARKET.acceptedPrice, suppliedUsd8, debtUsd8: "0", borrowers: "0" },
      ...(seeded ? { seeded: true } : {}),
    })
    await t.run(async (ctx) => {
      for (let d = 90; d >= 20; d--) await ctx.db.insert("series", row("day", today - d * D, "35516774379382", true))
      await ctx.db.insert("series", row("day", today, "0", false))
      for (let h = 7; h < 24; h++) await ctx.db.insert("series", row("hour", today + h * H, "35658567419989", false))
    })
    vi.setSystemTime((NOW + D) * 1000)
    try {
      const series = await t.query(api.markets.getPoolHeroSeries, { slug: "sepolia-market-1-1", metric: "tvl", range: "ALL" })
      const day = (t: number) => series!.points.find((p) => p.t === new Date(t * 1000).toISOString().slice(0, 10))
      expect(day(today)!.v).toBeCloseTo(356_585.67419989, 2)
      expect(day(today - D)!.v).toBeCloseTo(355_167.74379382, 2)
      // Every stored day, the live tip aside: no dip anywhere.
      expect(series!.points.slice(0, -1).every((p) => p.v > 300_000)).toBe(true)
    } finally {
      vi.setSystemTime(NOW * 1000)
    }
  })
})

describe("the switch", () => {
  test("MARKET_FIXTURES=off refuses a run, and removal still works", async () => {
    const t = await setup()
    const real = await allRows(t)
    await seedAll(t)
    vi.stubEnv("MARKET_FIXTURES", "off")
    try {
      await expect(t.mutation(internal.seed.sepoliaHistory.seedBatch, { chainId: CHAIN, nowSeconds: NOW })).rejects.toThrow(/MARKET_FIXTURES is off/)
      await t.action(internal.seed.sepoliaHistory.remove, { chainId: CHAIN })
      expect(await allRows(t)).toEqual(real)
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

describe("removal", () => {
  test("deletes only the seeded rows and the marks, and a new run can seed again", async () => {
    const t = await setup()
    const real = await allRows(t)
    await seedAll(t)
    const removed = await t.action(internal.seed.sepoliaHistory.remove, { chainId: CHAIN })
    expect(removed).toMatchObject({ done: true })
    expect(removed.deleted).toBe(3 * (HOURS + DAYS))
    expect(await allRows(t)).toEqual(real)
    expect(await marks(t)).toEqual([])
    expect(await seedAll(t)).toMatchObject({ done: true, seeded: 3, skipped: 1 })
  })
})
