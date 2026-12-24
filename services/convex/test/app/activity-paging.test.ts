// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// A detail page's Activity History pages through every stored log of its market (B7, 23 Dec: it stopped at the newest
// 25 rows, so deposits of two weeks ago could not be reached), and a rewind reads one chain's own logs, changes and
// accounts on their indexes (B10: it read the newest logs of every chain, then filtered by chain).

import { convexTest } from "convex-test"
import { describe, expect, test } from "vitest"
import { fixtureHubAsset, fixtureMarkets, fixtureSlices, fixtureSpokeReserves } from "@avana/services-common/fixtures"
import schema from "../../convex/schema"
import { api, internal } from "../../convex/_generated/api"

const modules = import.meta.glob("../../convex/**/*.*s")

const CHAIN = fixtureHubAsset.chainId
const OTHER = 8453
const HUB_KEY = `${CHAIN}:${fixtureHubAsset.hub}:${fixtureHubAsset.assetId}`
const SPOKE = fixtureHubAsset.lend.spoke
const DAY = 86_400_000
const NOW = Date.now()
const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}`
const wallet = (n: number) => `0x${n.toString(16).padStart(40, "0")}`

type LogRow = { kind: string; at: number; block: number; tx: number; logIndex?: number; chainId?: number; args?: Record<string, unknown> }

function logDoc({ kind, at, block, tx, logIndex = 0, chainId = CHAIN, args }: LogRow) {
  return {
    key: `${chainId}:${hash(tx)}:${logIndex}`,
    chainId,
    kind,
    blockNumber: String(block),
    blockHash: hash(block),
    txHash: hash(tx),
    logIndex,
    address: SPOKE,
    at,
    args: args ?? (kind === "AaveSpoke.Supply" ? { reserveId: "0", user: wallet(tx), suppliedAmount: "100000000" } : { reserveId: "0", user: wallet(tx), drawnAmount: "50000000" }),
    ...(chainId === CHAIN ? { hubAssetKey: HUB_KEY } : {}),
    wallet: wallet(tx),
  }
}

async function setup(logs: LogRow[]) {
  const t = convexTest(schema, modules)
  await t.run(async (ctx) => {
    await ctx.db.insert("deployments", { chainId: CHAIN, chainSlug: "ethereum", hubs: [], lendSpokes: [], cdpSpokes: [], explorerUrl: "", nativeUsdFeed: SPOKE, release: "test" })
  })
  await t.mutation(internal.ingest.apply.applySnapshot, {
    snapshot: { chainId: CHAIN, blockNumber: fixtureHubAsset.blockNumber, timestamp: 0, hubs: [], hubAssets: [fixtureHubAsset], slices: [], spokeReserves: [], markets: [] },
  })
  const slug = await t.run(async (ctx) => {
    for (const log of logs) await ctx.db.insert("ingestedLogs", logDoc(log))
    return (await ctx.db.query("hubAssets").first())!.slug
  })
  return { t, slug }
}

describe("Activity History paging (B7)", () => {
  test("reaches the oldest stored deposit, page after page, with no row twice", async () => {
    // The page's newest 30 rows are one wallet's borrows; the 20 deposits under them are 3 to 14 days old. Three logs
    // share one block time, as a block's logs do.
    const borrows = Array.from({ length: 30 }, (_, i) => ({ kind: "AaveSpoke.Borrow", at: NOW - i * 60_000, block: 1_000 - i, tx: 1 + i }))
    const deposits = Array.from({ length: 20 }, (_, i) => ({ kind: "AaveSpoke.Supply", at: NOW - (3 + i * 0.55) * DAY, block: 900 - i, tx: 100 + i }))
    const tied = [0, 1, 2].map((logIndex) => ({ kind: "AaveSpoke.Supply", at: NOW - 15 * DAY, block: 800, tx: 200 + logIndex, logIndex }))
    // An event the Earn page does not list is read past, not shown.
    const hidden = { kind: "AaveSpoke.UpdateUserRiskPremium", at: NOW - 16 * DAY, block: 799, tx: 300, args: { user: wallet(300), riskPremium: "1" } }
    const { t, slug } = await setup([...borrows, ...deposits, ...tied, hidden])

    const first = await t.query(api.markets.getRecentTransactions, { scope: "lend", slug, limit: 25 })
    expect(first).toHaveLength(25)
    expect(first.every((row) => row.kind === "borrow")).toBe(true)

    const seen = first.map((row) => row.id)
    let after: string | null = first.at(-1)!.id
    let pages = 0
    while (after) {
      const page: { rows: { id: string; kind: string; at: string }[]; next: string | null } = await t.query(api.markets.getTransactionsPage, { scope: "lend", slug, after, limit: 10 })
      seen.push(...page.rows.map((row) => row.id))
      after = page.next
      pages += 1
      expect(pages).toBeLessThan(10)
    }
    // Every row once, newest first: the 30 borrows, then the 23 deposits down to the oldest.
    expect(new Set(seen).size).toBe(seen.length)
    expect(seen).toHaveLength(30 + 20 + 3)
    expect(seen.at(-1)).toBe(logDoc(tied[0]!).key)
  })

  test("ends at once on a cursor of another market or one no longer stored", async () => {
    const { t, slug } = await setup([{ kind: "AaveSpoke.Supply", at: NOW, block: 10, tx: 1 }])
    expect(await t.query(api.markets.getTransactionsPage, { scope: "lend", slug, after: "1:0xgone:0" })).toEqual({ rows: [], next: null })
    const page = await t.query(api.markets.getTransactionsPage, { scope: "lend", slug, limit: 5 })
    expect(page.rows.map((row) => row.kind)).toEqual(["supply"])
    expect(page.next).toBeNull()
  })
})

describe("a pool page's Activity History", () => {
  test("holds every range of its pair, newest first, across pages", async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      await ctx.db.insert("deployments", { chainId: CHAIN, chainSlug: "ethereum", hubs: [], lendSpokes: [], cdpSpokes: [], explorerUrl: "", nativeUsdFeed: SPOKE, release: "test" })
    })
    const [full, custom] = fixtureMarkets
    await t.mutation(internal.ingest.apply.applySnapshot, {
      snapshot: { chainId: CHAIN, blockNumber: fixtureHubAsset.blockNumber, timestamp: 0, hubs: [], hubAssets: [fixtureHubAsset], slices: [...fixtureSlices], spokeReserves: [...fixtureSpokeReserves], markets: [full!, custom!] },
    })
    const slug = await t.run(async (ctx) => {
      const markets = await ctx.db.query("markets").collect()
      const keyOf = (id: string) => {
        const m = markets.find((row) => row.marketId === id)!
        return `${m.chainId}:${m.integrationId}:${m.marketId}`
      }
      for (let i = 0; i < 6; i += 1) {
        const { hubAssetKey: _, ...log } = logDoc({ kind: "AaveAdapter.Borrowed", at: NOW - i * 60_000, block: 500 - i, tx: 700 + i, args: { reserveId: fixtureSpokeReserves[0]!.reserveId, wallet: wallet(700 + i), amount: "5000000" } })
        await ctx.db.insert("ingestedLogs", { ...log, marketKey: keyOf(i % 2 ? custom!.marketId : full!.marketId) })
      }
      return markets.find((row) => row.marketId === full!.marketId)!.slug
    })
    const first = await t.query(api.markets.getTransactionsPage, { scope: "pool", slug, limit: 4 })
    const rest = await t.query(api.markets.getTransactionsPage, { scope: "pool", slug, limit: 4, after: first.next! })
    expect([...first.rows, ...rest.rows].map((row) => row.txHash)).toEqual([0, 1, 2, 3, 4, 5].map((i) => hash(700 + i)))
  })
})

describe("rewind (B10)", () => {
  test("removes one chain's logs above the block with their changes and accounts, never another chain's", async () => {
    // The other chain stored 50 newer logs: the old read (newest 4 × batch of all chains) saw none of this chain's.
    const other = Array.from({ length: 50 }, (_, i) => ({ kind: "AaveSpoke.Borrow", at: NOW - i * 1_000, block: 5_000 - i, tx: 10_000 + i, chainId: OTHER }))
    const kept = { kind: "AaveSpoke.Supply", at: NOW - 3 * DAY, block: 100, tx: 1 }
    const created = { kind: "AaveAdapter.AccountCreated", at: NOW - 2 * DAY, block: 101, tx: 2, args: { wallet: wallet(2), account: wallet(77), marketId: "1" } }
    const changed = { kind: "AaveSpoke.Supply", at: NOW - 2 * DAY + 1, block: 102, tx: 3 }
    const { t } = await setup([...other, kept, created, changed])
    await t.run(async (ctx) => {
      await ctx.db.insert("accounts", { chainId: CHAIN, spoke: SPOKE, proxy: wallet(77), wallet: wallet(2), integrationId: 1, marketId: "1", blockNumber: "101" })
      await ctx.db.insert("accounts", { chainId: CHAIN, spoke: SPOKE, proxy: wallet(78), wallet: wallet(2), integrationId: 1, marketId: "1", blockNumber: "90" })
      await ctx.db.insert("accounts", { chainId: OTHER, spoke: SPOKE, proxy: wallet(77), wallet: wallet(2), integrationId: 1, marketId: "1", blockNumber: "4990" })
      const change = { scope: "lend" as const, key: HUB_KEY, parameter: "Reserve factor", previous: "0%", current: "10%", source: "Hub.UpdateAssetConfig" }
      await ctx.db.insert("parameterChanges", { ...change, chainId: CHAIN, at: changed.at, blockNumber: "102", txHash: hash(3) })
      await ctx.db.insert("parameterChanges", { ...change, chainId: CHAIN, at: kept.at, blockNumber: "100", txHash: hash(1) })
      await ctx.db.insert("parameterChanges", { ...change, chainId: OTHER, at: NOW, blockNumber: "4999", txHash: hash(3) })
    })

    let calls = 0
    while (!(await t.mutation(internal.ingest.apply.rewind, { chainId: CHAIN, throughBlock: "100", throughBlockHash: hash(100), batch: 1 })).done) {
      calls += 1
      expect(calls).toBeLessThan(5)
    }
    // One log a call, then the call that finds none left.
    expect(calls).toBe(2)

    await t.run(async (ctx) => {
      const logs = await ctx.db.query("ingestedLogs").collect()
      expect(logs.filter((l) => l.chainId === CHAIN).map((l) => l.blockNumber)).toEqual(["100"])
      expect(logs.filter((l) => l.chainId === OTHER)).toHaveLength(50)
      const accounts = await ctx.db.query("accounts").collect()
      expect(accounts.map((a) => `${a.chainId}:${a.blockNumber}`).sort()).toEqual([`${CHAIN}:90`, `${OTHER}:4990`])
      const changes = await ctx.db.query("parameterChanges").collect()
      expect(changes.map((c) => `${c.chainId}:${c.blockNumber}`).sort()).toEqual([`${CHAIN}:100`, `${OTHER}:4999`])
    })
  })
})
