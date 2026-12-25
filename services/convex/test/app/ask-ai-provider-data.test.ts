// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// A chat's messages reach the browser without the model provider's ids, service tier and encrypted reasoning.

import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { expect, test } from "vitest"
import { api, components } from "../../convex/_generated/api"
import { withoutProviderData } from "../../convex/lib/askAI/providerData"
import schema from "../../convex/schema"

const modules = import.meta.glob("../../convex/**/*.*s")
const SUBJECT = "ask-guest:reader"
const PAGE = { cursor: null, numItems: 20 }
const meta = { openai: { itemId: "rs_secret", reasoningEncryptedContent: "sealed", serviceTier: "default" } }

test("saved answers and live streams leave without provider metadata", async () => {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  const owner = t.withIdentity({ subject: SUBJECT })
  const { threadId } = await owner.mutation(api.askAI.create, {})
  const streamId = await t.run(async (ctx) => {
    await ctx.runMutation(components.agent.messages.addMessages, {
      threadId,
      userId: SUBJECT,
      messages: [
        {
          status: "success",
          providerMetadata: meta,
          message: { role: "assistant", content: [{ type: "reasoning", text: "Hm", providerOptions: meta }, { type: "text", text: "Low.", providerOptions: meta }] },
        },
      ],
    })
    const id = await ctx.runMutation(components.agent.streams.create, { threadId, userId: SUBJECT, order: 1, stepOrder: 0, format: "UIMessageChunk", providerOptions: meta })
    await ctx.runMutation(components.agent.streams.addDelta, { streamId: id, start: 0, end: 1, parts: [{ type: "text-delta", id: "a", delta: "Hello", providerMetadata: meta }] })
    return id
  })
  const list = await owner.query(api.askAI.messages, { threadId, paginationOpts: PAGE, streamArgs: { kind: "list" } })
  const deltas = await owner.query(api.askAI.messages, { threadId, paginationOpts: PAGE, streamArgs: { kind: "deltas", cursors: [{ streamId, cursor: 0 }] } })
  expect(JSON.stringify([list, deltas])).not.toMatch(/rs_secret|sealed|serviceTier/)
  expect(JSON.stringify(list.page)).toContain("Low.")
  expect(list.streams).toMatchObject({ kind: "list", messages: [{ streamId }] })
  expect(deltas.streams).toMatchObject({ kind: "deltas", deltas: [{ start: 0, end: 1, parts: [{ type: "text-delta", id: "a", delta: "Hello" }] }] })
})

test("a tool's own output goes out whole", () => {
  const output = { providerMetadata: { source: "Aave" }, rows: [1] }
  const cleaned = withoutProviderData({ page: [{ parts: [{ type: "tool-x", output, callProviderMetadata: meta, resultProviderMetadata: meta }] }] })
  expect(cleaned.page).toEqual([{ parts: [{ type: "tool-x", output }] }])
})
