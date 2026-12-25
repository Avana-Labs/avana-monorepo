// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The intent tracker runs only while a chain has open intents (intents.ts): a wake schedules one run per chain, a run
// schedules the next while intents stay open and stops the chain's tracker once none are, a run that lost the chain to
// a newer one schedules nothing, and the 5-minute wake restarts a chain whose run was lost.

import { convexTest } from "convex-test"
import { describe, expect, test } from "vitest"
import { internal } from "../../convex/_generated/api"
import schema from "../../convex/schema"
import { TRACKER_LOST_MS } from "../../convex/intents"

const modules = import.meta.glob("../../convex/**/*.*s")
const ADDR = "0x00000000000000000000000000000000000000aa"
const WALLET = "0x00000000000000000000000000000000000000bb"

function setup() {
  const t = convexTest(schema, modules)
  const seed = (open: boolean) =>
    t.run(async (ctx) => {
      await ctx.db.insert("deployments", { chainId: 1, chainSlug: "ethereum", hubs: [], lendSpokes: [], cdpSpokes: [], explorerUrl: "", nativeUsdFeed: ADDR, release: "r" })
      if (open) await ctx.db.insert("intents", { wallet: WALLET, chainId: 1, txHash: `0x${"11".repeat(32)}`, kind: "borrow", status: "pending", submittedAt: Date.now(), open: true, checkedAt: 0, updatedAt: Date.now() })
    })
  const tracker = () => t.run((ctx) => ctx.db.query("intentTrackers").withIndex("by_chain", (q) => q.eq("chainId", 1)).unique())
  const scheduled = (name = "track") => t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((f) => f.name.endsWith(`:${name}`) && f.state.kind === "pending").length)
  return { t, seed, tracker, scheduled }
}

