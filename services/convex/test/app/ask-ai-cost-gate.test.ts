// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { describe, expect, test, vi } from "vitest"
import { api, internal } from "../../convex/_generated/api"
import schema from "../../convex/schema"
import { ASK_AI_CONFIG } from "../../convex/lib/askAI/config"

const modules = import.meta.glob("../../convex/**/*.*s")

function askAITest() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  return t
}

describe("Ask AI atomic cost gate", () => {
  test("no token budget: heavy token use never refuses a message (Josue, 23 Dec 2026)", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:heavy-tokens" })
    const thread = await owner.mutation(api.askAI.create, {})
    await t.run(async (ctx) => {
      await ctx.db.insert("askAIUsage", {
        ownerSubject: "ask-guest:heavy-tokens",
        threadId: thread.threadId,
        messageId: "seed",
        model: "gpt-6-luna",
        provider: "openai",
        // Far past the old per-person token budget (50 × 25k).
        inputTokens: 100_000_000,
        outputTokens: 0,
        totalTokens: 100_000_000,
        createdAt: Date.now(),
      })
    })

    const turn = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "Still answered",
      clientRequestId: "heavy-tokens",
    })
    expect((await t.run((ctx) => ctx.db.get(turn.turnId)))?.status).toBe("queued")
  })

  test("duplicate clientRequestId generates once", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:idempotent-gate" })
    const thread = await owner.mutation(api.askAI.create, {})
    const args = {
      threadId: thread.threadId,
      prompt: "Same question",
      clientRequestId: "idempotent-once",
    }
    const first = await owner.mutation(api.askAI.enqueueTurn, args)
    const second = await owner.mutation(api.askAI.enqueueTurn, args)
    expect(first.duplicate).toBe(false)
    expect(second.duplicate).toBe(true)
    expect(second.turnId).toBe(first.turnId)

    const turns = await t.run(async (ctx) =>
      ctx.db
        .query("askAITurns")
        .withIndex("by_owner_request", (q) =>
          q.eq("ownerSubject", "ask-guest:idempotent-gate").eq("clientRequestId", "idempotent-once"),
        )
        .collect(),
    )
    expect(turns).toHaveLength(1)
  })

  test("cancelled queued turn cannot be claimed for generation", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:cancel-gate" })
    const thread = await owner.mutation(api.askAI.create, {})
    const turn = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "Cancel me",
      clientRequestId: "cancel-before-claim",
    })
    await owner.mutation(api.askAI.cancelQueuedTurn, { turnId: turn.turnId })
    const claimed = await t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId })
    expect(claimed).toBeNull()
    const row = await t.run(async (ctx) => ctx.db.get(turn.turnId))
    expect(row?.status).toBe("cancelled")
  })

  test("retryFailedTurn is never refused for tokens or busy slots: it waits in the queue", async () => {
    const t = askAITest()
    const subject = "ask-guest:retry-gate"
    const owner = t.withIdentity({ subject })
    // Two answers already being written: the person's two generation slots are taken.
    for (let index = 0; index < 2; index++) {
      const busy = await owner.mutation(api.askAI.create, {})
      const running = await owner.mutation(api.askAI.enqueueTurn, {
        threadId: busy.threadId,
        prompt: `Running ${index}`,
        clientRequestId: `retry-busy-${index}`,
      })
      expect(await t.mutation(internal.askAI.claimQueuedTurn, { turnId: running.turnId })).not.toBeNull()
    }
    const thread = await owner.mutation(api.askAI.create, {})
    const turn = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "Will fail then retry",
      clientRequestId: "retry-gate",
    })
    await t.run(async (ctx) => {
      await ctx.db.patch(turn.turnId, { status: "failed", updatedAt: Date.now() })
      await ctx.db.insert("askAIUsage", {
        ownerSubject: subject,
        threadId: thread.threadId,
        messageId: "seed-retry",
        model: "gpt-6-luna",
        provider: "openai",
        inputTokens: 100_000_000,
        outputTokens: 0,
        totalTokens: 100_000_000,
        createdAt: Date.now(),
      })
    })
    await owner.mutation(api.askAI.retryFailedTurn, { turnId: turn.turnId })
    expect((await t.run((ctx) => ctx.db.get(turn.turnId)))?.status).toBe("queued")
    // No free slot: the claim puts it back to wait (never an error), and it runs once a slot frees.
    expect(await t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId })).toBeNull()
    expect(await t.run((ctx) => ctx.db.get(turn.turnId))).toMatchObject({ status: "queued", capacityAttempts: 1 })
  })

  test("the 50 a day is the one cap: the 51st is refused and writes nothing", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:shared-gate" })
    const thread = await owner.mutation(api.askAI.create, {})
    // At a person's pace (one every 20 s), so the bot guard's pause is not what stops the sender.
    vi.useFakeTimers({ toFake: ["Date"] })
    const start = Date.UTC(2026, 11, 23, 1, 0)
    try {
      for (let index = 0; index < ASK_AI_CONFIG.limits.messagesPerDay; index += 1) {
        vi.setSystemTime(start + index * 20_000)
        const turn = await owner.mutation(api.askAI.enqueueTurn, {
          threadId: thread.threadId,
          prompt: `Question ${index}`,
          clientRequestId: `shared-gate-${index}`,
        })
        // Finished, so the person's two generation slots stay free.
        await t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId })
        await t.run(async (ctx) => {
          await ctx.db.patch(turn.turnId, { status: "complete", updatedAt: Date.now() })
        })
      }
      vi.setSystemTime(start + ASK_AI_CONFIG.limits.messagesPerDay * 20_000)
      await expect(
        owner.mutation(api.askAI.enqueueTurn, {
          threadId: thread.threadId,
          prompt: "One more should fail",
          clientRequestId: "shared-gate-begin",
        }),
      ).rejects.toMatchObject({
        data: { code: "ASK_AI_RATE_LIMITED", message: expect.stringContaining("today's 50 Ask AI messages") },
      })
      expect(ASK_AI_CONFIG.limits.messagesPerDay).toBe(50)
      const refused = await t.run(async (ctx) =>
        ctx.db
          .query("askAITurns")
          .withIndex("by_owner_request", (q) => q.eq("ownerSubject", "ask-guest:shared-gate").eq("clientRequestId", "shared-gate-begin"))
          .collect(),
      )
      expect(refused).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("failed answers", () => {
  test("a failed turn gives its daily message back", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:refund" })
    const thread = await owner.mutation(api.askAI.create, {})
    const turn = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "Hello",
      clientRequestId: "refund",
    })
    expect((await owner.query(api.askAI.quota, {})).used).toBe(1)
    const claimed = await t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId })
    await t.mutation(internal.askAI.failTurn, { turnId: turn.turnId, budgetReservationId: claimed!.budgetReservationId! })
    expect((await owner.query(api.askAI.quota, {})).used).toBe(0)
  })

  test("a server without the model key fails the turn at once and keeps the quota", async () => {
    vi.stubEnv("OPENAI_API_KEY", "")
    try {
      const t = askAITest()
      const owner = t.withIdentity({ subject: "ask-guest:no-key" })
      const thread = await owner.mutation(api.askAI.create, {})
      const turn = await owner.mutation(api.askAI.enqueueTurn, {
        threadId: thread.threadId,
        prompt: "Hello",
        clientRequestId: "no-key",
      })
      await t.action(internal.askAIAgent.generateTurn, { turnId: turn.turnId })
      const queue = await owner.query(api.askAI.turnQueue, { threadId: thread.threadId })
      expect(queue.find((row) => String(row.id) === String(turn.turnId))).toMatchObject({
        status: "failed",
        failureCode: "ASK_AI_NOT_CONFIGURED",
      })
      expect((await owner.query(api.askAI.quota, {})).used).toBe(0)
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

describe("token reservations", () => {
  test("reserves before generation and releases only an unstarted cancellation", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:reservation" })
    const thread = await owner.mutation(api.askAI.create, {})
    const turn = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "Hello",
      clientRequestId: "reserve",
    })
    expect((await owner.query(api.askAI.quota, {})).tokensUsed).toBe(ASK_AI_CONFIG.limits.reservedTokensPerTurn)
    await owner.mutation(api.askAI.cancelQueuedTurn, { turnId: turn.turnId })
    expect((await owner.query(api.askAI.quota, {})).tokensUsed).toBe(0)
  })
  test("settles each attempt once and releases what a failed one did not use", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:settlement" })
    const thread = await owner.mutation(api.askAI.create, {})
    const turn = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "Hello",
      clientRequestId: "settle",
    })
    const claimed = await t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId })
    const args = {
      reservationId: claimed!.budgetReservationId!,
      threadId: thread.threadId,
      model: "test",
      usage: { inputTokens: 80, outputTokens: 20, totalTokens: 100 },
    }
    await t.mutation(internal.askAI.settleBudgetReservation, args)
    await t.mutation(internal.askAI.settleBudgetReservation, args)
    expect((await owner.query(api.askAI.quota, {})).tokensUsed).toBe(100)
    expect(await t.run((ctx) => ctx.db.query("askAIUsage").collect())).toHaveLength(1)
  })
  test("settles a cancelled running attempt to observed complete usage", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:cancel-settle" })
    const thread = await owner.mutation(api.askAI.create, {})
    const turn = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "Hello",
      clientRequestId: "cancel-settle",
    })
    const claimed = await t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId })
    await owner.mutation(api.askAI.cancelRunningTurn, { threadId: thread.threadId })
    // The hold goes at once; the stopped action still records the tokens it used.
    expect((await owner.query(api.askAI.quota, {})).tokensUsed).toBe(0)
    await t.mutation(internal.askAI.settleBudgetReservation, {
      reservationId: claimed!.budgetReservationId!,
      threadId: thread.threadId,
      model: "test",
      usage: { inputTokens: 80, outputTokens: 20, totalTokens: 100 },
    })
    expect((await owner.query(api.askAI.quota, {})).tokensUsed).toBe(100)
    expect((await t.run((ctx) => ctx.db.get(turn.turnId)))?.status).toBe("cancelled")
  })
})

