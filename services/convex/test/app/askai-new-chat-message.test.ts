// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// A new chat opens with its first message, in one step: on its network, in its project, and never left empty.
import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { expect, test } from "vitest"
import { convexTest } from "convex-test"
import { api } from "../../convex/_generated/api"
import { ASK_AI_SEND_SHAPE } from "../../convex/askAI"
import { ASK_AI_CONFIG } from "../../convex/lib/askAI/config"
import { UNNAMED_THREAD } from "../../convex/lib/askAI/threadTitle"
import schema from "../../convex/schema"

const modules = import.meta.glob("../../convex/**/*.*s")

function setup() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  const owner = t.withIdentity({ subject: "ask-guest:new-chat" })
  const threads = () => t.run((ctx) => ctx.db.query("askAIThreads").collect())
  return { t, owner, threads }
}

test("the first message opens its chat on the page's network and queues in it", async () => {
  const { t, owner, threads } = setup()
  const sent = await owner.mutation(api.askAI.enqueueTurn, { newThread: { network: "sepolia" }, prompt: "Which loops pay most?", clientRequestId: "one" })
  // Untitled until its one final title is written (the model's, or the first message's when that fails): no first guess.
  expect(await threads()).toMatchObject([{ threadId: sent.threadId, network: "sepolia", ownerSubject: "ask-guest:new-chat", title: UNNAMED_THREAD }])
  expect(await t.run((ctx) => ctx.db.get(sent.turnId))).toMatchObject({ threadId: sent.threadId, status: "queued" })
  // The same request sent again (a lost answer) is the same message in the same chat.
  expect(await owner.mutation(api.askAI.enqueueTurn, { newThread: { network: "sepolia" }, prompt: "Which loops pay most?", clientRequestId: "one" })).toMatchObject({
    turnId: sent.turnId, threadId: sent.threadId, duplicate: true,
  })
  expect(await threads()).toHaveLength(1)
})

test("a chat opens in its project from either network, and in Recents when the project is gone", async () => {
  const { owner, threads } = setup()
  const { projectId } = await owner.mutation(api.askAI.createProject, { name: "Loops", network: "sepolia" })
  const send = async (clientRequestId: string, network: "sepolia" | "sandbox") => {
    const { threadId } = await owner.mutation(api.askAI.enqueueTurn, { newThread: { network, projectId }, prompt: "Hello", clientRequestId })
    return (await threads()).find((thread) => thread.threadId === threadId)?.projectId
  }
  expect(await send("in", "sepolia")).toBe(projectId)
  expect(await send("other-network", "sandbox")).toBe(projectId)
  await owner.mutation(api.askAI.deleteProject, { projectId })
  expect(await send("deleted", "sepolia")).toBeUndefined()
})

test("a refused message leaves no empty chat", async () => {
  const { owner, threads } = setup()
  await expect(
    owner.mutation(api.askAI.enqueueTurn, { newThread: {}, prompt: "x".repeat(ASK_AI_CONFIG.maxInputCharacters + 1), clientRequestId: "long" }),
  ).rejects.toThrow()
  expect(await threads()).toHaveLength(0)
  // Sent as fast as a bot does, until the gate says no.
  let sent = 0
  const send = () => owner.mutation(api.askAI.enqueueTurn, { newThread: {}, prompt: "Hello", clientRequestId: `m${sent}` })
  while (await send().then(() => true, () => false)) sent++
  expect(sent).toBeGreaterThan(0)
  expect(await threads()).toHaveLength(sent)
})

test("a message names one chat, and an open page's older way still works", async () => {
  const { t, owner } = setup()
  const { threadId } = await owner.mutation(api.askAI.create, { network: "sandbox" })
  expect(await owner.mutation(api.askAI.enqueueTurn, { threadId, prompt: "Hello", clientRequestId: "open" })).toMatchObject({ threadId, duplicate: false })
  await expect(owner.mutation(api.askAI.enqueueTurn, { prompt: "Hello", clientRequestId: "none" })).rejects.toThrow()
  await expect(owner.mutation(api.askAI.enqueueTurn, { threadId, newThread: {}, prompt: "Hello", clientRequestId: "both" })).rejects.toThrow()
  await expect(t.withIdentity({ subject: "ask-guest:other" }).mutation(api.askAI.enqueueTurn, { threadId, prompt: "Hello", clientRequestId: "theirs" })).rejects.toThrow()
  expect(await owner.query(api.askAI.quota, {})).toMatchObject({ sendShape: ASK_AI_SEND_SHAPE })
})

test("a message in an open chat keeps the network it was asked from", async () => {
  const { t, owner } = setup()
  const { threadId } = await owner.mutation(api.askAI.create, { network: "sandbox" })
  const asked = await owner.mutation(api.askAI.enqueueTurn, { threadId, network: "sepolia", prompt: "Hello", clientRequestId: "here" })
  const older = await owner.mutation(api.askAI.enqueueTurn, { threadId, prompt: "Again", clientRequestId: "older" })
  expect(await t.run((ctx) => ctx.db.get(asked.turnId))).toMatchObject({ network: "sepolia" })
  expect((await t.run((ctx) => ctx.db.get(older.turnId)))?.network).toBeUndefined()
})
