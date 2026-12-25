// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The app-wide count of answers being written: a full app makes a message wait in line, never refuses it, the oldest
// question goes first, and a place whose answer died is found and used again.
import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { afterEach, expect, test, vi } from "vitest"
import { convexTest } from "convex-test"
import { api, internal } from "../../convex/_generated/api"
import type { Id } from "../../convex/_generated/dataModel"
import { answersPerJob, generationJobs, JOB_TAKES_TURNS_FOR_MS, JOBS_PER_SHARD, SLOT_LOST_MS, slotShards } from "../../convex/lib/askAI/generationSlots"
import schema from "../../convex/schema"

const modules = import.meta.glob("../../convex/**/*.*s")

function setup() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  /** Every job in the app held by one turn, last heard from at `heardAt`. */
  const fill = (status: "running" | "complete", heardAt: number) =>
    t.run(async (ctx) => {
      const turnId = await ctx.db.insert("askAITurns", {
        threadId: "busy", ownerSubject: "ask-guest:busy", promptMessageId: "busy", prompt: "Hello", status, createdAt: heardAt, updatedAt: heardAt, lastProgressAt: heardAt,
      })
      for (let shard = 0; shard < slotShards(); shard++)
        for (let i = 0; i < Math.min(JOBS_PER_SHARD, generationJobs()); i++) await ctx.db.insert("askAIGenerationSlots", { shard, turnId, takenAt: heardAt })
    })
  const ask = async (who = "asker") => {
    const owner = t.withIdentity({ subject: `ask-guest:${who}` })
    const thread = await owner.mutation(api.askAI.create, {})
    return (await owner.mutation(api.askAI.enqueueTurn, { threadId: thread.threadId, prompt: "Hello", clientRequestId: "slots" })).turnId
  }
  const claim = (turnId: Id<"askAITurns">) => t.mutation(internal.askAI.claimQueuedTurn, { turnId })
  const row = (turnId: Id<"askAITurns">) => t.run(async (ctx) => (await ctx.db.get(turnId))!)
  const slots = () => t.run((ctx) => ctx.db.query("askAIGenerationSlots").collect())
  const line = () => t.run((ctx) => ctx.db.query("askAIWaitingTurns").collect())
  const tidy = () => t.mutation(internal.askAI.tidyGenerationSlots, { shard: 0 })
  return { t, fill, ask, claim, row, slots, line, tidy }
}

/** One job with two places, so every line and hand-over is seen. */
const oneJob = () => {
  vi.stubEnv("ASK_AI_GENERATION_JOBS", "1")
  vi.stubEnv("ASK_AI_ANSWERS_PER_JOB", "2")
}
afterEach(() => vi.unstubAllEnvs())

test("the jobs stay under Professional's 256 scheduled jobs, and hold 800 answers at once", () => {
  expect(generationJobs()).toBe(200)
  expect(generationJobs() * answersPerJob()).toBe(800)
  vi.stubEnv("ASK_AI_GENERATION_JOBS", "not a number")
  expect(generationJobs()).toBe(200)
})

test("with every job in use a message waits in line, once, and the page is told", async () => {
  const { t, fill, ask, claim, row, line } = setup()
  await fill("running", Date.now())
  const turnId = await ask()
  expect(await claim(turnId)).toBeNull()
  expect(await claim(turnId)).toBeNull()
  expect(await row(turnId)).toMatchObject({ status: "queued", waitingSince: expect.any(Number) })
  expect(await line()).toMatchObject([{ turnId }])
  const { threadId } = await row(turnId)
  expect(await t.withIdentity({ subject: "ask-guest:asker" }).query(api.askAI.turnQueue, { threadId })).toMatchObject([{ status: "queued", waiting: true }])
})