test("capacity retries coalesce duplicate wakeups without losing queued work", async () => {
  const t = askAITest()
  const owner = t.withIdentity({ subject: "ask-guest:backoff" })
  const turns: Array<{ turnId: import("../../convex/_generated/dataModel").Id<"askAITurns"> }> = []
  for (let index = 0; index < 3; index++) {
    const thread = await owner.mutation(api.askAI.create, {})
    turns.push(
      await owner.mutation(api.askAI.enqueueTurn, {
        threadId: thread.threadId,
        prompt: "Hello",
        clientRequestId: `backoff-${index}`,
      }),
    )
  }
  for (const turn of turns.slice(0, 2)) await t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId })
  const args = { turnId: turns[2]!.turnId }
  expect(await t.mutation(internal.askAI.claimQueuedTurn, args)).toBeNull()
  expect(await t.mutation(internal.askAI.claimQueuedTurn, args)).toBeNull()
  expect(await t.run((ctx) => ctx.db.get(args.turnId))).toMatchObject({ status: "queued", capacityAttempts: 1 })
  await t.run(async (ctx) => {
    await ctx.db.patch(turns[0]!.turnId, { status: "complete" })
    await ctx.db.patch(args.turnId, { nextCapacityRetryAt: 0 })
  })
  expect(await t.mutation(internal.askAI.claimQueuedTurn, args)).not.toBeNull()
})

