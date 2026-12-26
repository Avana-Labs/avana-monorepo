// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Stop gives the message back only before the model replied at all: a script stopped each answer early and never used
// up its 50 a day. A stopped or failed turn keeps no reserved tokens.

import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { expect, test } from "vitest"
import { api, components, internal } from "../../convex/_generated/api"
import schema from "../../convex/schema"
import { askAIPausedUntil, recordAskAIEarlyStop } from "../../convex/lib/askAI/botGuard"
import { ASK_AI_CONFIG } from "../../convex/lib/askAI/config"

const modules = import.meta.glob("../../convex/**/*.*s")
const SUBJECT = "ask-guest:stop"

async function runningTurn() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  const owner = t.withIdentity({ subject: SUBJECT })
  const { threadId } = await owner.mutation(api.askAI.create, {})
  const { turnId } = await owner.mutation(api.askAI.enqueueTurn, { threadId, prompt: "Analyze risk", clientRequestId: "stop" })
  await t.mutation(internal.askAI.claimQueuedTurn, { turnId })
  const stream = async (parts: unknown[][]) => {
    await t.run(async (ctx) => {
      const streamId = await ctx.runMutation(components.agent.streams.create, { threadId, userId: SUBJECT, order: 0, stepOrder: 1, format: "UIMessageChunk" })
      for (const [start, chunk] of parts.entries()) await ctx.runMutation(components.agent.streams.addDelta, { streamId, start, end: start + 1, parts: chunk })
    })
  }
  const stop = () => owner.mutation(api.askAI.cancelRunningTurn, { threadId })
  const quota = () => owner.query(api.askAI.quota, {})
  return { t, owner, threadId, turnId, stream, stop, quota }
}

test("an answer stopped after its first words counts, and holds no tokens", async () => {
  const { stream, stop, quota } = await runningTurn()
  await stream([[{ type: "reasoning-delta", id: "r", delta: "Thinking" }], [{ type: "text-delta", id: "a", delta: "Your risk is" }]])
  await stop()
  expect(await quota()).toMatchObject({ used: 1, tokensUsed: 0 })
})

test("words far into a long stream are found", async () => {
  const { stream, stop, quota } = await runningTurn()
  await stream([...Array.from({ length: 120 }, () => [{ type: "tool-input-delta", toolCallId: "c", inputTextDelta: "x" }]), [{ type: "text-delta", id: "a", delta: "Done" }]])
  await stop()
  expect((await quota()).used).toBe(1)
})

test("an answer stopped while still thinking counts: the model already replied", async () => {
  const { stream, stop, quota } = await runningTurn()
  await stream([[{ type: "start" }], [{ type: "start-step" }], [{ type: "reasoning-delta", id: "r", delta: "Thinking" }]])
  await stop()
  expect(await quota()).toMatchObject({ used: 1, tokensUsed: 0 })
})

test("an answer stopped at its first tool call counts", async () => {
  const { stream, stop, quota } = await runningTurn()
  await stream([[{ type: "start" }], [{ type: "tool-input-start", toolCallId: "c", toolName: "get_portfolio" }]])
  await stop()
  expect((await quota()).used).toBe(1)
})

test("an answer stopped before the model replied at all is given back", async () => {
  const { stream, stop, quota } = await runningTurn()
  await stream([[{ type: "start" }]])
  await stop()
  expect(await quota()).toMatchObject({ used: 0, tokensUsed: 0 })
})

test("an answer stopped with no stream yet is given back", async () => {
  const { stop, quota } = await runningTurn()
  await stop()
  expect((await quota()).used).toBe(0)
})

test("an answer already written in full counts, though its stream is over", async () => {
  const { t, threadId, stop, quota } = await runningTurn()
  await t.run(async (ctx) => {
    await ctx.runMutation(components.agent.messages.addMessages, { threadId, userId: SUBJECT, messages: [{ message: { role: "assistant", content: "Your risk is low." }, status: "success" }] })
  })
  await stop()
  expect((await quota()).used).toBe(1)
})

test("a failed turn gives back its message and its tokens", async () => {
  const { t, turnId, quota } = await runningTurn()
  await t.mutation(internal.askAI.failTurn, { turnId })
  expect(await quota()).toMatchObject({ used: 0, tokensUsed: 0 })
})

const save = (t: Awaited<ReturnType<typeof runningTurn>>["t"], threadId: string, text: string) =>
  t.run(async (ctx) => {
    const { messages } = await ctx.runMutation(components.agent.messages.addMessages, { threadId, userId: SUBJECT, messages: [{ message: { role: "assistant", content: text }, status: "success" }] })
    return messages[0]!._id
  })
const texts = async (owner: Awaited<ReturnType<typeof runningTurn>>["owner"], threadId: string) =>
  (await owner.query(api.askAI.messages, { threadId, paginationOpts: { cursor: null, numItems: 20 } })).page.map((message) => message.text)