describe("intent tracker", () => {
  test("a chain without open intents gets no tracker", async () => {
    const { t, seed, tracker, scheduled } = setup()
    await seed(false)
    await t.mutation(internal.intents.wake, {})
    expect(await tracker()).toBeNull()
    expect(await scheduled()).toBe(0)
  })

  test("a wake schedules one run per chain, and a second wake adds none", async () => {
    const { t, seed, tracker, scheduled } = setup()
    await seed(true)
    await t.mutation(internal.intents.wake, {})
    await t.mutation(internal.intents.wake, {})
    expect(await tracker()).not.toBeNull()
    expect(await scheduled()).toBe(1)
  })

  test("one wallet's backlog leaves every other wallet its place in the batch", async () => {
    const { t, seed } = setup()
    await seed(false)
    const add = (wallet: string, n: number, at: number) =>
      t.run(async (ctx) => {
        for (let i = 0; i < n; i++)
          await ctx.db.insert("intents", { wallet, chainId: 1, txHash: `0x${(at + i).toString(16).padStart(64, "0")}`, kind: "borrow", status: "pending", submittedAt: 1, open: true, checkedAt: 0, updatedAt: 1 })
      })
    await add(WALLET, 300, 1)
    const late = ["01", "cc", "ff"].map((end) => `0x${end.padStart(40, "0")}`)
    for (const [i, wallet] of late.entries()) await add(wallet, 1, 1_000 + i)
    const { intents } = await t.query(internal.intents.open, { chainId: 1 })
    // Twenty of the crowd's, and each of the others'.
    expect(intents).toHaveLength(23)
    expect(intents.slice(0, 4).map((i) => i.wallet).sort()).toEqual([WALLET, ...late].sort())
  })

  test("with more wallets than a batch holds, every one is reached within two runs", async () => {
    const { t, seed, tracker } = setup()
    await seed(false)
    await t.run(async (ctx) => {
      for (let i = 1; i <= 300; i++)
        await ctx.db.insert("intents", { wallet: `0x${i.toString(16).padStart(40, "0")}`, chainId: 1, txHash: `0x${i.toString(16).padStart(64, "0")}`, kind: "borrow", status: "pending", submittedAt: 1, open: true, checkedAt: 0, updatedAt: 1 })
    })
    await t.mutation(internal.intents.wake, {})
    const seen = new Set<string>()
    for (let run = 0; run < 2; run++) {
      const { intents, lastWallet } = await t.query(internal.intents.open, { chainId: 1 })
      expect(new Set(intents.map((i) => i.wallet)).size).toBe(200)
      for (const i of intents) seen.add(i.wallet)
      await t.mutation(internal.intents.afterTrack, { chainId: 1, run: (await tracker())!.run, completed: true, lastWallet })
    }
    expect(seen.size).toBe(300)
  })

  test("a run schedules the next while intents are open and stops the tracker once none are", async () => {
    const { t, seed, tracker, scheduled } = setup()
    await seed(true)
    await t.mutation(internal.intents.wake, {})
    const first = (await tracker())!.run
    await t.mutation(internal.intents.afterTrack, { chainId: 1, run: first })
    expect(await scheduled()).toBe(2)
    const second = (await tracker())!.run
    await t.run(async (ctx) => {
      for (const i of await ctx.db.query("intents").collect()) await ctx.db.patch(i._id, { open: false })
    })
    await t.mutation(internal.intents.afterTrack, { chainId: 1, run: second })
    expect(await tracker()).toBeNull()
  })

  test("the next run follows soon while more are open than one run holds, and waits its interval otherwise", async () => {
    const { t, seed, tracker } = setup()
    await seed(true)
    await t.run(async (ctx) => {
      for (const i of await ctx.db.query("intents").collect()) await ctx.db.patch(i._id, { checkedAt: Date.now() - 60_000, submittedAt: Date.now() - 60_000 })
    })
    await t.mutation(internal.intents.wake, {})
    const nextRunIn = async (full: boolean) => {
      const from = Date.now()
      await t.mutation(internal.intents.afterTrack, { chainId: 1, run: (await tracker())!.run, completed: true, full })
      const runs = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((f) => f.name.endsWith(":track")))
      return Math.round((Math.max(...runs.map((f) => f.scheduledTime)) - from) / 1_000)
    }
    expect(await nextRunIn(true)).toBe(3)
    expect(await nextRunIn(false)).toBe(12)
    // A hash the node never showed for minutes is made up: many wallets' worth of them no longer sets the pace.
    await t.run(async (ctx) => {
      for (const i of await ctx.db.query("intents").collect()) await ctx.db.patch(i._id, { checkedAt: Date.now() - 60_000, submittedAt: Date.now() - 6 * 60_000 })
    })
    expect(await nextRunIn(true)).toBe(12)
  })

  test("a wallet with a pile of made-up hashes never makes the tracker hurry", async () => {
    const { t, seed, tracker } = setup()
    await seed(false)
    await t.run(async (ctx) => {
      for (let i = 1; i <= 60; i++)
        await ctx.db.insert("intents", { wallet: WALLET, chainId: 1, txHash: `0x${i.toString(16).padStart(64, "0")}`, kind: "borrow", status: "pending", submittedAt: 1, open: true, checkedAt: 0, updatedAt: 1 })
    })
    await t.mutation(internal.intents.wake, {})
    const from = Date.now()
    await t.mutation(internal.intents.afterTrack, { chainId: 1, run: (await tracker())!.run, completed: true, full: true })
    const runs = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((f) => f.name.endsWith(":track")))
    expect(Math.round((Math.max(...runs.map((f) => f.scheduledTime)) - from) / 1_000)).toBe(12)
  })

  test("a run that lost the chain to a newer one schedules nothing", async () => {
    const { t, seed, tracker, scheduled } = setup()
    await seed(true)
    await t.mutation(internal.intents.wake, {})
    const current = (await tracker())!.run
    await t.mutation(internal.intents.afterTrack, { chainId: 1, run: current - 1 })
    expect(await scheduled()).toBe(1)
    expect((await tracker())!.run).toBe(current)
  })

  test("the wake restarts a chain whose run was lost", async () => {
    const { t, seed, tracker, scheduled } = setup()
    await seed(true)
    await t.run((ctx) => ctx.db.insert("intentTrackers", { chainId: 1, run: Date.now() - TRACKER_LOST_MS - 1 }))
    await t.mutation(internal.intents.wake, {})
    expect(await scheduled()).toBe(1)
    expect(Date.now() - (await tracker())!.run).toBeLessThan(TRACKER_LOST_MS)
  })

  test("a terminated action cannot strand the queue until the next submission", async () => {
    const { t, seed, tracker, scheduled } = setup()
    await seed(true)
    await t.mutation(internal.intents.wake, {})
    const lost = (await tracker())!.run
    expect(await scheduled("recover")).toBe(1)
    await t.mutation(internal.intents.recover, { chainId: 1, run: lost })
    const restarted = (await tracker())!.run
    expect(restarted).toBeGreaterThan(lost)
    await t.mutation(internal.intents.afterTrack, { chainId: 1, run: lost })
    expect((await tracker())!.run).toBe(restarted)
  })

  test("a late receipt cannot replace a newer check with the same status", async () => {
    const { t, seed } = setup()
    await seed(true)
    const row = await t.run(async (ctx) => {
      const intent = (await ctx.db.query("intents").first())!
      await ctx.db.patch(intent._id, { checkedAt: 1 })
      return intent
    })
    await t.mutation(internal.intents.apply, {
      id: row._id, expected: "pending", expectedCheckedAt: row.checkedAt, next: { status: "failed" },
    })
    expect(await t.run((ctx) => ctx.db.get(row._id))).toMatchObject({ status: "pending", checkedAt: 1 })
  })
})
