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
const SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1"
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

// The daily 50 is per person. A wallet is one key. A guest is counted under its session AND the device the session was
// minted on (salted hash of network, browser and language), so clearing cookies or a private window does not hand out
// a new 50. A guest filed with no device (an older session) is counted under its session only, as before.
describe("Ask AI guest quota holds per person", () => {
  test("a guest with no device on file starts each session with its own day (sessions minted before devices)", async () => {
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

  test("clearing cookies on the same device keeps the day's count: the new session gets no new 50", async () => {
    const t = askAITest()
    const mint = (guestSubject: string, userAgent = CHROME, language = "en-US,en;q=0.9") =>
      t.mutation(api.askAI.recordGuestMint, { ip: "203.0.113.7", secret: SECRET, guestSubject, userAgent, language })
    await mint("ask-guest:before-clear")
    const first = t.withIdentity({ subject: "ask-guest:before-clear" })
    const send = sender(first, "first")
    for (let index = 0; index < 30; index += 1) await send()

    // Cookies cleared, the browser updated and its language changed: still the same person's day.
    await mint("ask-guest:after-clear", CHROME.replace(/Chrome\/\d+/, "Chrome/999"), "fr-FR")
    const second = t.withIdentity({ subject: "ask-guest:after-clear" })
    await expect(second.query(api.askAI.quota, {})).resolves.toMatchObject({ used: 30, limit: LIMIT })
    const sendAgain = sender(second, "second")
    for (let index = 0; index < LIMIT - 30; index += 1) await sendAgain()
    await expect(sendAgain()).rejects.toMatchObject({ data: { code: "ASK_AI_RATE_LIMITED" } })
    // The first session is out too: it is the same person's day.
    await expect(send()).rejects.toMatchObject({ data: { code: "ASK_AI_RATE_LIMITED" } })
    await expect(first.query(api.askAI.quota, {})).resolves.toMatchObject({ used: LIMIT })

    // Only salted hashes are kept: never the IP or the browser string.
    const stored = JSON.stringify(await t.run((ctx) => ctx.db.query("askAIGuestOrigins").collect()))
    expect(stored).not.toContain("203.0.113.7")
    expect(stored).not.toContain("Chrome")
  })

  test("another browser or another network is another person: its 50 is its own", async () => {
    const t = askAITest()
    const mint = (guestSubject: string, ip: string, userAgent: string) =>
      t.mutation(api.askAI.recordGuestMint, { ip, secret: SECRET, guestSubject, userAgent, language: "en-US" })
    await mint("ask-guest:desk", "203.0.113.7", CHROME)
    const send = sender(t.withIdentity({ subject: "ask-guest:desk" }), "desk")
    for (let index = 0; index < LIMIT; index += 1) await send()
    await expect(send()).rejects.toMatchObject({ data: { code: "ASK_AI_RATE_LIMITED" } })

    await mint("ask-guest:phone-same-office", "203.0.113.7", SAFARI)
    await mint("ask-guest:same-browser-elsewhere", "198.51.100.9", CHROME)
    for (const subject of ["ask-guest:phone-same-office", "ask-guest:same-browser-elsewhere"]) {
      const owner = t.withIdentity({ subject })
      await expect(owner.query(api.askAI.quota, {})).resolves.toMatchObject({ used: 0 })
      await expect(sender(owner, subject)()).resolves.toMatchObject({ duplicate: false })
    }
  })

  test("a session minted without the browser (an older web app) is counted under its session only", async () => {
    const t = askAITest()
    await t.mutation(api.askAI.recordGuestMint, { ip: "203.0.113.7", secret: SECRET, guestSubject: "ask-guest:old-a" })
    await t.mutation(api.askAI.recordGuestMint, { ip: "203.0.113.7", secret: SECRET, guestSubject: "ask-guest:old-b" })
    const send = sender(t.withIdentity({ subject: "ask-guest:old-a" }), "old")
    for (let index = 0; index < 3; index += 1) await send()
    await expect(t.withIdentity({ subject: "ask-guest:old-b" }).query(api.askAI.quota, {})).resolves.toMatchObject({ used: 0 })
  })

  test("an answer that never came gives its message back on the device too", async () => {
    const t = askAITest()
    const mint = (guestSubject: string) =>
      t.mutation(api.askAI.recordGuestMint, { ip: "203.0.113.7", secret: SECRET, guestSubject, userAgent: CHROME, language: "en" })
    await mint("ask-guest:unanswered")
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
    await mint("ask-guest:unanswered-after-clear")
    await expect(t.withIdentity({ subject: "ask-guest:unanswered-after-clear" }).query(api.askAI.quota, {})).resolves.toMatchObject({ used: 0 })
    await expect(owner.query(api.askAI.quota, {})).resolves.toMatchObject({ used: 0 })
  })
})
