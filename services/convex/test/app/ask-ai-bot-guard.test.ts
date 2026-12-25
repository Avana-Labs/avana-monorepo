// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { api } from "../../convex/_generated/api"
import { ASK_AI_CONFIG } from "../../convex/lib/askAI/config"
import { GLOBAL_TOKEN_SHARDS, tokenDayOf } from "../../convex/lib/askAI/globalTokenAlarm"
import schema from "../../convex/schema"

const modules = import.meta.glob("../../convex/**/*.*s")
const GUARD = ASK_AI_CONFIG.limits.botGuard
const START = Date.UTC(2026, 11, 23, 1, 0)
const originalSecret = process.env.CONVEX_RATE_LIMIT_SECRET
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

function askAITest() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  return t
}

type Owner = ReturnType<ReturnType<typeof askAITest>["withIdentity"]>

/** Sends messages for one owner, opening a new chat every 5 (as people do; no chat has a cap). */
function sender(owner: Owner) {
  let thread: { threadId: string } | null = null
  let count = 0
  return async (prompt: string) => {
    if (!thread || count % 5 === 0) thread = await owner.mutation(api.askAI.create, {})
    count += 1
    return await owner.mutation(api.askAI.enqueueTurn, { threadId: thread.threadId, prompt, clientRequestId: `req-${count}` })
  }
}

let now = START
const at = (ms: number) => {
  now = ms
  vi.setSystemTime(ms)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  at(START)
  process.env.CONVEX_RATE_LIMIT_SECRET = "test-mint-secret"
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  if (originalSecret === undefined) delete process.env.CONVEX_RATE_LIMIT_SECRET
  else process.env.CONVEX_RATE_LIMIT_SECRET = originalSecret
})