test("a place goes to the question that waited longest, and a newcomer never passes the line", async () => {
  oneJob()
  const { t, ask, claim, row, slots, line } = setup()
  const [first, second, third, fourth] = [await ask("1"), await ask("2"), await ask("3"), await ask("4")]
  const { slotId } = (await claim(first))!
  for (const turnId of [third, second]) expect(await claim(turnId)).toBeNull()
  // The job has room beside its answer: the second question, though the third joined the line before it.
  expect(await t.mutation(internal.askAI.nextWaitingTurn, { slotId: slotId! })).toBe(second)
  expect(await t.mutation(internal.askAI.nextWaitingTurn, { slotId: slotId! })).toBeNull()
  expect(await claim(second)).toMatchObject({ slotId })
  expect(await claim(fourth)).toBeNull()
  expect(await line()).toHaveLength(2)
  await t.mutation(internal.askAI.failTurn, { turnId: first })
  expect(await slots()).toMatchObject([{ turnIds: [second] }])
  // The last answer of a job closes it, and a new one starts for the two who wait.
  await t.mutation(internal.askAI.failTurn, { turnId: second })
  expect(await slots()).toMatchObject([{ turnIds: [third, fourth] }])
  expect(await line()).toEqual([])
  expect(await row(third)).toMatchObject({ status: "queued", slotId: expect.any(String) })
  expect(await claim(third)).not.toBeNull()
})

test("a message stopped in line, or once given its place, holds nobody up", async () => {
  oneJob()
  const { t, ask, claim, slots } = setup()
  const [first, stopped, given, next] = [await ask("1"), await ask("2"), await ask("3"), await ask("4")]
  await claim(first)
  for (const turnId of [stopped, given]) await claim(turnId)
  await t.withIdentity({ subject: "ask-guest:2" }).mutation(api.askAI.cancelQueuedTurn, { turnId: stopped })
  await t.mutation(internal.askAI.failTurn, { turnId: first })
  expect(await slots()).toMatchObject([{ turnIds: [given] }])
  await t.withIdentity({ subject: "ask-guest:3" }).mutation(api.askAI.cancelQueuedTurn, { turnId: given })
  expect(await slots()).toEqual([])
  expect(await claim(next)).not.toBeNull()
})

test("a job that has run long enough takes nobody more, so it ends before the platform ends it", async () => {
  oneJob()
  const { t, ask, claim } = setup()
  const [first, second] = [await ask("1"), await ask("2")]
  const { slotId } = (await claim(first))!
  await claim(second)
  await t.run((ctx) => ctx.db.patch(slotId!, { takenAt: Date.now() - JOB_TAKES_TURNS_FOR_MS - 1 }))
  expect(await t.mutation(internal.askAI.nextWaitingTurn, { slotId: slotId! })).toBeNull()
})

test.each([
  ["ended without giving its place back", "complete" as const, 0],
  ["died and never said so", "running" as const, SLOT_LOST_MS + 1_000],
])("the minute check gives the places of an answer that %s to people waiting", async (_name, status, quietFor) => {
  oneJob()
  const { t, fill, ask, claim, slots, line } = setup()
  await fill(status, Date.now() - quietFor)
  const turnId = await ask()
  expect(await claim(turnId)).toBeNull()
  await t.mutation(internal.askAI.restartWaitingTurns, {})
  const jobs = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.name.includes("tidyGenerationSlots")))
  expect(jobs.map((job) => job.args[0])).toEqual([{ shard: 0 }])
  await t.mutation(internal.askAI.tidyGenerationSlots, { shard: 0 })
  expect(await slots()).toMatchObject([{ turnIds: [turnId] }])
  expect(await line()).toEqual([])
})

test("the minute check keeps the places of live answers, and moves a line when the jobs were set lower", async () => {
  const { t, fill, ask, claim, slots, line, tidy } = setup()
  await fill("running", Date.now())
  const turnId = await ask()
  await claim(turnId)
  await tidy()
  expect(await slots()).toHaveLength(generationJobs())
  oneJob()
  await t.run(async (ctx) => ctx.db.patch((await ctx.db.query("askAIWaitingTurns").first())!._id, { shard: 7 }))
  await t.mutation(internal.askAI.tidyGenerationSlots, { shard: 7 })
  expect(await line()).toMatchObject([{ shard: 0, turnId }])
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
