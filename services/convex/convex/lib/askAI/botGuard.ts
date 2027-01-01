// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { ConvexError } from "convex/values"
import type { Doc } from "../../_generated/dataModel"
import type { MutationCtx, QueryCtx } from "../../_generated/server"
import { hmacHex } from "../keeperHealth"
import { ASK_AI_CONFIG } from "./config"

/** Ask AI's bot guard. */
const GUARD = ASK_AI_CONFIG.limits.botGuard
const GUEST_PREFIX = "ask-guest:"
const KEEP_MS = Math.max(GUARD.burstWindowMs, GUARD.repeatWindowMs)
/** Bounds a row: past 60 recent messages either rule has long tripped. */
const MAX_RECENT = 60
/** The same for recordings: each phrase leaves two entries, and a dictation's phrases (at least 1.5 s each) fill 10 minutes with fewer than 1,000. */
const MAX_VOICE_RECENT = 1_000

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

export async function askAIPausedUntil(ctx: QueryCtx | MutationCtx, subject: string, now = Date.now()) {
  const own = await guardRow(ctx, subjectKey(subject))
  return own?.pausedUntil && own.pausedUntil > now ? own.pausedUntil : null
}

/** Refuses a message from a paused sender with ASK_AI_PAUSED and the time the pause ends. */
export async function assertAskAINotPaused(ctx: MutationCtx, subject: string, now = Date.now()) {
  const until = await askAIPausedUntil(ctx, subject, now)
  if (until) throw pausedError(until)
}

function textHash(text: string): string {
  let hash = 0x811c9dc5
  for (const char of text.toLowerCase().replace(/\s+/g, " ").trim()) {
    hash ^= char.codePointAt(0)!
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16)
}

type Trip = "burst" | "repeat" | "voice"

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

async function pauseSender(ctx: MutationCtx, subject: string, reason: Trip, now: number) {
  const own = await guardRow(ctx, subjectKey(subject))
  await pause(ctx, subjectKey(subject), own, own?.recent ?? [], reason, now)
}

/** One dictation's id, sent with each of its phrases: they count as one recording. */
export const VOICE_SESSION = /^[A-Za-z0-9_-]{8,64}$/
/** How long after its first phrase one dictation id still covers phrases: an id kept longer starts another recording. */
const DICTATION_MS = 10 * 60 * 1_000

/** The recording a phrase of dictation `session` belongs to: the one its id opened in the last 10 minutes, else a new one. */
function dictationOf(kept: Doc<"askAIBotGuard">["recent"], session: string, now: number): string {
  const prefix = `${session}@`
  const open = kept.find(
    (event) => event.seconds === undefined && event.text?.startsWith(prefix) && now - Number(event.text.slice(prefix.length)) < DICTATION_MS,
  )
  return open?.text ?? `${prefix}${now}`
}

/**
 * Voice has no cap; a sender whose recordings arrive faster than a person speaks gets the same pause as bot-speed
 * messages. The phrases of one dictation (`session`) are one recording; the speech-time rule still counts all of them.
 */
export async function recordAskAIVoice(
  ctx: MutationCtx,
  subject: string,
  seconds?: number,
  now = Date.now(),
  session?: string,
  estimate?: { id: string; seconds: number },
  /** The whole dictation sent again at its stop: only speech its own parts have not counted yet counts. */
  whole = false,
): Promise<boolean> {
  if (await askAIPausedUntil(ctx, subject, now)) return false
  const key = `v:${subject}`
  const row = await guardRow(ctx, key)
  const kept = (row?.recent ?? []).filter((event) => event.at > now - GUARD.voiceWindowMs)
  const dictation = session && VOICE_SESSION.test(session) ? dictationOf(kept, session, now) : undefined
  const estimateId = estimate && VOICE_SESSION.test(estimate.id) ? `e:${estimate.id}` : undefined
  // A part's estimate carries its dictation ("e:id|dictation"), the whole recording's ends in "|w": the whole counts only the speech beyond its parts'.
  const estimateText = estimateId && (dictation ? `${estimateId}|${dictation}${whole ? "|w" : ""}` : estimateId)
  const partsCounted = (tag: string) =>
    kept.reduce((sum, event) => sum + (event.text?.startsWith("e:") && event.text.endsWith(`|${tag}`) ? (event.seconds ?? 0) : 0), 0)
  const beyondParts = (text: string | undefined, spokenSeconds: number) => {
    const tag = text?.endsWith("|w") ? text.slice(text.indexOf("|") + 1, -2) : undefined
    return tag ? Math.max(0, spokenSeconds - partsCounted(tag)) : spokenSeconds
  }
  // A recording's speech counts from the moment it is sent (an estimate from its size), so recordings sent all at once cannot pass before any is counted; its heard length replaces the estimate after.
  const estimated = seconds !== undefined && estimateId ? kept.findIndex((event) => event.text === estimateId || event.text?.startsWith(`${estimateId}|`)) : -1
  const estimatedSeconds = estimateText && estimate ? beyondParts(estimateText, estimate.seconds) : 0
  const recent = (
    estimated >= 0
      ? kept.map((event, index) => (index === estimated ? { ...event, seconds: beyondParts(event.text, seconds!) } : event))
      : seconds === undefined
        ? [
            ...kept,
            { at: now, ...(dictation ? { text: dictation } : {}) },
            ...(estimateText && (estimatedSeconds > 0 || whole) ? [{ at: now, seconds: estimatedSeconds, text: estimateText }] : []),
          ]
        : [...kept, { at: now, seconds }]
  ).slice(-MAX_VOICE_RECENT)
  const sent = new Set(
    recent.flatMap((event, index) => (event.seconds === undefined && event.at > now - GUARD.burstWindowMs ? [event.text ?? `#${index}`] : [])),
  ).size
  const spoken = recent.reduce((sum, event) => sum + (event.seconds ?? 0), 0)
  if (row) await ctx.db.patch(row._id, { recent, updatedAt: now })
  else await ctx.db.insert("askAIBotGuard", { key, recent, updatedAt: now })
  if (sent < GUARD.voiceBurstRecordings && spoken * 1_000 <= GUARD.voiceWindowMs * GUARD.voiceSpeechPerWindow) return true
  await pauseSender(ctx, subject, "voice", now)
  return false
}

/** Counts one message a sender got through with (call once every other check passed) and pauses Ask AI for a sender that just crossed a rule. The message that crosses a rule still goes; the pause refuses the next ones. */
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
