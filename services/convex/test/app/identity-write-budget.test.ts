// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Writes that cost no message (chats, projects, pins, check-ins, onboarding) are held to the shared write budget of
// writeRateLimit.ts, one per identity, so a script cannot fill the tables.

import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { api } from "../../convex/_generated/api"
import schema from "../../convex/schema"
import { consumeWriteBudget } from "../../convex/writeRateLimit"

const modules = import.meta.glob("../../convex/**/*.*s")
const GUEST = "ask-guest:writer"
const WALLET = "0x00000000000000000000000000000000000a11ce"

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-12-24T12:00:00Z"))
})
afterEach(() => vi.useRealTimers())

function harness() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  /** Spends what is left of an identity's budget. */
  const drain = (key: string) =>
    t.run(async (ctx) => {
      for (let i = 0; i < 1_000; i++) {
        try {
          await consumeWriteBudget(ctx as never, key)
        } catch {
          return
        }
      }
      throw new Error("the budget never ran out")
    })
  return { t, drain }
}

test("every free Ask AI write of a guest stops at the budget, and another guest's does not", async () => {
  const { t, drain } = harness()
  const me = t.withIdentity({ subject: GUEST })
  const { threadId } = await me.mutation(api.askAI.create, {})
  const { projectId } = await me.mutation(api.askAI.createProject, { name: "Risk", network: "sandbox" })
  await drain(`subject:${GUEST}`)
  const limited = /RATE_LIMITED/
  await expect(me.mutation(api.askAI.create, {})).rejects.toThrow(limited)
  await expect(me.mutation(api.askAI.createProject, { name: "Two", network: "sandbox" })).rejects.toThrow(limited)
  await expect(me.mutation(api.askAI.renameProject, { projectId, name: "Two" })).rejects.toThrow(limited)
  await expect(me.mutation(api.askAI.deleteProject, { projectId })).rejects.toThrow(limited)
  await expect(me.mutation(api.askAI.moveThreadToProject, { threadId, projectId })).rejects.toThrow(limited)
  await expect(me.mutation(api.askAI.generateImageUploadUrl, {})).rejects.toThrow(limited)
  await expect(me.mutation(api.askAI.rename, { threadId, title: "Two" })).rejects.toThrow(limited)
  await expect(me.mutation(api.askAI.archive, { threadId })).rejects.toThrow(limited)
  await expect(me.mutation(api.askAI.unarchive, { threadId })).rejects.toThrow(limited)
  await expect(me.mutation(api.askAI.forget, { threadId })).rejects.toThrow(limited)
  await expect(me.mutation(api.askAI.submitFeedback, { threadId, messageId: "m", categories: [] } as never)).rejects.toThrow(limited)
  await expect(me.mutation(api.askAIChats.setPinned, { threadId, pinned: true })).rejects.toThrow(limited)
  await expect(me.mutation(api.askAIChats.share, { threadId })).rejects.toThrow(limited)
  await expect(me.mutation(api.askAIChats.stopSharing, { threadId })).rejects.toThrow(limited)
  await expect(t.withIdentity({ subject: "ask-guest:other" }).mutation(api.askAI.create, {})).resolves.toMatchObject({ threadId: expect.any(String) })
})

test("a wallet's check-in changes and onboarding steps stop at the budget", async () => {
  const { t, drain } = harness()
  const id = await t.run((ctx) =>
    ctx.db.insert("askAICheckins", { wallet: WALLET, kind: "price", symbol: "ETH", direction: "below", threshold: 1, paused: false, createdAt: 1 }),
  )
  await drain(`wallet:${WALLET}`)
  const me = t.withIdentity({ subject: WALLET })
  await expect(me.mutation(api.askAICheckins.update, { id, change: "pause" })).rejects.toThrow(/RATE_LIMITED/)
  await expect(me.mutation(api.onboarding.beginAnalysis, { wallet: WALLET })).rejects.toThrow(/RATE_LIMITED/)
  await expect(me.mutation(api.onboarding.claim, { wallet: WALLET })).rejects.toThrow(/RATE_LIMITED/)
})

test("a check-in is made only by the owner's Ask AI turn", async () => {
  const checkins = await import("../../convex/askAICheckins")
  expect(Object.keys(checkins)).not.toContain("create")
})
