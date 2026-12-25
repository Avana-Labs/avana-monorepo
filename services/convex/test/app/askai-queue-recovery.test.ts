// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// A queued Ask AI message always starts: a claim that fails is tried again, and the every-minute sweep starts a turn
// whose worker was lost, without touching one that is only waiting its turn.
import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { afterEach, expect, test, vi } from "vitest"
import { convexTest } from "convex-test"
import { api, internal } from "../../convex/_generated/api"
import type { Id } from "../../convex/_generated/dataModel"
import { ASK_AI_QUEUED_TOO_LONG_MS } from "../../convex/askAI"
import schema from "../../convex/schema"

const modules = import.meta.glob("../../convex/**/*.*s")

function setup() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  /** The starts of `turnId` waiting to run, with their arguments. */
  const starts = (turnId: Id<"askAITurns">) =>
    t.run(async (ctx) =>
      (await ctx.db.system.query("_scheduled_functions").collect())
        .filter((job) => job.name.includes("generateTurn") && job.state.kind === "pending" && (job.args[0] as { turnId: string }).turnId === turnId)
        .map((job) => job.args[0] as { turnId: string; failedClaims?: number }),
    )
  const queued = (threadId: string, patch: { status?: "queued" | "running"; createdAt?: number; updatedAt?: number; nextCapacityRetryAt?: number } = {}) =>
    t.run((ctx) =>
      ctx.db.insert("askAITurns", {
        threadId,
        ownerSubject: `ask-guest:${threadId}`,
        promptMessageId: `${threadId}-${Math.random()}`,
        prompt: "Hello",
        status: "queued",
        createdAt: 1_000,
        updatedAt: 1_000,
        ...patch,
      }),
    )
  return { t, starts, queued }
}

afterEach(() => vi.restoreAllMocks())

test("a claim that fails is tried again, a few times, and the message stays queued", async () => {
  const { t, starts, queued } = setup()
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined)
  const turnId = await queued("broken")
  // Two rows for one chat make the claim's own read throw.
  await t.run(async (ctx) => {
    for (let i = 0; i < 2; i++)
      await ctx.db.insert("askAIThreads", { threadId: "broken", ownerSubject: "ask-guest:broken", title: "Hello", status: "active", createdAt: 1, updatedAt: 1 })
  })
  expect(await t.action(internal.askAIAgent.generateTurn, { turnId })).toBeNull()
  expect(await starts(turnId)).toEqual([{ turnId, failedClaims: 1 }])
  expect(await t.run((ctx) => ctx.db.get(turnId))).toMatchObject({ status: "queued" })
  expect(errors).toHaveBeenCalledOnce()
  // The last try leaves it to the sweep instead of retrying for ever.
  await t.action(internal.askAIAgent.generateTurn, { turnId, failedClaims: 5 })
  expect(await starts(turnId)).toHaveLength(1)
})

test("the sweep starts a message whose worker was lost, once", async () => {
  const { t, starts, queued } = setup()
  vi.spyOn(console, "warn").mockImplementation(() => undefined)
  const first = await queued("lost")
  const second = await queued("lost", { createdAt: 2_000 })
  expect(await t.mutation(internal.askAI.restartWaitingTurns, {})).toEqual({ restarted: 1 })
  expect(await starts(first)).toHaveLength(1)
  // The one behind it starts when the first ends.
  expect(await starts(second)).toHaveLength(0)
})

test("the sweep leaves alone a message that has a start coming", async () => {
  const { t, starts, queued } = setup()
  const now = Date.now()
  await queued("answering", { status: "running" })
  const behind = await queued("answering", { createdAt: 2_000 })
  const waitingForSlot = await queued("no-slot", { nextCapacityRetryAt: now + 5_000 })
  const retried = await queued("retried", { updatedAt: now })
  const fresh = await queued("fresh", { createdAt: now - ASK_AI_QUEUED_TOO_LONG_MS / 2, updatedAt: now })
  expect(await t.mutation(internal.askAI.restartWaitingTurns, {})).toEqual({ restarted: 0 })
  for (const turnId of [behind, waitingForSlot, retried, fresh]) expect(await starts(turnId)).toHaveLength(0)
})

test("the sweep reads a long queue in pages and reaches its end", async () => {
  vi.useFakeTimers()
  try {
    const { t, queued } = setup()
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    for (let i = 0; i < 130; i++) await queued(`chat-${i}`, { createdAt: 1_000 + i })
    expect(await t.mutation(internal.askAI.restartWaitingTurns, {})).toEqual({ restarted: 100 })
    const next = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).find((job) => job.name.includes("restartWaitingTurns")))
    expect(await t.mutation(internal.askAI.restartWaitingTurns, next!.args[0] as { cursor: string; before: number })).toEqual({ restarted: 30 })
  } finally {
    vi.useRealTimers()
  }
})

test("a message's own life still ends in an answer slot given back", async () => {
  const { t } = setup()
  const owner = t.withIdentity({ subject: "ask-guest:slot-life" })
  const thread = await owner.mutation(api.askAI.create, {})
  const slots = () => t.run((ctx) => ctx.db.query("askAIGenerationSlots").collect())
  const claim = async (clientRequestId: string) => {
    const { turnId } = await owner.mutation(api.askAI.enqueueTurn, { threadId: thread.threadId, prompt: "Hello", clientRequestId })
    expect(await t.mutation(internal.askAI.claimQueuedTurn, { turnId })).not.toBeNull()
    expect(await slots()).toMatchObject([{ turnId }])
    return turnId
  }
  const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
  await t.mutation(internal.askAI.completeGeneratedTurn, { turnId: await claim("complete"), assistantMessageId: "m", model: "test", usage })
  expect(await slots()).toEqual([])
  await t.mutation(internal.askAI.failTurn, { turnId: await claim("fail") })
  expect(await slots()).toEqual([])
  await claim("stop")
  await owner.mutation(api.askAI.cancelRunningTurn, { threadId: thread.threadId })
  expect(await slots()).toEqual([])
  const quiet = await claim("quiet")
  await t.run((ctx) => ctx.db.patch(quiet, { updatedAt: Date.now() - 90_001 }))
  await t.mutation(internal.askAI.timeoutRunningTurn, { turnId: quiet })
  expect(await slots()).toEqual([])
})
