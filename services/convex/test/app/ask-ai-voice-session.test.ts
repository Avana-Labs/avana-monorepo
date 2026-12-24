// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { api } from "../../convex/_generated/api"
import schema from "../../convex/schema"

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
