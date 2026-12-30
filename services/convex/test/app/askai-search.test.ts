// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/** Chat search: every matching chat comes back with what a row needs, loaded in the list or not. */
import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { describe, expect, it } from "vitest"
import schema from "../../convex/schema"
import { api } from "../../convex/_generated/api"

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
})
