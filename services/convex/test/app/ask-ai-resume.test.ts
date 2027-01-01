// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Resume under an answer stopped with Stop: the same answer goes on from its last word, is saved as one answer, and
// is one more message of the day's 50, as Retry is. Retry still answers afresh.

import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { describe, expect, test } from "vitest"
import { api, components, internal } from "../../convex/_generated/api"
import schema from "../../convex/schema"
import { fitAskAIContext } from "../../convex/lib/askAI/contextBudget"
import { RESUME_NOTE, stoppedAnswerOf, withStoppedAnswer } from "../../convex/lib/askAI/resume"

const modules = import.meta.glob("../../convex/**/*.*s")
const SUBJECT = "ask-guest:resume"

/** A turn that wrote "Your risk is" and was stopped there, as the running answer leaves it. */
async function stoppedTurn(words = "Your risk is") {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  const owner = t.withIdentity({ subject: SUBJECT })
  const { threadId } = await owner.mutation(api.askAI.create, {})
  const { turnId, promptMessageId } = await owner.mutation(api.askAI.enqueueTurn, { threadId, prompt: "Analyze my risk", clientRequestId: "resume" })
  await t.mutation(internal.askAI.claimQueuedTurn, { turnId })
  const partialId = words
    ? await t.run(async (ctx) => {
        const { messages } = await ctx.runMutation(components.agent.messages.addMessages, {
          threadId,
          userId: SUBJECT,
          promptMessageId,
          messages: [{ message: { role: "assistant", content: words }, status: "failed", error: "Cancelled by user" }],
        })
        return messages[0]!._id
      })
    : null
  await owner.mutation(api.askAI.cancelRunningTurn, { threadId })
  const quota = async () => (await owner.query(api.askAI.quota, {})).used
  const turn = () => t.run((ctx) => ctx.db.get(turnId))
  const answer = async () =>
    (await t.run((ctx) => ctx.runQuery(components.agent.messages.listMessagesByThreadId, { threadId, order: "asc" }))).page.filter(
      (message) => message.message?.role === "assistant",
    )
  return { t, owner, threadId, turnId, promptMessageId, partialId, quota, turn, answer }
}

