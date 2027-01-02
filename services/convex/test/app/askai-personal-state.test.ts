// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { describe, expect, test } from "vitest"
import { api, internal } from "../../convex/_generated/api"
import type { Id } from "../../convex/_generated/dataModel"
import schema from "../../convex/schema"

const modules = import.meta.glob("../../convex/**/*.*s")

function askAITest() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  return t
}

const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 }

async function answered(t: ReturnType<typeof askAITest>, turnId: Id<"askAITurns">, id: string, personal?: Record<string, unknown>) {
  await t.run((ctx) => ctx.db.patch(turnId, { status: "running", attempt: 1 }))
  await t.mutation(internal.askAI.completeGeneratedTurn, {
    turnId,
    attempt: 1,
    assistantMessageId: id,
    model: "m",
    usage,
    richParts: { sources: [], ...(personal ? { personal } : {}) } as never,
  })
}

describe("Ask AI's offer to switch and its name ask, as kept", () => {
  test("a message keeps the tab's language, currency, region and name state, known values only", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:asker" })
    const thread = await owner.mutation(api.askAI.create, {})
    const turn = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "ステーブルコインの金利は？",
      clientRequestId: "asker-1",
      asker: { language: "EN", currency: "USD", region: "ja-JP", named: false },
    })
    await expect(t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId })).resolves.toMatchObject({
      asker: { language: "EN", currency: "USD", region: "ja-JP", named: false },
    })
    const odd = await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "And now?",
      clientRequestId: "asker-2",
      asker: { language: "XX", currency: "DOGE", region: "<script>" },
    })
    expect((await t.run((ctx) => ctx.db.get(odd.turnId)))?.asker).toBeUndefined()
  })

  test("reads the chat's offers, the last answer's own and the messages so far", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:offers" })
    const thread = await owner.mutation(api.askAI.create, {})
    const send = (prompt: string, id: string) =>
      owner.mutation(api.askAI.enqueueTurn, { threadId: thread.threadId, prompt, clientRequestId: id, asker: { language: "EN", currency: "USD" } })

    const first = await send("ステーブルコインの金利は？", "offers-1")
    await expect(t.query(internal.askAI.personalStateForTurn, { turnId: first.turnId })).resolves.toEqual({
      offered: [],
      languageDeclined: false,
      nameAsked: false,
      nameDeclined: false,
      messages: 1,
      profileName: false,
    })
    await answered(t, first.turnId, "answer-1", { languageOffer: { language: "JA", currency: "JPY", chip: "はい、日本語に切り替えて" } })

    const second = await send("いいえ", "offers-2")
    await expect(t.query(internal.askAI.personalStateForTurn, { turnId: second.turnId })).resolves.toMatchObject({
      offered: ["JA"],
      last: { languageOffer: { language: "JA", currency: "JPY", chip: "はい、日本語に切り替えて" } },
      messages: 2,
    })
    await answered(t, second.turnId, "answer-2", { languageDeclined: true })

    const third = await send("What about GHO?", "offers-3")
    const state = await t.query(internal.askAI.personalStateForTurn, { turnId: third.turnId })
    expect(state).toMatchObject({ offered: ["JA"], languageDeclined: true, messages: 3, last: { languageDeclined: true } })
    // The page reads the parts with the answer, as it reads its cards.
    const parts = await owner.query(api.askAI.messageParts, { threadId: thread.threadId })
    expect(parts.find((row) => row.messageId === "answer-1")?.parts).toMatchObject({ personal: { languageOffer: { language: "JA" } } })
  })

  test("an answer that failed leaves no offer for the next message to answer", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:failed" })
    const thread = await owner.mutation(api.askAI.create, {})
    const first = await owner.mutation(api.askAI.enqueueTurn, { threadId: thread.threadId, prompt: "ステーブルコインの金利は？", clientRequestId: "failed-1", asker: { language: "EN" } })
    await answered(t, first.turnId, "answer-f1", { languageOffer: { language: "JA" } })
    const second = await owner.mutation(api.askAI.enqueueTurn, { threadId: thread.threadId, prompt: "GHOは？", clientRequestId: "failed-2", asker: { language: "EN" } })
    await t.run((ctx) => ctx.db.patch(second.turnId, { status: "failed" }))
    const third = await owner.mutation(api.askAI.enqueueTurn, { threadId: thread.threadId, prompt: "はい", clientRequestId: "failed-3", asker: { language: "EN" } })
    const state = await t.query(internal.askAI.personalStateForTurn, { turnId: third.turnId })
    expect(state.last).toBeUndefined()
    expect(state.offered).toEqual(["JA"])
  })

  test("a no to the name ask is kept for the asker, in every chat", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:no-name" })
    const thread = await owner.mutation(api.askAI.create, {})
    const first = await owner.mutation(api.askAI.enqueueTurn, { threadId: thread.threadId, prompt: "What is GHO?", clientRequestId: "name-1", asker: { language: "EN", named: false } })
    await answered(t, first.turnId, "answer-n1", { nameAsk: true })
    const second = await owner.mutation(api.askAI.enqueueTurn, { threadId: thread.threadId, prompt: "no thanks", clientRequestId: "name-2", asker: { language: "EN", named: false } })
    await expect(t.query(internal.askAI.personalStateForTurn, { turnId: second.turnId })).resolves.toMatchObject({ nameAsked: true, last: { nameAsk: true } })
    await answered(t, second.turnId, "answer-n2", { nameDeclined: true })

    const other = await owner.mutation(api.askAI.create, {})
    const later = await owner.mutation(api.askAI.enqueueTurn, { threadId: other.threadId, prompt: "Rates?", clientRequestId: "name-3", asker: { language: "EN", named: false } })
    await expect(t.query(internal.askAI.personalStateForTurn, { turnId: later.turnId })).resolves.toMatchObject({ nameAsked: false, nameDeclined: true, messages: 1 })
  })

  test("a signed-in wallet's saved name is read from its profile", async () => {
    const t = askAITest()
    const wallet = "0x00000000000000000000000000000000000000b1"
    await t.run((ctx) => ctx.db.insert("walletProfiles", { wallet, preferences: { name: "Ana" }, createdAt: 1, updatedAt: 1 } as never))
    const owner = t.withIdentity({ subject: "ask-guest:wallet-name" })
    const thread = await owner.mutation(api.askAI.create, {})
    const turn = await owner.mutation(api.askAI.enqueueTurn, { threadId: thread.threadId, prompt: "Rates?", clientRequestId: "wallet-1", asker: { language: "EN" } })
    await t.run((ctx) => ctx.db.patch(turn.turnId, { wallet }))
    await expect(t.query(internal.askAI.personalStateForTurn, { turnId: turn.turnId })).resolves.toMatchObject({ profileName: true })
  })
})
