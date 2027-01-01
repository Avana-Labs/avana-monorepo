// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { ASK_AI_CONFIG } from "../../convex/lib/askAI/config"
import { api, internal } from "../../convex/_generated/api"
import schema from "../../convex/schema"

const modules = import.meta.glob("../../convex/**/*.*s")
const START = Date.UTC(2026, 11, 23, 1, 0)
const LIMIT = ASK_AI_CONFIG.limits.messagesPerDay
const SECRET = "test-mint-secret"
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36"
const originalSecret = process.env.CONVEX_RATE_LIMIT_SECRET

function askAITest() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  return t
}

async function seedUsage(t: ReturnType<typeof askAITest>, ownerSubject: string, totalTokens: number) {
  await t.run((ctx) =>
    ctx.db.insert("askAIUsage", {
      ownerSubject,
      threadId: `thread-${ownerSubject}`,
      messageId: `message-${ownerSubject}`,
      model: ASK_AI_CONFIG.defaultModel,
      provider: "openai",
      inputTokens: totalTokens,
      outputTokens: 0,
      totalTokens,
      createdAt: Date.now(),
    }),
  )
}

type Owner = ReturnType<ReturnType<typeof askAITest>["withIdentity"]>

/** Sends one person's messages at a person's pace (20 s apart, new words each time), a new chat every 5. */
function sender(owner: Owner, label: string) {
  let thread: { threadId: string } | null = null
  let count = 0
  return async () => {
    if (!thread || count % 5 === 0) thread = await owner.mutation(api.askAI.create, {})
    count += 1
    vi.setSystemTime(Date.now() + 20_000)
    return await owner.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: `${label} question number ${count}`,
      clientRequestId: `${label}-${count}`,
    })
  }
}

beforeEach(() => {
  // Timers too: a queued turn's scheduled answer never runs here, so no failed answer gives a message back mid-count.
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] })
  vi.setSystemTime(START)
  process.env.CONVEX_RATE_LIMIT_SECRET = SECRET
})
afterEach(() => {
  vi.useRealTimers()
  if (originalSecret === undefined) delete process.env.CONVEX_RATE_LIMIT_SECRET
  else process.env.CONVEX_RATE_LIMIT_SECRET = originalSecret
})

