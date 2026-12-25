// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { ConvexError } from "convex/values"
import type { Doc } from "../../_generated/dataModel"
import type { MutationCtx, QueryCtx } from "../../_generated/server"
import { hmacHex } from "../keeperHealth"
import { ASK_AI_CONFIG } from "./config"

/**
 * Ask AI's bot guard. A sender acting faster than a person can (`ASK_AI_CONFIG.limits.botGuard`: 15 messages inside
 * 2 minutes, or the same words 5 times inside 10 minutes) gets a 3-hour pause on Ask AI alone; Earn, Borrow, Loop,
 * Swap and the Portfolio never read it. There is no puzzle and no cap on people: a normal pace never trips it.
 *
 * Only a sender's own pace pauses it, and only that sender: one guest session or one wallet. Nothing is counted or
 * paused by network or by device, because an office or a carrier puts hundreds of people behind one address, on the
 * same browser: each of them is counted alone, and a neighbour who trips a rule pauses nobody else.
 */
const GUARD = ASK_AI_CONFIG.limits.botGuard
const GUEST_PREFIX = "ask-guest:"
const KEEP_MS = Math.max(GUARD.burstWindowMs, GUARD.repeatWindowMs)
/** Bounds a row: past 60 recent messages either rule has long tripped. */
const MAX_RECENT = 60
/** The same for recordings: each leaves two entries, and 20 inside 2 minutes already pause. */
const MAX_VOICE_RECENT = 220

export const ASK_AI_PAUSED_MESSAGE =
  "Ask AI is paused for this session because of unusually fast activity. Everything else in Avana works as normal."

export type AskAIPausedError = ConvexError<{ code: "ASK_AI_PAUSED"; message: string; pausedUntil: number }>

function pausedError(pausedUntil: number): AskAIPausedError {
  return new ConvexError({ code: "ASK_AI_PAUSED" as const, message: ASK_AI_PAUSED_MESSAGE, pausedUntil })
}

const subjectKey = (subject: string) => `s:${subject}`

/** The salted hash a guest network is filed under; the salt is the server-only mint secret. */
export async function networkHashOf(ip: string, salt: string): Promise<string> {
  return (await hmacHex(salt, `ask-ai-network:${ip}`)).slice(0, 32)
}

/** Files a new guest session under its network's salted hash, as a record only; the first mint of a session wins. */
export async function recordGuestOrigin(
  ctx: MutationCtx,
  guestSubject: string,
  networkHash: string,
  now = Date.now(),
) {
  if (!guestSubject.startsWith(GUEST_PREFIX) || guestSubject.length > 200) return
  const existing = await ctx.db
    .query("askAIGuestOrigins")
    .withIndex("by_guest", (q) => q.eq("guestSubject", guestSubject))
    .first()
  if (!existing) await ctx.db.insert("askAIGuestOrigins", { guestSubject, networkHash, mintedAt: now })
}

async function guardRow(ctx: QueryCtx | MutationCtx, key: string) {
  return await ctx.db
    .query("askAIBotGuard")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique()
}

/** When this sender's Ask AI pause ends, or null when it is not paused. */
export async function askAIPausedUntil(ctx: QueryCtx | MutationCtx, subject: string, now = Date.now()) {
  const own = await guardRow(ctx, subjectKey(subject))
  return own?.pausedUntil && own.pausedUntil > now ? own.pausedUntil : null
}

/** Refuses a message from a paused sender with ASK_AI_PAUSED and the time the pause ends. */
export async function assertAskAINotPaused(ctx: MutationCtx, subject: string, now = Date.now()) {
  const until = await askAIPausedUntil(ctx, subject, now)
  if (until) throw pausedError(until)
}

/** FNV-1a of the message's words, case and spacing ignored: enough to spot the same text sent again. */
function textHash(text: string): string {
  let hash = 0x811c9dc5
  for (const char of text.toLowerCase().replace(/\s+/g, " ").trim()) {
    hash ^= char.codePointAt(0)!
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16)
}

type Trip = "burst" | "repeat" | "voice" | "stops"

