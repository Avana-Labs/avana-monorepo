// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
"use node"
import { v } from "convex/values"
import { action } from "./_generated/server"

/** Up to ~30 s of compressed speech; the browser's own speech recognition is used first, this is the fallback. */
export const MAX_VOICE_BASE64 = 1_400_000

/** Speech to text for Ask AI's mic when the browser has no speech recognition. Text only; nothing is stored. */
export const transcribe = action({
  args: { audioBase64: v.string(), mimeType: v.string() },
  handler: async (ctx, { audioBase64, mimeType }): Promise<{ text: string } | { error: string }> => {
    if (!(await ctx.auth.getUserIdentity())) return { error: "Sign in to use voice." }
    if (audioBase64.length > MAX_VOICE_BASE64) return { error: "That recording is too long." }
    if (!/^audio\/[a-z0-9.+-]+(;.*)?$/i.test(mimeType)) return { error: "Unsupported audio." }
    const key = process.env.OPENAI_API_KEY
    if (!key) return { error: "Voice is not set up on this server." }
    const form = new FormData()
    const ext = mimeType.includes("mp4") ? "mp4" : mimeType.includes("ogg") ? "ogg" : "webm"
    form.append("file", new Blob([Buffer.from(audioBase64, "base64")], { type: mimeType }), `speech.${ext}`)
    form.append("model", "gpt-4o-mini-transcribe")
    const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: form,
    })
    if (!response.ok) return { error: "Could not hear that. Try again." }
    const body = (await response.json()) as { text?: unknown }
    return { text: typeof body.text === "string" ? body.text.slice(0, 2000) : "" }
  },
})