// The daily 50 is per person: one wallet, or one guest session. Nothing is counted by network or by browser, so people
// who share an address and a browser (an office, a carrier) each have their own 50.
describe("Ask AI guest quota holds per person", () => {
  test("each guest session has its own day", async () => {
    const t = askAITest()
    await seedUsage(t, "ask-guest:rotation-before", 1_000_000)
    await expect(t.withIdentity({ subject: "ask-guest:rotation-before" }).query(api.askAI.quota, {})).resolves.toMatchObject({
      tokensUsed: 1_000_000,
    })
    await expect(t.withIdentity({ subject: "ask-guest:rotation-after" }).query(api.askAI.quota, {})).resolves.toMatchObject({
      tokensUsed: 0,
      used: 0,
      limit: LIMIT,
    })
  })

  test("token usage from one subject never counts against another subject", async () => {
    const t = askAITest()
    await seedUsage(t, "ask-guest:subject-x", 12_345)
    await expect(t.withIdentity({ subject: "ask-guest:subject-y" }).query(api.askAI.quota, {})).resolves.toMatchObject({
      tokensUsed: 0,
    })
  })

  test("two people on one address and one browser: one using all 50 leaves the other's 50 whole", async () => {
    const t = askAITest()
    const mint = (guestSubject: string) =>
      t.mutation(api.askAI.recordGuestMint, { ip: "203.0.113.7", secret: SECRET, guestSubject, userAgent: CHROME, language: "en-US,en;q=0.9" })
    await mint("ask-guest:desk-one")
    await mint("ask-guest:desk-two")
    const one = t.withIdentity({ subject: "ask-guest:desk-one" })
    const send = sender(one, "one")
    for (let index = 0; index < LIMIT; index += 1) await send()
    await expect(send()).rejects.toMatchObject({ data: { code: "ASK_AI_RATE_LIMITED" } })
    await expect(one.query(api.askAI.quota, {})).resolves.toMatchObject({ used: LIMIT })

    const two = t.withIdentity({ subject: "ask-guest:desk-two" })
    await expect(two.query(api.askAI.quota, {})).resolves.toMatchObject({ used: 0, limit: LIMIT })
    const sendTwo = sender(two, "two")
    for (let index = 0; index < LIMIT; index += 1) await sendTwo()
    await expect(two.query(api.askAI.quota, {})).resolves.toMatchObject({ used: LIMIT })

    // Only the network's salted hash is kept: never the IP, the browser string or a hash of the device.
    const stored = JSON.stringify(await t.run((ctx) => ctx.db.query("askAIGuestOrigins").collect()))
    expect(stored).not.toContain("203.0.113.7")
    expect(stored).not.toContain("Chrome")
    expect(stored).not.toContain("deviceHash")
  })

  test("a session filed with a device by an earlier version is counted alone all the same", async () => {
    const t = askAITest()
    await t.run(async (ctx) => {
      for (const guestSubject of ["ask-guest:earlier-a", "ask-guest:earlier-b"])
        await ctx.db.insert("askAIGuestOrigins", { guestSubject, networkHash: "n", deviceHash: "same-device", mintedAt: START })
    })
    const send = sender(t.withIdentity({ subject: "ask-guest:earlier-a" }), "earlier")
    for (let index = 0; index < 3; index += 1) await send()
    await expect(t.withIdentity({ subject: "ask-guest:earlier-b" }).query(api.askAI.quota, {})).resolves.toMatchObject({ used: 0 })
  })

  // One browser is one guest on both networks: two people asking from one browser profile at once each take one.
  test("each question takes one from the day, asked on Sepolia or in the Sandbox, a resend included", async () => {
    const t = askAITest()
    await t.mutation(api.askAI.recordGuestMint, { ip: "203.0.113.7", secret: SECRET, guestSubject: "ask-guest:both-networks", userAgent: CHROME, language: "en" })
    const owner = t.withIdentity({ subject: "ask-guest:both-networks" })
    const pageMarkets = [{ kind: "loop" as const, name: "USDT / WETH", slug: "usdt-weth--gho", netApyPct: 15.27, suppliedUsd: 407_740, availableUsd: 9_740_000 }]
    const sepolia = { network: "sepolia" as const, pageMarkets, timeZone: "America/New_York" }
    const first = await owner.mutation(api.askAI.enqueueTurn, { newThread: { network: "sepolia" }, prompt: "What is the GHO deposit APY?", clientRequestId: "sepolia-1", ...sepolia })
    await expect(owner.query(api.askAI.quota, {})).resolves.toMatchObject({ used: 1 })
    // The same send again (a dropped connection) is the same question.
    await owner.mutation(api.askAI.enqueueTurn, { threadId: first.threadId, prompt: "What is the GHO deposit APY?", clientRequestId: "sepolia-1", ...sepolia })
    await expect(owner.query(api.askAI.quota, {})).resolves.toMatchObject({ used: 1 })
    vi.setSystemTime(Date.now() + 20_000)
    await owner.mutation(api.askAI.enqueueTurn, { threadId: first.threadId, prompt: "Deposit 10 USDC in Earn", clientRequestId: "sepolia-2", ...sepolia })
    await expect(owner.query(api.askAI.quota, {})).resolves.toMatchObject({ used: 2 })
    vi.setSystemTime(Date.now() + 20_000)
    await owner.mutation(api.askAI.enqueueTurn, { newThread: { network: "sandbox" }, network: "sandbox", prompt: "What is my health factor?", clientRequestId: "sandbox-1" })
    await expect(owner.query(api.askAI.quota, {})).resolves.toMatchObject({ used: 3 })
  })

  test("an answer that never came gives its message back", async () => {
    const t = askAITest()
    await t.mutation(api.askAI.recordGuestMint, { ip: "203.0.113.7", secret: SECRET, guestSubject: "ask-guest:unanswered", userAgent: CHROME, language: "en" })
    const owner = t.withIdentity({ subject: "ask-guest:unanswered" })
    const { threadId } = await owner.mutation(api.askAI.create, {})
    await owner.mutation(api.askAI.enqueueTurn, { threadId, prompt: "What does Loop do?", clientRequestId: "timeout-1" })
    const turnId = await t.run(async (ctx) => {
      const turn = await ctx.db.query("askAITurns").first()
      await ctx.db.patch(turn!._id, { status: "running", updatedAt: Date.now() })
      return turn!._id
    })
    await expect(owner.query(api.askAI.quota, {})).resolves.toMatchObject({ used: 1 })
    vi.setSystemTime(Date.now() + 120_000)
    await expect(t.mutation(internal.askAI.timeoutRunningTurn, { turnId })).resolves.toBe(true)
    await expect(owner.query(api.askAI.quota, {})).resolves.toMatchObject({ used: 0 })
  })
})
