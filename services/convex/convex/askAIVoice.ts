// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
"use node"
import crypto from "node:crypto"
import { v } from "convex/values"
import { internal } from "./_generated/api"
import { action } from "./_generated/server"
import { ASK_AI_PAUSED_MESSAGE } from "./lib/askAI/botGuard"
import { speechParts, spokenAnswer } from "./lib/askAI/speech"
import { heardText, precedingText } from "./lib/askAI/voiceWords"

/** Compressed speech. The browser shows its own words live; this writes the final ones, or all where it has none. */
export const MAX_VOICE_BASE64 = 1_400_000

export const VOICE_VOCABULARY =
  "A question to Avana, a DeFi app: \"Deposit 100 USDC in Earn\", \"Emprunte 100 GHO\", \"What does Avana Earn pay?\". Words that may come up: Avana, Earn, Borrow, Leverage, Aave, GHO, stkGHO, USDC, USDT, USDe, USDS, DAI, ETH, WETH, wstETH, rETH, cbETH, WBTC, cbBTC, tBTC, UNI, LINK, Uniswap, Umbrella, Sepolia, Sandbox, LP, LTV, APY, APR, health factor, pledge, loop, deleverage, liquidation, unstake, cooldown. The same words in other languages: 清算, 清算リスク, ヘルスファクター, 担保, 借入, 健康因子, 抵押, 借款, 청산, 담보, تصفية, عامل الصحة, ضمان, اقتراض, likuidasi, jaminan, pinjaman, liquidación, préstamo, Liquidation, Kredit."

/** OpenAI does not state how many tokens a second makes, so this takes twice the known ten: too short an estimate never pauses a person. */
export function spokenSeconds(usage: unknown): number {
  const u = usage as { seconds?: unknown; input_token_details?: { audio_tokens?: unknown } } | null | undefined
  const tokens = u?.input_token_details?.audio_tokens
  const seconds = typeof u?.seconds === "number" ? u.seconds : typeof tokens === "number" ? tokens / 20 : 0
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 0
}

/** Speech in a recording, from its size alone: at 128 kbit/s, more than browsers record speech at, so it never counts more than was said. */
export function estimatedSeconds(base64Length: number): number {
  const bytes = (Math.max(0, base64Length) * 3) / 4
  return Math.floor(bytes / 16_000)
}

/** The prompt for one phrase: the vocabulary, then the dictation's text so far, so the model goes on its sentence. */
export function voicePrompt(preceding: string): string {
  return preceding ? `${VOICE_VOCABULARY}\n\n${preceding}` : VOICE_VOCABULARY
}

/** The model's reply as it goes in the box: nothing when it wrote the prompt back, else without the earlier text and with Avana's names in the app's case. */
export function voiceReply(reply: string, preceding: string): string {
  const text = reply.trim()
  return text.includes("Words that may come up") ? "" : heardText(text, preceding)
}

export const transcribe = action({
  // `session`: one dictation's id, the same for each of its phrases (they count as one recording).
  // `before`: the end of the text this dictation already wrote (only its last MAX_VOICE_BEFORE characters are used).
  // `whole`: the whole dictation `session` sent again at its stop, so no pause splits a sentence; its parts' speech is not counted twice.
  args: { audioBase64: v.string(), mimeType: v.string(), session: v.optional(v.string()), before: v.optional(v.string()), whole: v.optional(v.boolean()) },
  handler: async (ctx, { audioBase64, mimeType, session, before, whole }): Promise<{ text: string } | { error: string }> => {
    // The session a message needs (askAI.voiceSession): signed in, or Ask AI's guest session (Sandbox and visitors without a wallet); a signed-out wallet's token or a paused session is refused, so it is never free transcription.
    const identity = await ctx.auth.getUserIdentity()
    if (!identity || !(await ctx.runQuery(internal.askAI.voiceSession, {})).ok) return { error: "Sign in to use voice." }
    if (audioBase64.length > MAX_VOICE_BASE64) return { error: "That recording is too long." }
    if (!/^audio\/[a-z0-9.+-]+(;.*)?$/i.test(mimeType)) return { error: "Unsupported audio." }
    // No daily or app-wide voice cap: only the 50 messages a day limit Ask AI.
    const key = process.env.OPENAI_API_KEY
    if (!key) return { error: "Voice is not set up on this server." }
    // Bot-speed recordings pause Ask AI (lib/askAI/botGuard.ts), as bot-speed messages do. Its speech counts now, from its size, and is corrected once heard.
    const estimate = { id: crypto.randomUUID().replace(/-/g, ""), seconds: estimatedSeconds(audioBase64.length) }
    if (!(await ctx.runMutation(internal.askAI.recordVoice, { ...(session ? { session } : {}), estimate, ...(session && whole ? { whole } : {}) })).ok) return { error: ASK_AI_PAUSED_MESSAGE }
    const form = new FormData()
    const ext = mimeType.includes("mp4") ? "mp4" : mimeType.includes("ogg") ? "ogg" : "webm"
    form.append("file", new Blob([Buffer.from(audioBase64, "base64")], { type: mimeType }), `speech.${ext}`)
    form.append("model", "gpt-transcribe")
    const preceding = precedingText(before)
    form.append("prompt", voicePrompt(preceding))
    const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: form,
    })
    if (!response.ok) return { error: "Could not hear that. Try again." }
    const body = (await response.json()) as { text?: unknown; usage?: unknown }
    const seconds = spokenSeconds(body.usage)
    if (seconds) await ctx.runMutation(internal.askAI.recordVoice, { seconds, estimate })
    return { text: typeof body.text === "string" ? voiceReply(body.text, preceding) : "" }
  },
})

/**
 * Read aloud: one part of an answer in the caller's own chat, as speech (base64 mp3). Only a real answer is read, never
 * text sent from the page, so it is never free text-to-speech. No cap: only the 50 messages a day limit Ask AI.
 */
export const speak = action({
  args: { threadId: v.string(), messageId: v.string(), part: v.optional(v.number()) },
  handler: async (ctx, { threadId, messageId, part }): Promise<{ audioBase64: string; parts: number } | { error: string }> => {
    const identity = await ctx.auth.getUserIdentity()
    if (!identity || !(await ctx.runQuery(internal.askAI.voiceSession, {})).ok) return { error: "Sign in to use voice." }
    const key = process.env.OPENAI_API_KEY
    if (!key) return { error: "Voice is not set up on this server." }
    const text = await ctx.runQuery(internal.askAI.answerTextForSpeech, { threadId, messageId })
    if (!text) return { error: "That answer can't be read aloud." }
    const parts = speechParts(spokenAnswer(text))
    const index = Math.max(0, Math.min(parts.length - 1, Math.floor(part ?? 0)))
    const input = parts[index]
    if (!input) return { error: "That answer can't be read aloud." }
    const response = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: process.env.ASK_AI_SPEECH_MODEL?.trim() || "gpt-4o-mini-tts", voice: "alloy", input, response_format: "mp3" }),
    })
    if (!response.ok) return { error: "Could not read that aloud. Try again." }
    return { audioBase64: Buffer.from(await response.arrayBuffer()).toString("base64"), parts: parts.length }
  },
})