describe("quota bucket migration", () => {
  test.each([false, true])(
    "settles a legacy reservation before enqueue (partial bucket: %s)",
    async (partialBucket) => {
      const t = askAITest()
      const subject = "ask-guest:legacy-settlement"
      const owner = t.withIdentity({ subject })
      const thread = await owner.mutation(api.askAI.create, {})
      const reservationId = await t.run(async (ctx) => {
        const now = Date.now()
        if (partialBucket)
          await ctx.db.insert("askAICostBuckets", {
            ownerSubject: subject,
            bucketStart: Math.floor(now / 3_600_000) * 3_600_000,
            usedTokens: 999,
            reservedTokens: 999,
            updatedAt: now,
          })
        return ctx.db.insert("askAIBudgetReservations", {
          ownerSubject: subject,
          tokens: 25_000,
          settled: false,
          createdAt: now,
        })
      })
      const settlement = {
        reservationId,
        threadId: thread.threadId,
        model: "test",
        usage: { inputTokens: 80, outputTokens: 20, totalTokens: 100 },
      }
      await t.mutation(internal.askAI.settleBudgetReservation, settlement)
      await t.mutation(internal.askAI.settleBudgetReservation, settlement)
      expect((await owner.query(api.askAI.quota, {})).tokensUsed).toBe(100)
      await owner.mutation(api.askAI.enqueueTurn, {
        threadId: thread.threadId,
        prompt: "Hello",
        clientRequestId: "after-migration",
      })
      expect((await owner.query(api.askAI.quota, {})).tokensUsed).toBe(25_100)
      expect(await t.run((ctx) => ctx.db.query("askAICostBuckets").collect())).toHaveLength(1)
    },
  )

  test("archiving a queued chat releases both reservation and bucket exactly once", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:archive-refund" })
    const thread = await owner.mutation(api.askAI.create, {})
    const turn = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "Hello",
      clientRequestId: "archive",
    })
    await owner.mutation(api.askAI.archive, { threadId: thread.threadId })
    expect(await t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId })).toBeNull()
    expect(await t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId })).toBeNull()
    expect((await owner.query(api.askAI.quota, {})).tokensUsed).toBe(0)
    const reservations = await t.run((ctx) => ctx.db.query("askAIBudgetReservations").collect())
    expect(reservations).toMatchObject([{ tokens: 0, settled: true }])
  })

  test("legacy unreserved completion initializes before adding its usage", async () => {
    const t = askAITest()
    const subject = "ask-guest:legacy-complete"
    const owner = t.withIdentity({ subject })
    const thread = await owner.mutation(api.askAI.create, {})
    const turnId = await t.run((ctx) =>
      ctx.db.insert("askAITurns", {
        ownerSubject: subject,
        threadId: thread.threadId,
        promptMessageId: "legacy-prompt",
        prompt: "Hello",
        status: "running",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    )
    await t.mutation(internal.askAI.completeGeneratedTurn, {
      turnId,
      assistantMessageId: "legacy-reply",
      model: "test",
      usage: { inputTokens: 80, outputTokens: 20, totalTokens: 100 },
    })
    expect((await owner.query(api.askAI.quota, {})).tokensUsed).toBe(100)
    await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "Hello again",
      clientRequestId: "after-completion",
    })
    expect((await owner.query(api.askAI.quota, {})).tokensUsed).toBe(25_100)
  })
})
