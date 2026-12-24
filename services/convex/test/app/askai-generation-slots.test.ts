// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The app-wide count of answers being written: a full app makes a message wait, never refuses it, and a slot whose
// answer died is found and used again.
import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { expect, test } from "vitest"
import { convexTest } from "convex-test"
import { api, internal } from "../../convex/_generated/api"
import { SLOTS_PER_SHARD, SLOT_LOST_MS, SLOT_SHARDS } from "../../convex/lib/askAI/generationSlots"
import schema from "../../convex/schema"

const modules = import.meta.glob("../../convex/**/*.*s")

function setup() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  /** Every slot in the app held by one turn, last heard from at `heardAt`. */
  const fill = (status: "running" | "complete", heardAt: number) =>
    t.run(async (ctx) => {
      const turnId = await ctx.db.insert("askAITurns", {
        threadId: "busy", ownerSubject: "ask-guest:busy", promptMessageId: "busy", prompt: "Hello", status, createdAt: heardAt, updatedAt: heardAt, lastProgressAt: heardAt,
      })
      for (let shard = 0; shard < SLOT_SHARDS; shard++)
        for (let i = 0; i < SLOTS_PER_SHARD; i++) await ctx.db.insert("askAIGenerationSlots", { shard, turnId, takenAt: heardAt })
    })
  const ask = async () => {
    const owner = t.withIdentity({ subject: "ask-guest:asker" })
    const thread = await owner.mutation(api.askAI.create, {})
    return (await owner.mutation(api.askAI.enqueueTurn, { threadId: thread.threadId, prompt: "Hello", clientRequestId: "slots" })).turnId
  }
  return { t, fill, ask }
}

test("the app holds 1,000 answers at once", () => {
  expect(SLOT_SHARDS * SLOTS_PER_SHARD).toBe(1_000)
})

test("with every slot in use a message waits in its queue and tries again", async () => {
  const { t, fill, ask } = setup()
  await fill("running", Date.now())
  const turnId = await ask()
  expect(await t.mutation(internal.askAI.claimQueuedTurn, { turnId })).toBeNull()
  expect(await t.run((ctx) => ctx.db.get(turnId))).toMatchObject({ status: "queued", capacityAttempts: 1 })
})

test.each([
  ["ended without giving its slot back", "complete" as const, 0],
  ["died and never said so", "running" as const, SLOT_LOST_MS + 1_000],
])("slots of an answer that %s never block people", async (_name, status, quietFor) => {
  const { t, fill, ask } = setup()
  await fill(status, Date.now() - quietFor)
  const turnId = await ask()
  expect(await t.mutation(internal.askAI.claimQueuedTurn, { turnId })).not.toBeNull()
  const slots = await t.run((ctx) => ctx.db.query("askAIGenerationSlots").collect())
  expect(slots.filter((slot) => slot.turnId === turnId)).toHaveLength(1)
  // The shard it took is cleared whole.
  expect(slots).toHaveLength((SLOT_SHARDS - 1) * SLOTS_PER_SHARD + 1)
})

test("a turn asked before snapshots had their own table still answers from its own", async () => {
  const { t } = setup()
  const turnId = await t.run((ctx) =>
    ctx.db.insert("askAITurns", {
      threadId: "older", ownerSubject: "ask-guest:older", promptMessageId: "older", prompt: "Which loops do I have?", status: "running", createdAt: 1, updatedAt: 1,
      sandboxSnapshot: {
        asOf: 1, netValueUsd: 10, walletUsd: 0, suppliedUsd: 0, borrowedUsd: 0, availableToBorrowUsd: 0, netApyPct: 0, wallet: [], lend: [], borrow: [],
        loops: [{ pair: "ETH / GHO", marketId: "eth-gho", collateralUsd: 10, debtUsd: 0, debtSymbol: "GHO", leverage: 1 }],
      },
    }),
  )
  expect(await t.query(internal.askAITools.loopMarketsForTurn, { turnId })).toMatchObject({ markets: [{ pair: "ETH / GHO", held: true }] })
})