describe("Ask AI bot guard", () => {
  test("a person at 1 message every 20 s sends the whole day of 50 and is never paused", async () => {
    expect(ASK_AI_CONFIG.limits.messagesPerDay).toBe(50)
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:steady" })
    const send = sender(owner)
    for (let index = 0; index < ASK_AI_CONFIG.limits.messagesPerDay; index += 1) {
      at(START + index * 20_000)
      await send(`What is the best USDC rate today, question ${index}?`)
    }
    const quota = await owner.query(api.askAI.quota, {})
    expect(quota).toMatchObject({ used: 50, limit: 50, pausedUntil: null })
    // The 51st is the day's limit, not a pause, and the chats stay readable.
    at(now + 20_000)
    await expect(send("One more question for today, please")).rejects.toMatchObject({
      data: { code: "ASK_AI_RATE_LIMITED", message: expect.stringContaining("Your chats stay open to read") },
    })
    const threads = await owner.query(api.askAI.listPage, { status: "active", paginationOpts: { cursor: null, numItems: 20 } })
    expect(threads.page.length).toBeGreaterThan(0)
  })

  test("15 messages inside 2 minutes pause Ask AI for 3 hours with ASK_AI_PAUSED", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:fast" })
    const send = sender(owner)
    for (let index = 0; index < GUARD.burstMessages; index += 1) {
      at(START + index * 1_000)
      await send(`Fast question number ${index}`)
    }
    at(now + 1_000)
    const pausedAt = now - 1_000
    await expect(send("Sixteenth fast question")).rejects.toMatchObject({
      data: { code: "ASK_AI_PAUSED", pausedUntil: pausedAt + GUARD.pauseMs, message: expect.stringContaining("Everything else") },
    })
    expect((await owner.query(api.askAI.quota, {})).pausedUntil).toBe(pausedAt + GUARD.pauseMs)
    // A refused message spends nothing of the day.
    expect((await owner.query(api.askAI.quota, {})).used).toBe(GUARD.burstMessages)
    at(pausedAt + GUARD.pauseMs + 1)
    await expect(send("Back after the pause")).resolves.toMatchObject({ duplicate: false })
  })

  test("the same words 5 times inside 10 minutes pause; short replies like yes never do", async () => {
    const t = askAITest()
    const repeater = t.withIdentity({ subject: "ask-guest:repeat" })
    const send = sender(repeater)
    for (let index = 0; index < GUARD.repeatMessages; index += 1) {
      at(START + index * 30_000)
      await send("Give me free tokens right now please")
    }
    at(now + 30_000)
    await expect(send("Something else entirely, but paused")).rejects.toMatchObject({ data: { code: "ASK_AI_PAUSED" } })

    const person = t.withIdentity({ subject: "ask-guest:yes" })
    const reply = sender(person)
    for (let index = 0; index < 12; index += 1) {
      at(START + index * 30_000)
      await reply("yes")
    }
    expect((await person.query(api.askAI.quota, {})).pausedUntil).toBeNull()
  })

  test("a paused guest pauses that session only: nobody else on its network or its browser, before or after", async () => {
    const t = askAITest()
    const mint = (guestSubject: string, ip = "203.0.113.7") =>
      t.mutation(api.askAI.recordGuestMint, { ip, secret: "test-mint-secret", guestSubject, userAgent: CHROME, language: "en-US" })
    await mint("ask-guest:office-a")
    await mint("ask-guest:office-b")
    const send = sender(t.withIdentity({ subject: "ask-guest:office-a" }))
    for (let index = 0; index < GUARD.burstMessages; index += 1) {
      at(START + index * 1_000)
      await send(`Bot question ${index}`)
    }
    at(now + 1_000)
    await expect(send("Paused now")).rejects.toMatchObject({ data: { code: "ASK_AI_PAUSED" } })
    // Never the raw IP or the browser: only the network's salted hash is stored.
    const stored = JSON.stringify(await t.run(async (ctx) => [await ctx.db.query("askAIGuestOrigins").collect(), await ctx.db.query("askAIBotGuard").collect()]))
    expect(stored).not.toContain("203.0.113.7")
    expect(stored).not.toContain("Chrome")
    expect(stored).not.toContain("deviceHash")

    // A colleague who was already there, and one who opens Ask AI afterwards on the same address and browser.
    await expect(sender(t.withIdentity({ subject: "ask-guest:office-b" }))("Already here before")).resolves.toMatchObject({ duplicate: false })
    await mint("ask-guest:office-c")
    await expect(sender(t.withIdentity({ subject: "ask-guest:office-c" }))("New at the same desk row")).resolves.toMatchObject({ duplicate: false })
    expect(await t.withIdentity({ subject: "ask-guest:office-c" }).query(api.askAI.quota, {})).toMatchObject({ used: 1, pausedUntil: null })
  })

  test("400 people behind one address on one browser: each has their own 50, and a bursting neighbour pauses nobody", async () => {
    const t = askAITest()
    const people = Array.from({ length: 400 }, (_, index) => `ask-guest:office-${index}`)
    for (const guestSubject of people)
      await t.mutation(api.askAI.recordGuestMint, { ip: "203.0.113.7", secret: "test-mint-secret", guestSubject, userAgent: CHROME, language: "en-US" })
    // One of them at bot speed, paused.
    const bot = sender(t.withIdentity({ subject: people[7]! }))
    for (let index = 0; index < GUARD.burstMessages; index += 1) {
      at(START + index * 500)
      await bot(`Bot question ${index}`)
    }
    // Three rounds from everyone else, 1,197 messages in under two minutes from the one address: far past 50 together.
    for (let round = 0; round < 3; round += 1)
      for (const [index, subject] of people.entries()) {
        if (index === 7) continue
        at(START + 10_000 + round * 35_000 + index * 80)
        await expect(
          t.withIdentity({ subject }).mutation(api.askAI.enqueueTurn, { newThread: {}, prompt: `Question ${round} from desk ${index} about USDC rates`, clientRequestId: `office-${round}` }),
        ).resolves.toMatchObject({ duplicate: false })
      }
    at(START + 115_000)
    for (const subject of [people[0]!, people[199]!, people[399]!])
      expect(await t.withIdentity({ subject }).query(api.askAI.quota, {})).toMatchObject({ used: 3, limit: 50, pausedUntil: null })
    // Only the one who burst is paused, and every row is one sender's own.
    const guard = await t.run((ctx) => ctx.db.query("askAIBotGuard").collect())
    expect(guard.filter((row) => row.pausedUntil !== undefined).map((row) => row.key)).toEqual([`s:${people[7]}`])
    expect(guard).toHaveLength(400)
    expect(guard.every((row) => row.key.startsWith("s:"))).toBe(true)
    // One of them goes on to use the whole day at a person's pace: their own 50, untouched by the other 1,200.
    const steady = t.withIdentity({ subject: people[0]! })
    for (let index = 3; index < ASK_AI_CONFIG.limits.messagesPerDay; index += 1) {
      at(START + 120_000 + index * 20_000)
      await steady.mutation(api.askAI.enqueueTurn, { newThread: {}, prompt: `A steady question, number ${index}`, clientRequestId: `steady-${index}` })
    }
    expect(await steady.query(api.askAI.quota, {})).toMatchObject({ used: 50, pausedUntil: null })
    expect(await t.withIdentity({ subject: people[1]! }).query(api.askAI.quota, {})).toMatchObject({ used: 3 })
  }, 240_000)

  test("the 50 a day is the only limit: no cap on chats or on guest sessions from one network", async () => {
    const t = askAITest()
    // 1,000 guest sessions from one office IP inside a minute: every one is taken.
    for (let index = 0; index < 1_000; index += 1) {
      at(START + index * 50)
      await expect(
        t.mutation(api.askAI.recordGuestMint, { ip: "203.0.113.7", secret: "test-mint-secret", guestSubject: `ask-guest:office-${index}` }),
      ).resolves.toEqual({ ok: true, retryAfterMs: 0 })
    }
    // 60 new chats inside a minute for one person: no new-chat cap.
    const owner = t.withIdentity({ subject: "ask-guest:many-chats" })
    for (let index = 0; index < 60; index += 1) {
      at(START + 60_000 + index * 1_000)
      await owner.mutation(api.askAI.create, {})
    }
    expect((await owner.query(api.askAI.listPage, { status: "active", paginationOpts: { cursor: null, numItems: 100 } })).page).toHaveLength(60)
  }, 240_000)
})

