// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { api } from "../../convex/_generated/api"
import schema from "../../convex/schema"
import { estimatedSeconds, MAX_VOICE_BASE64, spokenSeconds, VOICE_VOCABULARY } from "../../convex/askAIVoice"
import { MAX_VOICE_BEFORE } from "../../convex/lib/askAI/voiceWords"
import { ASK_AI_PAUSED_MESSAGE, recordAskAIVoice } from "../../convex/lib/askAI/botGuard"
import { ASK_AI_CONFIG } from "../../convex/lib/askAI/config"

const modules = import.meta.glob("../../convex/**/*.*s")
const WALLET = "0x1111111111111111111111111111111111111111"
const AUDIO = { audioBase64: Buffer.from("speech").toString("base64"), mimeType: "audio/webm" }
const SIGNED_OUT = { error: "Sign in to use voice." }
// Past the session check, with no OpenAI key here: nothing is sent anywhere.
const PAST_THE_SESSION = { error: "Voice is not set up on this server." }
const originalKey = process.env.OPENAI_API_KEY

function voiceTest() {
  const t = convexTest(schema, modules)
  registerRateLimiter(t)
  return t
}

beforeEach(() => {
  delete process.env.OPENAI_API_KEY
})
afterEach(() => {
  vi.restoreAllMocks()
  if (originalKey === undefined) delete process.env.OPENAI_API_KEY
  else process.env.OPENAI_API_KEY = originalKey
})

// Voice has no count of its own (the 50 messages a day is Ask AI's only limit), but it takes the same session a
// message does, so a stranger cannot use it as free transcription.
describe("Ask AI voice needs the session a message needs", () => {
  test("no session: refused", async () => {
    await expect(voiceTest().action(api.askAIVoice.transcribe, AUDIO)).resolves.toEqual(SIGNED_OUT)
  })

  test("a guest session and a live wallet sign-in get through", async () => {
    const t = voiceTest()
    await expect(t.withIdentity({ subject: "ask-guest:voice" }).action(api.askAIVoice.transcribe, AUDIO)).resolves.toEqual(PAST_THE_SESSION)
    await t.run((ctx) => ctx.db.insert("siweSessions", { sessionId: "live", wallet: WALLET, issuedAt: Date.now(), expiresAt: Date.now() + 3_600_000 }))
    await expect(
      t.withIdentity({ subject: WALLET, sid: "live", scope: "wallet" }).action(api.askAIVoice.transcribe, AUDIO),
    ).resolves.toEqual(PAST_THE_SESSION)
  })

  test("a signed-out wallet's token is refused, as a message is", async () => {
    const t = voiceTest()
    await t.run((ctx) =>
      ctx.db.insert("siweSessions", {
        sessionId: "ended",
        wallet: WALLET,
        issuedAt: Date.now() - 60_000,
        expiresAt: Date.now() + 3_600_000,
        revokedAt: Date.now(),
      }),
    )
    await expect(
      t.withIdentity({ subject: WALLET, sid: "ended", scope: "wallet" }).action(api.askAIVoice.transcribe, AUDIO),
    ).resolves.toEqual(SIGNED_OUT)
  })

  test("a session the bot guard paused is refused", async () => {
    const t = voiceTest()
    await t.run((ctx) =>
      ctx.db.insert("askAIBotGuard", {
        key: "s:ask-guest:paused",
        recent: [],
        pausedUntil: Date.now() + 3_600_000,
        pausedAt: Date.now(),
        pauseReason: "burst",
        updatedAt: Date.now(),
      }),
    )
    await expect(t.withIdentity({ subject: "ask-guest:paused" }).action(api.askAIVoice.transcribe, AUDIO)).resolves.toEqual(SIGNED_OUT)
  })
})

