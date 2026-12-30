// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The thumb pressed on an answer comes with the chat's saved parts, from the server's feedback: the same on any
// device, never only the browser that pressed it.
import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { afterEach, describe, expect, test, vi } from "vitest"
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

  test("a thumbs down emails the team once, as a support request does", async () => {
    vi.stubEnv("RESEND_API_KEY", "test-key")
    vi.stubEnv("SUPPORT_NOTIFY_EMAIL", "team@example.com")
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:report" })
    const { threadId } = await owner.mutation(api.askAI.create, {})
    await t.run((ctx) => ctx.db.insert("askAIMessageParts", { threadId, messageId: "a1", parts: {}, createdAt: 1 }))
    const scheduled = () => t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())
    await owner.mutation(api.askAI.submitFeedback, { threadId, messageId: "a1", categories: ["Helpful"] })
    expect(await scheduled()).toHaveLength(0)
    await owner.mutation(api.askAI.submitFeedback, { threadId, messageId: "a1", categories: ["Not helpful"] })
    await owner.mutation(api.askAI.submitFeedback, { threadId, messageId: "a1", categories: ["Not helpful"] })
    const jobs = await scheduled()
    expect(jobs).toHaveLength(1)
    expect(jobs[0]?.name).toContain("notifyAnswerReport")
    expect(jobs[0]?.args[0]).toMatchObject({ threadId, messageId: "a1", reasons: ["Not helpful"] })
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
})