describe("Resume under a stopped answer", () => {
  test("keeps the stopped words, counts as one more message, and hands the run those words to go on from", async () => {
    const { t, owner, threadId, turnId, partialId, quota, turn, answer } = await stoppedTurn()
    expect(await quota()).toBe(1)
    await owner.mutation(api.askAI.resumeStoppedTurn, { turnId })
    // One more of the day's 50, exactly as Retry takes one.
    expect(await quota()).toBe(2)
    expect(await turn()).toMatchObject({ status: "queued", resuming: true })
    expect((await answer()).map((message) => message.text)).toEqual(["Your risk is"])
    await expect(owner.query(api.askAI.turnQueue, { threadId })).resolves.toMatchObject([{ status: "queued", resuming: true }])
    const claimed = await t.mutation(internal.askAI.claimQueuedTurn, { turnId })
    expect(claimed).toMatchObject({ attempt: 2, resume: { text: "Your risk is", firstMessageId: partialId, writtenIds: [partialId] } })
  })

  test("saves the rest after the stopped words in the same turn: one answer, whole in later history", async () => {
    const { t, threadId, turnId, promptMessageId, partialId, owner, turn, answer } = await stoppedTurn()
    await owner.mutation(api.askAI.resumeStoppedTurn, { turnId })
    await t.mutation(internal.askAI.claimQueuedTurn, { turnId })
    const restId = await t.run(async (ctx) => {
      const { messages } = await ctx.runMutation(components.agent.messages.addMessages, {
        threadId,
        userId: SUBJECT,
        promptMessageId,
        messages: [{ message: { role: "assistant", content: "low, with a health factor of 2.1." }, status: "success" }],
      })
      return messages[0]!._id
    })
    await t.mutation(internal.askAI.completeGeneratedTurn, {
      turnId,
      attempt: 2,
      assistantMessageId: restId,
      partsMessageId: partialId!,
      model: "m",
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      richParts: { sources: [] },
    })
    const saved = await answer()
    // The same turn (order) as the stopped words, right after them: the chat joins a turn's replies into one answer.
    expect(saved.map((message) => [message.text, message.status])).toEqual([
      ["Your risk is", "success"],
      ["low, with a health factor of 2.1.", "success"],
    ])
    expect(new Set(saved.map((message) => message.order)).size).toBe(1)
    expect(await turn()).toMatchObject({ status: "complete" })
    expect((await turn())?.resuming).toBeUndefined()
    // Its cards and sources sit under the answer's first message, where the chat shows the whole answer.
    const parts = await t.run((ctx) => ctx.db.query("askAIMessageParts").withIndex("by_message", (q) => q.eq("messageId", partialId!)).unique())
    expect(parts).not.toBeNull()
  })

  test("a Resume that fails keeps the stopped words, and its Retry goes on from them again", async () => {
    const { t, owner, turnId, quota, turn, answer } = await stoppedTurn()
    await owner.mutation(api.askAI.resumeStoppedTurn, { turnId })
    await t.mutation(internal.askAI.claimQueuedTurn, { turnId })
    await t.mutation(internal.askAI.failTurn, { turnId, attempt: 2 })
    // A failed reply gives its message back, as any failure does.
    expect(await quota()).toBe(1)
    expect((await answer()).map((message) => message.text)).toEqual(["Your risk is"])
    await owner.mutation(api.askAI.retryFailedTurn, { turnId })
    expect(await turn()).toMatchObject({ status: "queued", resuming: true })
    expect(await t.mutation(internal.askAI.claimQueuedTurn, { turnId })).toMatchObject({ resume: { text: "Your risk is" } })
  })

  test("stopped before its first word, Resume answers afresh, as Retry does", async () => {
    const { t, owner, turnId, quota, turn } = await stoppedTurn("")
    expect(await quota()).toBe(0)
    await owner.mutation(api.askAI.resumeStoppedTurn, { turnId })
    expect(await quota()).toBe(1)
    expect((await turn())?.resuming).toBeUndefined()
    expect(await t.mutation(internal.askAI.claimQueuedTurn, { turnId })).not.toHaveProperty("resume")
  })

  test("only a stopped answer can be resumed, and only by its own asker", async () => {
    const { t, owner, turnId } = await stoppedTurn()
    await expect(t.withIdentity({ subject: "ask-guest:someone-else" }).mutation(api.askAI.resumeStoppedTurn, { turnId })).rejects.toThrow()
    await owner.mutation(api.askAI.resumeStoppedTurn, { turnId })
    await expect(owner.mutation(api.askAI.resumeStoppedTurn, { turnId })).rejects.toThrow("cannot be resumed")
  })

  test("a later question taken out of the queue never takes the stopped answer's place", async () => {
    const { owner, threadId, turnId, turn } = await stoppedTurn()
    const later = await owner.mutation(api.askAI.enqueueTurn, { threadId, prompt: "And my health factor?", clientRequestId: "resume-later" })
    await owner.mutation(api.askAI.cancelQueuedTurn, { turnId: later.turnId })
    // The stopped answer is still the chat's stopped turn: its note keeps "You stopped" and Resume. The question taken
    // out is named apart, so the chat leaves it out.
    await expect(owner.query(api.askAI.turnQueue, { threadId })).resolves.toEqual([
      expect.objectContaining({ id: turnId, status: "cancelled" }),
      expect.objectContaining({ id: later.turnId, status: "removed" }),
    ])
    await owner.mutation(api.askAI.resumeStoppedTurn, { turnId })
    expect(await turn()).toMatchObject({ status: "queued", resuming: true })
  })

  test("a question taken out of the queue while the answer was still being written leaves that answer the stopped one", async () => {
    const t = convexTest(schema, modules)
    registerAgent(t)
    registerRateLimiter(t)
    const owner = t.withIdentity({ subject: SUBJECT })
    const { threadId } = await owner.mutation(api.askAI.create, {})
    const first = await owner.mutation(api.askAI.enqueueTurn, { threadId, prompt: "Analyze my risk", clientRequestId: "writing" })
    await t.mutation(internal.askAI.claimQueuedTurn, { turnId: first.turnId })
    const queued = await owner.mutation(api.askAI.enqueueTurn, { threadId, prompt: "And my health factor?", clientRequestId: "in-line" })
    await owner.mutation(api.askAI.cancelQueuedTurn, { turnId: queued.turnId })
    await owner.mutation(api.askAI.cancelRunningTurn, { threadId })
    await expect(owner.query(api.askAI.turnQueue, { threadId })).resolves.toEqual([
      expect.objectContaining({ id: first.turnId, status: "cancelled" }),
      expect.objectContaining({ id: queued.turnId, status: "removed" }),
    ])
  })

  test("Retry under a stopped answer still asks afresh: the stopped words make way", async () => {
    const { t, owner, turnId, quota, turn, answer } = await stoppedTurn()
    await owner.mutation(api.askAI.retryFailedTurn, { turnId })
    expect(await quota()).toBe(2)
    expect((await turn())?.resuming).toBeUndefined()
    expect(await answer()).toEqual([])
    expect(await t.mutation(internal.askAI.claimQueuedTurn, { turnId })).not.toHaveProperty("resume")
  })
})

