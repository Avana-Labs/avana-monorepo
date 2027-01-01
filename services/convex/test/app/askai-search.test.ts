// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/** Chat search: every matching chat comes back with what a row needs, loaded in the list or not. */
import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { describe, expect, it } from "vitest"
import schema from "../../convex/schema"
import { api, components } from "../../convex/_generated/api"
import { searchSnippet } from "../../convex/askAI"

const modules = import.meta.glob("../../convex/**/*.*s")

describe("chat search", () => {
  it("finds a chat by its title, and returns the title and date", async () => {
    const t = convexTest(schema, modules)
    registerAgent(t)
    registerRateLimiter(t)
    const guest = t.withIdentity({ subject: "ask-guest:search" })
    const thread = await guest.mutation(api.askAI.create, {})
    await guest.mutation(api.askAI.rename, { threadId: thread.threadId, title: "Stablecoin loops" })

    const hits = await guest.query(api.askAI.searchThreads, { query: "Stablecoin" })
    expect(hits).toEqual([{ threadId: thread.threadId, title: "Stablecoin loops", updatedAt: expect.any(Number) }])

    await guest.mutation(api.askAI.archive, { threadId: thread.threadId })
    expect(await guest.query(api.askAI.searchThreads, { query: "Stablecoin" })).toEqual([])
  })

  // Searching "health" missed a chat whose answers said "health factor" several times: only titles and questions were read.
  it("finds a chat by the words of its answers, and shows the line they are in", async () => {
    const t = convexTest(schema, modules)
    registerAgent(t)
    registerRateLimiter(t)
    const guest = t.withIdentity({ subject: "ask-guest:answers" })
    const other = t.withIdentity({ subject: "ask-guest:someone-else" })
    const thread = await guest.mutation(api.askAI.create, {})
    const theirs = await other.mutation(api.askAI.create, {})
    const answer = "Your Leverage position is fine for now. Its health factor is 1.84, so ETH would need to fall about 46% before it reaches 1."
    await t.run(async (ctx) => {
      await ctx.runMutation(components.agent.messages.addMessages, {
        threadId: thread.threadId,
        userId: "ask-guest:answers",
        messages: [
          { message: { role: "user", content: "How am I doing?" }, status: "success" },
          { message: { role: "assistant", content: answer }, status: "success" },
        ],
      })
      await ctx.runMutation(components.agent.messages.addMessages, {
        threadId: theirs.threadId,
        userId: "ask-guest:someone-else",
        messages: [{ message: { role: "assistant", content: "Your health factor is 2.10." }, status: "success" }],
      })
    })

    const hits = await guest.query(api.askAI.searchThreads, { query: "health" })
    expect(hits).toEqual([{ threadId: thread.threadId, title: expect.any(String), updatedAt: expect.any(Number), snippet: expect.stringContaining("health factor is 1.84") }])

    await guest.mutation(api.askAI.archive, { threadId: thread.threadId })
    expect(await guest.query(api.askAI.searchThreads, { query: "health" })).toEqual([])
  })

  it("shows the words around the first match, in plain text", () => {
    expect(searchSnippet("**Short** answer with health in it", "health")).toBe("Short answer with health in it")
    const long = `${"Intro words that come first. ".repeat(4)}Then the health factor sits at 1.84 on the Leverage position.`
    expect(searchSnippet(long, "health")).toMatch(/^….*health factor sits at 1\.84/)
    expect(searchSnippet(long, "health").length).toBeLessThanOrEqual(141)
  })
})