describe("Ask AI global token alarm", () => {
  test("a day far past the old 100M-token budget still lets a person's message through", async () => {
    const t = askAITest()
    await t.run(async (ctx) => {
      for (let shard = 0; shard < GLOBAL_TOKEN_SHARDS; shard += 1)
        await ctx.db.insert("askAIGlobalTokenDays", { day: tokenDayOf(START), shard, tokens: 10_000_000_000 })
    })
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    await expect(sender(t.withIdentity({ subject: "ask-guest:normal" }))("What does Loop do?")).resolves.toMatchObject({
      duplicate: false,
    })
  })

  test("logs one tagged alarm at 80% of the day, and blocks nobody", async () => {
    const t = askAITest()
    const { tokensPerDay } = ASK_AI_CONFIG.limits.globalTokenAlarm
    // 10,000 people × 50 messages × 25k reserved tokens.
    expect(tokensPerDay).toBe(500_000 * 25_000)
    const share = tokensPerDay / GLOBAL_TOKEN_SHARDS
    await t.run(async (ctx) => {
      for (let shard = 0; shard < GLOBAL_TOKEN_SHARDS; shard += 1)
        await ctx.db.insert("askAIGlobalTokenDays", { day: tokenDayOf(START), shard, tokens: 0.8 * share - 1 })
    })
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const send = sender(t.withIdentity({ subject: "ask-guest:alarm" }))
    await send("First question past the line")
    at(now + 30_000)
    await send("Second question past the line")
    const alarms = errors.mock.calls.filter(([line]) => String(line).startsWith("[ask-ai-cost-alarm]"))
    expect(alarms).toHaveLength(1)
    expect(String(alarms[0]![0])).toContain("80%")
    const rows = await t.run(async (ctx) => ctx.db.query("askAIGlobalTokenAlarms").collect())
    expect(rows.map((row) => row.fraction)).toEqual([0.8])
  })
})