describe("answers stopped earlier in the chat", () => {
  /** One chat with "Analyze my risk" stopped after "Your risk is", then a second question asked and claimed. */
  async function stoppedThenAsked() {
    const { t, owner, threadId, turnId, answer } = await stoppedTurn()
    const later = await owner.mutation(api.askAI.enqueueTurn, { threadId, prompt: "And my debt?", clientRequestId: "resume-next" })
    const claimed = await t.mutation(internal.askAI.claimQueuedTurn, { turnId: later.turnId })
    const words = (text: string) =>
      t.run((ctx) =>
        ctx.runMutation(components.agent.messages.addMessages, {
          threadId,
          userId: SUBJECT,
          promptMessageId: later.promptMessageId,
          messages: [{ message: { role: "assistant", content: text }, status: "failed", error: "stopped" }],
        }),
      )
    return { t, owner, threadId, turnId, later, attempt: claimed!.attempt, words, answer }
  }

  test("the queue names only the last stopped turn, so the page finds the earlier ones in the messages", async () => {
    const { owner, threadId, turnId, later, words } = await stoppedThenAsked()
    await words("Your debt is")
    await owner.mutation(api.askAI.cancelRunningTurn, { threadId })
    const queue = await owner.query(api.askAI.turnQueue, { threadId })
    expect(queue).toEqual([expect.objectContaining({ id: later.turnId, status: "cancelled" })])
    expect(queue.some((row) => row.id === turnId)).toBe(false)
    // Both stopped answers keep their words, as the agent keeps a reply that did not finish: "failed".
    const page = await owner.query(api.askAI.messages, { threadId, paginationOpts: { numItems: 50, cursor: null } })
    expect(page.page.filter((message) => message.role === "assistant").map((message) => [message.text, message.status])).toEqual([
      ["Your risk is", "failed"],
      ["Your debt is", "failed"],
    ])
  })

  test("a later question that fails, times out or is asked again leaves the earlier stopped answer's words", async () => {
    const { t, later, attempt, answer } = await stoppedThenAsked()
    await t.mutation(internal.askAI.failTurn, { turnId: later.turnId, attempt })
    expect((await answer()).map((message) => message.text)).toEqual(["Your risk is"])
  })

  test("Retry under the last stopped answer clears only its own words", async () => {
    const { owner, threadId, later, words, answer } = await stoppedThenAsked()
    await words("Your debt is")
    await owner.mutation(api.askAI.cancelRunningTurn, { threadId })
    await owner.mutation(api.askAI.retryFailedTurn, { turnId: later.turnId })
    expect((await answer()).map((message) => message.text)).toEqual(["Your risk is"])
  })
})

describe("what the model is given on Resume", () => {
  const prompt = { _id: "u1", order: 3 }
  const row = (id: string, stepOrder: number, fields: { status: string; tool?: boolean; text?: string }) => ({ _id: id, order: 3, stepOrder, message: { role: "assistant" }, ...fields })

  test("the stopped words, in the order written; earlier turns and settled steps are not part of them", () => {
    const rows = [
      { _id: "old", order: 2, stepOrder: 1, status: "failed", text: "An older stopped answer", message: { role: "assistant" } },
      { _id: "u1", order: 3, stepOrder: 0, status: "success", text: "Analyze my risk", message: { role: "user" } },
      row("tool", 1, { status: "success", tool: true, text: "" }),
      row("b", 3, { status: "failed", text: "with a health factor" }),
      row("a", 2, { status: "failed", text: "Your risk is low, " }),
      row("empty", 4, { status: "failed", text: " " }),
    ]
    expect(stoppedAnswerOf(rows, prompt)).toEqual({ text: "Your risk is low, with a health factor", firstMessageId: "tool", writtenIds: ["a", "b"] })
    expect(stoppedAnswerOf([row("empty", 1, { status: "failed", text: "" })], prompt)).toBeNull()
  })

  test("goes on from its own words: they follow the question as its reply so far, with the note last", () => {
    const question = { role: "user" as const, content: "Analyze my risk" }
    const context = fitAskAIContext({
      search: [],
      recent: [{ role: "user", content: "Earlier" }],
      inputMessages: [],
      inputPrompt: [question],
      existingResponses: withStoppedAnswer([], { text: "Your risk is" }),
    })
    expect(context.slice(-3)).toEqual([
      question,
      { role: "assistant", content: [{ type: "text", text: "Your risk is" }] },
      { role: "user", content: [{ type: "text", text: RESUME_NOTE }] },
    ])
    expect(RESUME_NOTE).toMatch(/never repeat/i)
    expect(withStoppedAnswer([question], undefined)).toEqual([question])
  })
})