test("a run stopped before its stream began is told so, and the answer it writes all the same is not kept", async () => {
  const { t, owner, threadId, turnId, stop, quota } = await runningTurn()
  expect(await t.mutation(internal.askAI.touchRunningTurn, { turnId, attempt: 1 })).toBe(true)
  await stop()
  expect((await quota()).used).toBe(0)
  expect(await t.mutation(internal.askAI.touchRunningTurn, { turnId, attempt: 1 })).toBe(false)
  const assistantMessageId = await save(t, threadId, "The whole answer, for free.")
  await t.mutation(internal.askAI.completeGeneratedTurn, { turnId, attempt: 1, assistantMessageId, model: "m", usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } })
  expect(await texts(owner, threadId)).not.toContain("The whole answer, for free.")
})

test("an error or a dead worker after the whole answer was saved leaves an answered turn, and it counts", async () => {
  for (const end of ["failTurn", "timeoutRunningTurn"] as const) {
    const { t, owner, threadId, turnId, quota } = await runningTurn()
    await save(t, threadId, "Your risk is low.")
    if (end === "timeoutRunningTurn") await t.run((ctx) => ctx.db.patch(turnId, { updatedAt: Date.now() - 200_000 }))
    await t.mutation(internal.askAI[end], { turnId })
    expect((await quota()).used).toBe(1)
    expect((await t.run((ctx) => ctx.db.get(turnId)))?.status).toBe("complete")
    expect(await texts(owner, threadId)).toContain("Your risk is low.")
  }
})

test("a run that a Retry replaced can neither end the new one nor keep it alive", async () => {
  const { t, owner, turnId, stop } = await runningTurn()
  await stop()
  await owner.mutation(api.askAI.retryFailedTurn, { turnId })
  expect(await t.mutation(internal.askAI.claimQueuedTurn, { turnId })).toMatchObject({ attempt: 2 })
  await t.mutation(internal.askAI.failTurn, { turnId, attempt: 1 })
  expect((await t.run((ctx) => ctx.db.get(turnId)))?.status).toBe("running")
  expect(await t.mutation(internal.askAI.touchRunningTurn, { turnId, attempt: 1 })).toBe(false)
  expect(await t.mutation(internal.askAI.touchRunningTurn, { turnId, attempt: 2 })).toBe(true)
})

test("a chat reads its own streams only, whatever stream id it is asked for", async () => {
  const { t, owner, threadId } = await runningTurn()
  const other = t.withIdentity({ subject: "ask-guest:other" })
  const { threadId: theirs } = await other.mutation(api.askAI.create, {})
  const streamId = await t.run(async (ctx) => {
    const id = await ctx.runMutation(components.agent.streams.create, { threadId: theirs, userId: "ask-guest:other", order: 0, stepOrder: 1, format: "UIMessageChunk" })
    await ctx.runMutation(components.agent.streams.addDelta, { streamId: id, start: 0, end: 1, parts: [{ type: "text-delta", id: "a", delta: "Private" }] })
    return id
  })
  const read = (who: typeof owner, chat: string) =>
    who.query(api.askAI.messages, { threadId: chat, paginationOpts: { cursor: null, numItems: 5 }, streamArgs: { kind: "deltas", cursors: [{ streamId, cursor: 0 }] } })
  expect(JSON.stringify(await read(owner, threadId))).not.toContain("Private")
  expect(JSON.stringify(await read(other, theirs))).toContain("Private")
})

// Stop must stop the spending too. The run asks this twice a second until its first word.
test("a run learns within one question that it was stopped, replaced, or may go on", async () => {
  const { t, owner, turnId, stop } = await runningTurn()
  const running = (attempt: number) => t.query(internal.askAI.turnIsRunning, { turnId, attempt })
  expect(await running(1)).toBe(true)
  await stop()
  expect(await running(1)).toBe(false)
  await owner.mutation(api.askAI.retryFailedTurn, { turnId })
  await t.mutation(internal.askAI.claimQueuedTurn, { turnId })
  expect([await running(1), await running(2)]).toEqual([false, true])
})

test("only a script's number of early stops pauses, never a person's day of them", async () => {
  const { t } = await runningTurn()
  const { earlyStops, earlyStopWindowMs } = ASK_AI_CONFIG.limits.botGuard
  const start = Date.now()
  const paused = (subject: string, at: number) => t.run((ctx) => askAIPausedUntil(ctx, subject, at))
  const gap = Math.ceil(earlyStopWindowMs / (earlyStops - 2))
  for (let i = 0; i < 50; i++) await t.run((ctx) => recordAskAIEarlyStop(ctx, "ask-guest:person", start + i * gap))
  expect(await paused("ask-guest:person", start + 50 * gap)).toBeNull()
  for (let i = 0; i < earlyStops; i++) await t.run((ctx) => recordAskAIEarlyStop(ctx, "ask-guest:script", start + i * 1_000))
  expect(await paused("ask-guest:script", start + earlyStops * 1_000)).not.toBeNull()
})