// Voice keeps no cap for people; only recordings faster than a person speaks pause Ask AI.
describe("Ask AI voice pauses scripts only", () => {
  const GUARD = ASK_AI_CONFIG.limits.botGuard
  const SUBJECT = "ask-guest:talker"

  test("a person who talks for an hour, one recording after another, is never paused", async () => {
    const t = voiceTest()
    const start = Date.now()
    for (let i = 0; i < 180; i++) {
      const at = start + i * 20_000
      expect(await t.run((ctx) => recordAskAIVoice(ctx, SUBJECT, undefined, at))).toBe(true)
      expect(await t.run((ctx) => recordAskAIVoice(ctx, SUBJECT, 18, at + 19_000))).toBe(true)
    }
  })

  test("recordings at a script's pace pause, and so does more speech than the time holds", async () => {
    const t = voiceTest()
    const now = Date.now()
    const answers = []
    for (let i = 0; i < GUARD.voiceBurstRecordings; i++) answers.push(await t.run((ctx) => recordAskAIVoice(ctx, SUBJECT, undefined, now + i * 1_000)))
    expect(answers.indexOf(false)).toBe(GUARD.voiceBurstRecordings - 1)
    const spoken = (GUARD.voiceWindowMs / 1_000) * GUARD.voiceSpeechPerWindow
    expect(await t.run((ctx) => recordAskAIVoice(ctx, "ask-guest:long", spoken, now))).toBe(true)
    expect(await t.run((ctx) => recordAskAIVoice(ctx, "ask-guest:long", 1, now + 1))).toBe(false)
  })

  test("the whole dictation sent again at its stop counts only speech its parts did not", async () => {
    const t = voiceTest()
    const now = Date.now()
    const spokenBy = (subject: string) =>
      t.run(async (ctx) => {
        const row = await ctx.db.query("askAIBotGuard").withIndex("by_key", (q) => q.eq("key", `v:${subject}`)).unique()
        return (row?.recent ?? []).reduce((sum, event) => sum + (event.seconds ?? 0), 0)
      })
    // Two parts of one dictation, 20 s each, estimated then heard.
    for (const [i, id] of ["partone01", "parttwo02"].entries()) {
      await t.run((ctx) => recordAskAIVoice(ctx, SUBJECT, undefined, now + i * 20_000, "dictation-whole", { id, seconds: 22 }))
      await t.run((ctx) => recordAskAIVoice(ctx, SUBJECT, 20, now + i * 20_000 + 1_000, undefined, { id, seconds: 22 }))
    }
    expect(await spokenBy(SUBJECT)).toBe(40)
    // The whole of it, 41 s heard: 1 s more than its parts, so 41 in all, not 81.
    await t.run((ctx) => recordAskAIVoice(ctx, SUBJECT, undefined, now + 41_000, "dictation-whole", { id: "wholeone1", seconds: 44 }, true))
    expect(await spokenBy(SUBJECT)).toBe(44)
    await t.run((ctx) => recordAskAIVoice(ctx, SUBJECT, 41, now + 42_000, undefined, { id: "wholeone1", seconds: 44 }))
    expect(await spokenBy(SUBJECT)).toBe(41)
    // A "whole" recording no part of it was sent for counts in full.
    await t.run((ctx) => recordAskAIVoice(ctx, "ask-guest:whole", undefined, now, "dictation-alone", { id: "wholetwo2", seconds: 30 }, true))
    expect(await spokenBy("ask-guest:whole")).toBe(30)
    await t.run((ctx) => recordAskAIVoice(ctx, "ask-guest:whole", 28, now + 1_000, undefined, { id: "wholetwo2", seconds: 30 }))
    expect(await spokenBy("ask-guest:whole")).toBe(28)
  })

  test("one dictation's phrases are one recording; its speech time still counts", async () => {
    const t = voiceTest()
    const now = Date.now()
    for (let i = 0; i < GUARD.voiceBurstRecordings * 2; i++) {
      expect(await t.run((ctx) => recordAskAIVoice(ctx, SUBJECT, undefined, now + i * 2_000, "dictation-one"))).toBe(true)
      expect(await t.run((ctx) => recordAskAIVoice(ctx, SUBJECT, 1.8, now + i * 2_000 + 1_900))).toBe(true)
    }
    // Separate dictations still count one each.
    const many = []
    for (let i = 0; i < GUARD.voiceBurstRecordings; i++) many.push(await t.run((ctx) => recordAskAIVoice(ctx, "ask-guest:many", undefined, now + i * 1_000, `dictation-${i}a`)))
    expect(many.indexOf(false)).toBe(GUARD.voiceBurstRecordings - 1)
    const spoken = (GUARD.voiceWindowMs / 1_000) * GUARD.voiceSpeechPerWindow
    expect(await t.run((ctx) => recordAskAIVoice(ctx, "ask-guest:speech", undefined, now, "dictation-two"))).toBe(true)
    expect(await t.run((ctx) => recordAskAIVoice(ctx, "ask-guest:speech", spoken + 1, now + 1))).toBe(false)
  })

  test("one dictation id covers its phrases for 10 minutes from the first, then counts as another recording", async () => {
    const t = voiceTest()
    const now = Date.now()
    const record = (at: number, session: string) => t.run((ctx) => recordAskAIVoice(ctx, "ask-guest:kept-id", undefined, at, session))
    // One id kept for 11 minutes: from minute 10 its phrases are a second recording.
    for (let at = now; at <= now + 11 * 60_000; at += 10_000) expect(await record(at, "dictation-kept")).toBe(true)
    const others = []
    for (let i = 0; i < GUARD.voiceBurstRecordings - 3; i++) others.push(await record(now + 11 * 60_000 + i + 1, `dictation-other-${i}`))
    expect(others.every(Boolean)).toBe(true)
    // The kept id's two recordings and the others are one short of the burst rule: one more dictation reaches it.
    expect(await record(now + 11 * 60_000 + 100, "dictation-last")).toBe(false)
  })

  test("a dictation's phrases through the server never pause", async () => {
    process.env.OPENAI_API_KEY = "test"
    const send = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ text: "hello", usage: { seconds: 2 } }))
    const owner = voiceTest().withIdentity({ subject: SUBJECT })
    for (let i = 0; i < GUARD.voiceBurstRecordings + 5; i++) expect(await owner.action(api.askAIVoice.transcribe, { ...AUDIO, session: "dictation-one" })).toEqual({ text: "hello" })
    expect(send).toHaveBeenCalledTimes(GUARD.voiceBurstRecordings + 5)
  })

  test("a phrase goes with the dictation's earlier text, and comes back with Avana's names and no echo of it", async () => {
    process.env.OPENAI_API_KEY = "test"
    const replies = ["right now?", "What is the borrow rate for USDC?", "Que rapporte le GHO dans Ambrello ?"]
    const prompts: string[] = []
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      prompts.push(String((init?.body as FormData).get("prompt")))
      return Response.json({ text: replies.shift(), usage: { seconds: 2 } })
    })
    const owner = voiceTest().withIdentity({ subject: "ask-guest:sentence" })
    const before = "What is the borrow rate for USDC?"
    expect(await owner.action(api.askAIVoice.transcribe, { ...AUDIO, session: "dictation-sentence", before })).toEqual({ text: "right now?" })
    expect(prompts[0]!.endsWith(`\n\n${before}`)).toBe(true)
    expect(prompts[0]).toContain("Words that may come up")
    // The model wrote the earlier text back: nothing was said.
    expect(await owner.action(api.askAIVoice.transcribe, { ...AUDIO, session: "dictation-sentence", before })).toEqual({ text: "" })
    // A long one is cut to its end; none at all leaves the vocabulary alone.
    const long = `${"x".repeat(5_000)} tail words`
    expect(await owner.action(api.askAIVoice.transcribe, { ...AUDIO, session: "dictation-sentence", before: long })).toEqual({ text: "Que rapporte le GHO dans Umbrella ?" })
    expect(prompts[1]!.endsWith(before)).toBe(true)
    expect(prompts[2]!.length).toBeLessThanOrEqual(VOICE_VOCABULARY.length + 2 + MAX_VOICE_BEFORE)
    expect(prompts[2]!.endsWith("tail words")).toBe(true)
  })

  test("a paused script's next recording is never sent to OpenAI", async () => {
    process.env.OPENAI_API_KEY = "test"
    const send = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ text: "hello", usage: { seconds: 2 } }))
    const owner = voiceTest().withIdentity({ subject: SUBJECT })
    const answers = []
    for (let i = 0; i < GUARD.voiceBurstRecordings + 3; i++) answers.push(await owner.action(api.askAIVoice.transcribe, AUDIO))
    expect(answers[0]).toEqual({ text: "hello" })
    expect(send).toHaveBeenCalledTimes(GUARD.voiceBurstRecordings - 1)
    expect(answers[GUARD.voiceBurstRecordings - 1]).toEqual({ error: ASK_AI_PAUSED_MESSAGE })
  })

  test("recordings sent at once with one dictation id count their speech before any is heard", async () => {
    const t = voiceTest()
    const now = Date.now()
    const each = estimatedSeconds(MAX_VOICE_BASE64)
    const budget = (GUARD.voiceWindowMs / 1_000) * GUARD.voiceSpeechPerWindow
    const answers = []
    for (let i = 0; i < Math.ceil(budget / each) + 2; i++)
      answers.push(await t.run((ctx) => recordAskAIVoice(ctx, "ask-guest:parallel", undefined, now + i, "dictation-same", { id: `estimate-${i}`, seconds: each })))
    expect(answers.indexOf(false)).toBe(Math.floor(budget / each))
  })

  test("a recording's heard length replaces its estimate", async () => {
    const t = voiceTest()
    const now = Date.now()
    const budget = (GUARD.voiceWindowMs / 1_000) * GUARD.voiceSpeechPerWindow
    expect(await t.run((ctx) => recordAskAIVoice(ctx, "ask-guest:fixed", undefined, now, "dictation-fix", { id: "estimate-one", seconds: budget }))).toBe(true)
    // Heard as 10 seconds: the estimate is gone, so the next recording has room.
    expect(await t.run((ctx) => recordAskAIVoice(ctx, "ask-guest:fixed", 10, now + 1, undefined, { id: "estimate-one", seconds: budget }))).toBe(true)
    expect(await t.run((ctx) => recordAskAIVoice(ctx, "ask-guest:fixed", undefined, now + 2, "dictation-fix", { id: "estimate-two", seconds: 30 }))).toBe(true)
  })

  test("the size estimate never counts more than a person said", () => {
    // A minute of speech at a browser's usual 32 kbit/s is about 240 KB.
    expect(estimatedSeconds(Math.ceil((240_000 * 4) / 3))).toBeLessThanOrEqual(60)
    expect(estimatedSeconds(0)).toBe(0)
    expect(estimatedSeconds(MAX_VOICE_BASE64)).toBeGreaterThan(0)
  })

  test("reads how long a recording was from either kind of bill", () => {
    expect(spokenSeconds({ seconds: 12 })).toBe(12)
    expect(spokenSeconds({ input_token_details: { audio_tokens: 200 } })).toBe(10)
    for (const none of [undefined, null, {}, { seconds: -1 }, { seconds: Number.NaN }]) expect(spokenSeconds(none)).toBe(0)
  })
})