async function pause(
  ctx: MutationCtx,
  key: string,
  row: Doc<"askAIBotGuard"> | null,
  recent: Doc<"askAIBotGuard">["recent"],
  reason: Trip,
  now: number,
) {
  const patch = {
    recent,
    pausedUntil: now + GUARD.pauseMs,
    pausedAt: now,
    pauseReason: reason,
    updatedAt: now,
  }
  if (row) await ctx.db.patch(row._id, patch)
  else await ctx.db.insert("askAIBotGuard", { key, ...patch })
  console.warn(`[ask-ai-bot-guard] paused a sender for ${GUARD.pauseMs / 3_600_000} h: ${reason}`)
}

/** Pauses a sender: that session or wallet, nobody else. */
async function pauseSender(ctx: MutationCtx, subject: string, reason: Trip, now: number) {
  const own = await guardRow(ctx, subjectKey(subject))
  await pause(ctx, subjectKey(subject), own, own?.recent ?? [], reason, now)
}

/**
 * Counts one recording sent to be written down, before it is, and adds how long it was after (`seconds`). Voice has no
 * cap; a sender whose recordings arrive faster than a person speaks gets the same pause as bot-speed messages. True while the sender may go on.
 */
export async function recordAskAIVoice(ctx: MutationCtx, subject: string, seconds?: number, now = Date.now()): Promise<boolean> {
  if (await askAIPausedUntil(ctx, subject, now)) return false
  const key = `v:${subject}`
  const row = await guardRow(ctx, key)
  const kept = (row?.recent ?? []).filter((event) => event.at > now - GUARD.voiceWindowMs)
  const recent = [...kept, seconds === undefined ? { at: now } : { at: now, seconds }].slice(-MAX_VOICE_RECENT)
  const sent = recent.filter((event) => event.seconds === undefined && event.at > now - GUARD.burstWindowMs).length
  const spoken = recent.reduce((sum, event) => sum + (event.seconds ?? 0), 0)
  if (row) await ctx.db.patch(row._id, { recent, updatedAt: now })
  else await ctx.db.insert("askAIBotGuard", { key, recent, updatedAt: now })
  if (sent < GUARD.voiceBurstRecordings && spoken * 1_000 <= GUARD.voiceWindowMs * GUARD.voiceSpeechPerWindow) return true
  await pauseSender(ctx, subject, "voice", now)
  return false
}

/** Counts a Stop that gave its message back: a script that stops every answer never used up its day. No person does 20 an hour. */
export async function recordAskAIEarlyStop(ctx: MutationCtx, subject: string, now = Date.now()): Promise<void> {
  const key = `x:${subject}`
  const row = await guardRow(ctx, key)
  const recent = [...(row?.recent ?? []).filter((event) => event.at > now - GUARD.earlyStopWindowMs), { at: now }].slice(-GUARD.earlyStops)
  if (row) await ctx.db.patch(row._id, { recent, updatedAt: now })
  else await ctx.db.insert("askAIBotGuard", { key, recent, updatedAt: now })
  if (recent.length >= GUARD.earlyStops) await pauseSender(ctx, subject, "stops", now)
}

/**
 * Counts one message a sender got through with (call once every other check passed) and pauses Ask AI for a sender
 * that just crossed a rule. Nothing shared is written for a message at a normal pace: only the sender's own row. The message that crosses a rule still goes; the pause refuses the next ones.
 */
export async function recordAskAIMessage(
  ctx: MutationCtx,
  subject: string,
  message: { text: string; hasImages: boolean },
  now = Date.now(),
) {
  const key = subjectKey(subject)
  const row = await guardRow(ctx, key)
  const repeatable = !message.hasImages && message.text.trim().length >= GUARD.repeatMinCharacters
  const text = repeatable ? textHash(message.text) : undefined
  const recent = [...(row?.recent ?? []).filter((event) => event.at > now - KEEP_MS), { at: now, ...(text ? { text } : {}) }].slice(
    -MAX_RECENT,
  )
  const burst = recent.filter((event) => event.at > now - GUARD.burstWindowMs).length >= GUARD.burstMessages
  const repeat =
    text !== undefined &&
    recent.filter((event) => event.text === text && event.at > now - GUARD.repeatWindowMs).length >= GUARD.repeatMessages
  if (burst || repeat) await pause(ctx, key, row, recent, burst ? "burst" : "repeat", now)
  else if (row) await ctx.db.patch(row._id, { recent, updatedAt: now })
  else await ctx.db.insert("askAIBotGuard", { key, recent, updatedAt: now })
}
