// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { describe, expect, test, vi } from "vitest"
import { ASK_AI_CONFIG } from "../../convex/lib/askAI/config"
import { api } from "../../convex/_generated/api"
import * as askAIModule from "../../convex/askAI"
import schema from "../../convex/schema"

const modules = import.meta.glob("../../convex/**/*.*s")

function askAITest() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  return t
}

// Seed heavy durable token usage for this owner: tracked for cost only, it never refuses a message.
async function seedHeavyTokenUse(t: ReturnType<typeof askAITest>, ownerSubject: string) {
  await t.run(async (ctx) => {
    await ctx.db.insert("askAIUsage", {
      ownerSubject,
      threadId: "seed-thread",
      messageId: "seed-message",
      model: ASK_AI_CONFIG.defaultModel,
      provider: "openai",
      inputTokens: 100_000_000,
      outputTokens: 0,
      totalTokens: 100_000_000,
      createdAt: Date.now(),
    })
  })
}

// The client-facing error contract: the turn
// entry points throw a ConvexError carrying a user-safe `{ code, message }`
// payload — never a raw Error — so Convex's production redaction preserves the
// friendly message and the UI can key copy off `code`. `error.data` is the
// ConvexError payload; a raw Error has no `data`.
describe("Ask AI turn error contract", () => {
  describe("enqueueTurn", () => {
    test("past the storage bound -> ASK_AI_GENERATION_FAILED", async () => {
      const t = askAITest()
      const owner = t.withIdentity({ subject: "ask-guest:enqueue-toolong" })
      const thread = await owner.mutation(api.askAI.create, {})

      await expect(
        owner.mutation(api.askAI.enqueueTurn, {
          threadId: thread.threadId,
          prompt: "y".repeat(ASK_AI_CONFIG.maxInputCharacters + 1),
          clientRequestId: "too-long",
        }),
      ).rejects.toMatchObject({
        data: { code: "ASK_AI_GENERATION_FAILED", message: expect.stringContaining(`${ASK_AI_CONFIG.maxInputCharacters} characters`) },
      })
    })

    test("no token budget: heavy token use is never ASK_AI_RATE_LIMITED", async () => {
      const t = askAITest()
      const ownerSubject = "ask-guest:enqueue-tokenlimit"
      await seedHeavyTokenUse(t, ownerSubject)
      const owner = t.withIdentity({ subject: ownerSubject })
      const thread = await owner.mutation(api.askAI.create, {})

      await expect(
        owner.mutation(api.askAI.enqueueTurn, {
          threadId: thread.threadId,
          prompt: "Any question",
          clientRequestId: "token-limit",
        }),
      ).resolves.toMatchObject({ duplicate: false })
    })

    test("per-subject daily request limiter tripped -> ASK_AI_RATE_LIMITED", async () => {
      const t = askAITest()
      const owner = t.withIdentity({ subject: "ask-guest:enqueue-ratelimit" })
      // The daily limiter allows ASK_AI_CONFIG.limits.messagesPerDay (50) messages a day, the only Ask AI limit. One
      // every 20 s so the bot guard's pause is not what trips: the next enqueue must fail on the daily limiter.
      const daily = ASK_AI_CONFIG.limits.messagesPerDay
      vi.useFakeTimers({ toFake: ["Date"] })
      const start = Date.UTC(2026, 11, 23, 1, 0)
      try {
        vi.setSystemTime(start)
        let thread = await owner.mutation(api.askAI.create, {})
        for (let i = 0; i < daily; i += 1) {
          vi.setSystemTime(start + i * 20_000)
          if (i > 0 && i % 5 === 0) thread = await owner.mutation(api.askAI.create, {})
          await owner.mutation(api.askAI.enqueueTurn, {
            threadId: thread.threadId,
            prompt: `Q${i}`,
            clientRequestId: `rate-${i}`,
          })
        }
        vi.setSystemTime(start + daily * 20_000)
        const overflowThread = await owner.mutation(api.askAI.create, {})

        await expect(
          owner.mutation(api.askAI.enqueueTurn, {
            threadId: overflowThread.threadId,
            prompt: "One too many",
            clientRequestId: "rate-overflow",
          }),
        ).rejects.toMatchObject({
          data: { code: "ASK_AI_RATE_LIMITED", message: expect.stringContaining(`today's ${daily} Ask AI messages`) },
        })
      } finally {
        vi.useRealTimers()
      }
    })

    test("no queue cap: a chat takes an 11th queued message (Josue, 23 Dec 2026)", async () => {
      const t = askAITest()
      const owner = t.withIdentity({ subject: "ask-guest:enqueue-queuefull" })
      const thread = await owner.mutation(api.askAI.create, {})
      vi.useFakeTimers({ toFake: ["Date"] })
      const start = Date.UTC(2026, 11, 23, 1, 0)
      try {
        for (let i = 0; i < 11; i += 1) {
          vi.setSystemTime(start + i * 20_000)
          await owner.mutation(api.askAI.enqueueTurn, {
            threadId: thread.threadId,
            prompt: `Q${i}`,
            clientRequestId: `queue-${i}`,
          })
        }
      } finally {
        vi.useRealTimers()
      }
      expect(await owner.query(api.askAI.turnQueue, { threadId: thread.threadId })).toHaveLength(11)
    })
  })

  // Mutation lockdown: completeGeneratedTurn / failTurn are internalMutation so no
  // client can settle or fail a turn. The generated `api`/`internal` objects are
  // proxies that fabricate a reference for ANY property access, so absence cannot
  // be probed there. Instead assert the registered function objects themselves are
  // internal-only (isInternal, not isPublic) — this is what determines whether they
  // land on `api` vs `internal`.
  describe("mutation lockdown", () => {
    const registered = askAIModule as unknown as Record<string, { isInternal?: boolean; isPublic?: boolean }>
    const lockedDown = ["completeGeneratedTurn", "failTurn"] as const

    test.each(lockedDown)("%s is registered internal-only (never public)", (name) => {
      expect(registered[name]).toBeDefined()
      expect(registered[name]!.isInternal).toBe(true)
      expect(registered[name]!.isPublic).toBeUndefined()
    })

    test("the public turn entry points remain public (control)", () => {
      expect(registered.enqueueTurn!.isPublic).toBe(true)
    })
  })
})
