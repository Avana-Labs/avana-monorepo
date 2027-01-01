// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { describe, expect, test, vi } from "vitest"
import { api, internal } from "../../convex/_generated/api"
import { convexTest } from "convex-test"
import schema from "../../convex/schema"

const modules = import.meta.glob("../../convex/**/*.*s")

function askAITest() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  return t
}

describe("Ask AI generated-turn lifecycle", () => {
  test("persists queued turns and allows the owner to cancel before execution", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:queue-owner" })
    const thread = await owner.mutation(api.askAI.create, {})
    const first = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "First question",
      clientRequestId: "queue-first",
    })
    await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "Second question",
      clientRequestId: "queue-second",
    })

    await expect(owner.query(api.askAI.turnQueue, { threadId: thread.threadId })).resolves.toMatchObject([
      { prompt: "First question", status: "queued" },
      { prompt: "Second question", status: "queued" },
    ])
    const row = await t.run(async (ctx) =>
      ctx.db
        .query("askAITurns")
        .withIndex("by_prompt_message", (q) => q.eq("promptMessageId", first.promptMessageId))
        .unique(),
    )
    await owner.mutation(api.askAI.cancelQueuedTurn, { turnId: row!._id })
    // A question taken out of the queue before it began is listed as removed, never as cancelled: only an answer
    // stopped part-way is (the note under it resumes it). The chat leaves the removed one out.
    await expect(owner.query(api.askAI.turnQueue, { threadId: thread.threadId })).resolves.toEqual([
      expect.objectContaining({ prompt: "First question", status: "removed" }),
      expect.objectContaining({ prompt: "Second question", status: "queued" }),
    ])
  })

  test("only one of two simultaneous workers can claim a queued turn", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:owner" })
    const thread = await owner.mutation(api.askAI.create, {})
    const turn = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "Hello",
      clientRequestId: "simultaneous-claim",
    })

    const claims = await Promise.all([
      t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId }),
      t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId }),
    ])
    expect(claims.filter(Boolean)).toHaveLength(1)
    expect(claims.filter((claim) => claim === null)).toHaveLength(1)
  })

  test("carries the asker's time zone to the model, and drops one that is not a zone", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:zone-owner" })
    const thread = await owner.mutation(api.askAI.create, {})
    const turn = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "What time is it in Congo?",
      clientRequestId: "zone-turn",
      timeZone: "America/New_York",
    })
    await expect(t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId })).resolves.toMatchObject({ timeZone: "America/New_York" })
    const bogus = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "And now?",
      clientRequestId: "zone-bogus",
      timeZone: "Not/AZone",
    })
    const stored = await t.run((ctx) => ctx.db.get(bogus.turnId))
    expect(stored?.timeZone).toBeUndefined()
  })

  test("fails a stale running turn and ignores a late completion", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:timeout-owner" })
    const thread = await owner.mutation(api.askAI.create, {})
    const turn = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "What is AAVE worth?",
      clientRequestId: "timeout-turn",
    })
    await t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId })
    await t.run((ctx) => ctx.db.patch(turn.turnId, { updatedAt: Date.now() - 90_001 }))

    await expect(t.mutation(internal.askAI.timeoutRunningTurn, { turnId: turn.turnId })).resolves.toBe(true)
    await t.mutation(internal.askAI.completeGeneratedTurn, {
      turnId: turn.turnId,
      assistantMessageId: "message:late-timeout",
      model: "gpt-6-luna",
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    })

    const stored = await t.run((ctx) => ctx.db.get(turn.turnId))
    expect(stored?.status).toBe("failed")
  })

  test("deduplicates repeated submits by client request ID", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:idempotent" })
    const thread = await owner.mutation(api.askAI.create, {})
    const args = { threadId: thread.threadId, prompt: "One question", clientRequestId: "same-request" }
    const first = await owner.mutation(api.askAI.enqueueTurn, args)
    const second = await owner.mutation(api.askAI.enqueueTurn, args)

    expect(second).toMatchObject({ turnId: first.turnId, promptMessageId: first.promptMessageId, duplicate: true })
    const rows = await t.run((ctx) => ctx.db.query("askAITurns").collect())
    expect(rows).toHaveLength(1)
  })

  test("claims only the first queued turn while another turn is running", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:serial-queue" })
    const thread = await owner.mutation(api.askAI.create, {})
    const first = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "First",
      clientRequestId: "serial-first",
    })
    const second = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "Second",
      clientRequestId: "serial-second",
    })

    await expect(t.mutation(internal.askAI.claimQueuedTurn, { turnId: first.turnId })).resolves.toBeTruthy()
    await expect(t.mutation(internal.askAI.claimQueuedTurn, { turnId: second.turnId })).resolves.toBeNull()
  })

  test("message queries accept stream cursors before a stream exists", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:stream-owner" })
    const thread = await owner.mutation(api.askAI.create, {})

    await expect(
      owner.query(api.askAI.messages, {
        threadId: thread.threadId,
        paginationOpts: { cursor: null, numItems: 20 },
      }),
    ).resolves.toMatchObject({ page: [], isDone: true })
  })

  test("cancels a running turn without converting it to a retryable failure", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:cancel-owner" })
    const thread = await owner.mutation(api.askAI.create, {})
    const turn = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "Analyze risk",
      clientRequestId: "cancel-running",
    })
    await t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId })

    await expect(owner.mutation(api.askAI.cancelRunningTurn, { threadId: thread.threadId })).resolves.toBe(true)
    await t.mutation(internal.askAI.failTurn, { turnId: turn.turnId })
    const queue = await owner.query(api.askAI.turnQueue, { threadId: thread.threadId })
    expect(queue.map((row) => [row.prompt, row.status])).toEqual([["Analyze risk", "cancelled"]])
  })

  test("cancelling a queued turn that has started stops it, and one already over is left as it is", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:cancel-started" })
    const thread = await owner.mutation(api.askAI.create, {})
    const turn = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "Analyze risk",
      clientRequestId: "cancel-started",
    })
    await t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId })

    await expect(owner.mutation(api.askAI.cancelQueuedTurn, { turnId: turn.turnId })).resolves.toBeNull()
    expect((await t.run((ctx) => ctx.db.get(turn.turnId)))?.status).toBe("cancelled")
    expect((await owner.query(api.askAI.quota, {})).used).toBe(0)
    await expect(owner.mutation(api.askAI.cancelQueuedTurn, { turnId: turn.turnId })).resolves.toBeNull()
  })

  // Stop showed a red error with no Retry and took a message (20 → 19).
  test("an answer stopped before its first word gives its message back and can be retried", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:stop-refund" })
    const thread = await owner.mutation(api.askAI.create, {})
    const turn = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "Analyze risk",
      clientRequestId: "stop-refund",
    })
    expect((await owner.query(api.askAI.quota, {})).used).toBe(1)
    await t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId })
    await owner.mutation(api.askAI.cancelRunningTurn, { threadId: thread.threadId })
    expect((await owner.query(api.askAI.quota, {})).used).toBe(0)
    // Retry is a message again, and the turn goes back in the queue.
    await owner.mutation(api.askAI.retryFailedTurn, { turnId: turn.turnId })
    expect((await owner.query(api.askAI.quota, {})).used).toBe(1)
    expect((await t.run((ctx) => ctx.db.get(turn.turnId)))?.status).toBe("queued")
  })

  test("persists financial results and retrieval chunks as validated rich parts", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:rich" })
    const thread = await owner.mutation(api.askAI.create, {})
    const turn = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "What is my risk?",
      clientRequestId: "rich-parts",
    })
    await t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId })

    await t.mutation(internal.askAI.completeGeneratedTurn, {
      turnId: turn.turnId,
      assistantMessageId: "message:rich",
      model: "gpt-6-luna",
      usage: { inputTokens: 5, outputTokens: 7, totalTokens: 12 },
      richParts: {
        sources: [{ domain: "avana", title: "Docs", locator: "L1" }],
        usage: { inputTokens: 5, outputTokens: 7, totalTokens: 12 },
        financialResults: [{ kind: "portfolio", dataProvenance: "connected_wallet", payload: { netValueUsd: 100 } }],
        retrievalChunks: [{ title: "Docs", locator: "L1", text: "How Avana values LP collateral", score: 0.91 }],
      },
    })

    const parts = await t.run((ctx) =>
      ctx.db
        .query("askAIMessageParts")
        .withIndex("by_message", (q) => q.eq("messageId", "message:rich"))
        .unique(),
    )
    expect(parts?.parts).toMatchObject({
      financialResults: [{ kind: "portfolio", dataProvenance: "connected_wallet", payload: { netValueUsd: 100 } }],
      retrievalChunks: [{ title: "Docs", locator: "L1", text: "How Avana values LP collateral", score: 0.91 }],
    })
  })

  test("an answer of several steps keeps its parts under its first message, where the chat shows it", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:steps" })
    const thread = await owner.mutation(api.askAI.create, {})
    const turn = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "Alert me when ETH is below $1,400",
      clientRequestId: "steps-parts",
    })
    await t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId })

    await t.mutation(internal.askAI.completeGeneratedTurn, {
      turnId: turn.turnId,
      assistantMessageId: "message:last-step",
      partsMessageId: "message:first-step",
      model: "gpt-6-luna",
      usage: { inputTokens: 9000, outputTokens: 1024, totalTokens: 10024 },
      richParts: { sources: [], usage: { inputTokens: 9000, outputTokens: 1024, totalTokens: 10024 } },
    })

    const byMessage = (messageId: string) =>
      t.run((ctx) =>
        ctx.db
          .query("askAIMessageParts")
          .withIndex("by_message", (q) => q.eq("messageId", messageId))
          .unique(),
      )
    expect(await byMessage("message:last-step")).toBeNull()
    expect(await byMessage("message:first-step")).toMatchObject({
      answerMessageId: "message:last-step",
      parts: { usage: { totalTokens: 10024 }, model: "gpt-6-luna" },
    })
  })

  test("reports provider token usage from durable records", async () => {
    const t = askAITest()
    const ownerSubject = "ask-guest:usage-owner"
    await t.run(async (ctx) => {
      await ctx.db.insert("askAIUsage", {
        ownerSubject,
        threadId: "thread-usage",
        messageId: "message-usage",
        model: "gpt-6-luna",
        provider: "openai",
        inputTokens: 120,
        outputTokens: 30,
        totalTokens: 150,
        createdAt: Date.now(),
      })
    })

    // Tokens are tracked for cost only: no token limit is reported or enforced.
    const quota = await t.withIdentity({ subject: ownerSubject }).query(api.askAI.quota, {})
    expect(quota).toMatchObject({ tokensUsed: 150 })
    expect(quota).not.toHaveProperty("tokenLimit")
    expect(quota).not.toHaveProperty("tokensRemaining")
  })

  test("reads yesterday's message count as a full day, its reset the next one ahead ('1 left' after the reset)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      const t = askAITest()
      const owner = t.withIdentity({ subject: "ask-guest:quota-window" })
      vi.setSystemTime(Date.UTC(2026, 11, 22, 20, 0))
      const thread = await owner.mutation(api.askAI.create, {})
      await owner.mutation(api.askAI.enqueueTurn, { threadId: thread.threadId, prompt: "Yesterday", clientRequestId: "quota-y" })
      expect((await owner.query(api.askAI.quota, {})).used).toBe(1)
      const now = Date.UTC(2026, 11, 23, 1, 33)
      vi.setSystemTime(now)
      const quota = await owner.query(api.askAI.quota, {})
      expect(quota.used).toBe(0)
      expect(quota.resetsAt).toBe(Date.UTC(2026, 11, 24, 0, 0))
      expect(quota.resetsAt).toBeGreaterThan(now)
    } finally {
      vi.useRealTimers()
    }
  })

  test("lists one person's chats from every network as one list, and never drops one", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:networks" })
    const sandbox = await owner.mutation(api.askAI.create, { network: "sandbox" })
    const sepolia = await owner.mutation(api.askAI.create, { network: "sepolia" })
    // A chat from before chats carried a network.
    await t.run(async (ctx) => {
      await ctx.db.insert("askAIThreads", { threadId: "legacy", ownerSubject: "ask-guest:networks", title: "Old", status: "active", createdAt: 1, updatedAt: 1 })
    })
    const page = { numItems: 10, cursor: null }
    const ids = async (network?: "sandbox" | "sepolia") =>
      (await owner.query(api.askAI.listPage, { status: "active", paginationOpts: page, ...(network ? { network } : {}) })).page
        .map((row) => row.threadId)
        .sort()
    const all = [sandbox.threadId, sepolia.threadId, "legacy"].sort()
    // A page that still names its network gets the same one list.
    expect(await ids("sandbox")).toEqual(all)
    expect(await ids("sepolia")).toEqual(all)
    expect(await ids()).toEqual(all)
  })

  test("search finds a chat from either network on both", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:search-networks" })
    const sandbox = await owner.mutation(api.askAI.create, { network: "sandbox" })
    const sepolia = await owner.mutation(api.askAI.create, { network: "sepolia" })
    await owner.mutation(api.askAI.rename, { threadId: sandbox.threadId, title: "Loop plan" })
    await owner.mutation(api.askAI.rename, { threadId: sepolia.threadId, title: "Loop rates" })
    const found = async (network?: "sandbox" | "sepolia") =>
      (await owner.query(api.askAI.searchThreads, { query: "Loop", ...(network ? { network } : {}) })).map((hit) => hit.threadId).sort()
    const both = [sandbox.threadId, sepolia.threadId].sort()
    expect(await found()).toEqual(both)
    expect(await found("sandbox")).toEqual(both)
    expect(await found("sepolia")).toEqual(both)
  })
})
