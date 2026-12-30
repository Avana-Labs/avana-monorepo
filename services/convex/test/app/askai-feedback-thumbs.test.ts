// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The thumb pressed on an answer comes with the chat's saved parts, from the server's feedback: the same on any
// device, never only the browser that pressed it.
import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { describe, expect, test } from "vitest"
import { api } from "../../convex/_generated/api"
import schema from "../../convex/schema"

const modules = import.meta.glob("../../convex/**/*.*s")

function askAITest() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  return t
}

describe("an answer's thumb", () => {
  test("reads the person's latest feedback with the saved parts, and only theirs", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:thumbs" })
    const { threadId } = await owner.mutation(api.askAI.create, {})
    await t.run(async (ctx) => {
      for (const messageId of ["a1", "a2", "a3"]) await ctx.db.insert("askAIMessageParts", { threadId, messageId, parts: {}, createdAt: 1 })
      await ctx.db.insert("askAIFeedback", { ownerSubject: "ask-guest:someone-else", threadId, messageId: "a3", categories: ["Helpful"], createdAt: 1, updatedAt: 1 })
    })
    await owner.mutation(api.askAI.submitFeedback, { threadId, messageId: "a1", categories: ["Helpful"] })
    await owner.mutation(api.askAI.submitFeedback, { threadId, messageId: "a2", categories: ["Helpful"] })
    // A report replaces the thumbs up.
    await owner.mutation(api.askAI.submitFeedback, { threadId, messageId: "a2", categories: ["Incorrect"], note: "Wrong rate" })
    const rows = await owner.query(api.askAI.messageParts, { threadId })
    const given = Object.fromEntries(rows.map((row) => [row.messageId, "feedback" in row ? row.feedback : undefined]))
    expect(given).toEqual({ a1: "helpful", a2: "reported", a3: undefined })
  })
})
