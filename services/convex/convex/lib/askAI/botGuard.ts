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
 * Guests also carry the network they were minted from, as a salted hash of the IP (`recordGuestOrigin`). A guest's
 * pause pauses that network's NEW guest sessions too, so clearing the cookie does not reset it, while people already
 * using Ask AI from the same office or carrier IP keep going. Every guest from one network together sending 200
 * messages inside 2 minutes pauses all of that network's guest sessions.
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
const networkKey = (hash: string) => `n:${hash}`

/** The salted hash a guest network is filed under; the salt is the server-only mint secret. */
export async function networkHashOf(ip: string, salt: string): Promise<string> {
  return (await hmacHex(salt, `ask-ai-network:${ip}`)).slice(0, 32)
}

/**
 * The salted hash of the device a guest session was minted on: its network and its browser, without the version an
 * update changes. Clearing cookies, a private window or another browser language each keeps both, so the new session
 * shares the person's daily messages (guestDeviceKey). Never the network alone: people sharing one keep their own 50.
 */
export async function deviceHashOf(ip: string, userAgent: string, salt: string): Promise<string> {
  return (await hmacHex(salt, `ask-ai-device:${ip}\n${userAgent.slice(0, 500).replace(/(\d+)[\d._]*/g, "")}`)).slice(0, 32)
}

/** Files a new guest session under its network's hash (and its device's); the first mint of a session wins. */
export async function recordGuestOrigin(
  ctx: MutationCtx,
  guestSubject: string,
  networkHash: string,
  now = Date.now(),
  deviceHash?: string,
) {
  if (!guestSubject.startsWith(GUEST_PREFIX) || guestSubject.length > 200) return
  const existing = await ctx.db
    .query("askAIGuestOrigins")
    .withIndex("by_guest", (q) => q.eq("guestSubject", guestSubject))
    .first()
  if (!existing) await ctx.db.insert("askAIGuestOrigins", { guestSubject, networkHash, mintedAt: now, ...(deviceHash ? { deviceHash } : {}) })
}

/**
 * The second key a guest's 50 messages a day are counted under, beside the session: its device's (deviceHashOf). A
 * person who clears cookies gets a new session on the same device and so the same day's count, not a new 50. Null
 * for a wallet, and for a guest filed before devices were (only its session counts, as before).
 */
export async function guestDeviceKey(ctx: QueryCtx | MutationCtx, subject: string): Promise<string | null> {
  const origin = await guestOrigin(ctx, subject)
  return origin?.deviceHash ? `ask-guest-device:${origin.deviceHash}` : null
}

async function guardRow(ctx: QueryCtx | MutationCtx, key: string) {
  return await ctx.db
    .query("askAIBotGuard")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique()
}

async function guestOrigin(ctx: QueryCtx | MutationCtx, subject: string) {
  if (!subject.startsWith(GUEST_PREFIX)) return null
  return await ctx.db
    .query("askAIGuestOrigins")
    .withIndex("by_guest", (q) => q.eq("guestSubject", subject))
    .first()
}

/** When this sender's Ask AI pause ends, or null when it is not paused. */
export async function askAIPausedUntil(ctx: QueryCtx | MutationCtx, subject: string, now = Date.now()) {
  const own = await guardRow(ctx, subjectKey(subject))
  let until = own?.pausedUntil && own.pausedUntil > now ? own.pausedUntil : 0
  const origin = await guestOrigin(ctx, subject)
  if (origin) {
    const network = await guardRow(ctx, networkKey(origin.networkHash))
    if (
      network?.pausedUntil &&
      network.pausedUntil > now &&
      (network.pauseCoversMintsFrom ?? 0) <= origin.mintedAt
    )
      until = Math.max(until, network.pausedUntil)
  }
  return until || null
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

type Trip = "burst" | "repeat" | "network" | "voice" | "stops"

async function pause(
  ctx: MutationCtx,
  key: string,
  row: Doc<"askAIBotGuard"> | null,
  recent: Doc<"askAIBotGuard">["recent"],
  reason: Trip,
  now: number,
  coversMintsFrom?: number,
) {
  const stillPaused = Boolean(row?.pausedUntil && row.pausedUntil > now)
  const patch = {
    recent,
    pausedUntil: now + GUARD.pauseMs,
    pausedAt: now,
    pauseReason: reason,
    ...(coversMintsFrom !== undefined
      ? {
          // A network already paused for more of its guests keeps them paused.
          pauseCoversMintsFrom: stillPaused ? Math.min(row?.pauseCoversMintsFrom ?? 0, coversMintsFrom) : coversMintsFrom,
        }
      : {}),
    updatedAt: now,
  }
  if (row) await ctx.db.patch(row._id, patch)
  else await ctx.db.insert("askAIBotGuard", { key, ...patch })
  console.warn(`[ask-ai-bot-guard] paused ${key.startsWith("n:") ? "a guest network" : "a sender"} for ${GUARD.pauseMs / 3_600_000} h: ${reason}`)
}

/** Pauses a sender, and the guest sessions its network opens from now on. */
async function pauseSender(ctx: MutationCtx, subject: string, reason: Trip, now: number) {
  const own = await guardRow(ctx, subjectKey(subject))
  await pause(ctx, subjectKey(subject), own, own?.recent ?? [], reason, now)
  const origin = await guestOrigin(ctx, subject)
  if (!origin) return
  const network = await guardRow(ctx, networkKey(origin.networkHash))
  await pause(ctx, networkKey(origin.networkHash), network, network?.recent ?? [], reason, now, now)
}

/**
 * Counts one recording sent to be written down, before it is, and adds how long it was after (`seconds`). Voice has no
 * cap; a sender whose recordings arrive faster than a person speaks gets the same pause as bot-speed messages, and so
 * do its network's new guest sessions. True while the sender may go on.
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
 * or network that just crossed a rule. The message that crosses a rule still goes; the pause refuses the next ones.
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
  const origin = await guestOrigin(ctx, subject)
  if (burst || repeat) await pause(ctx, key, row, recent, burst ? "burst" : "repeat", now)
  else if (row) await ctx.db.patch(row._id, { recent, updatedAt: now })
  else await ctx.db.insert("askAIBotGuard", { key, recent, updatedAt: now })

  if (!origin) return
  const netKey = networkKey(origin.networkHash)
  const network = await guardRow(ctx, netKey)
  const netRecent = [...(network?.recent ?? []).filter((event) => event.at > now - GUARD.burstWindowMs), { at: now }].slice(
    -GUARD.networkBurstMessages,
  )
  if (netRecent.length >= GUARD.networkBurstMessages) await pause(ctx, netKey, network, netRecent, "network", now, 0)
  // The guest who tripped a rule: the network's guests minted from now on are paused with it.
  else if (burst || repeat) await pause(ctx, netKey, network, netRecent, burst ? "burst" : "repeat", now, now)
  else if (network) await ctx.db.patch(network._id, { recent: netRecent, updatedAt: now })
  else await ctx.db.insert("askAIBotGuard", { key: netKey, recent: netRecent, updatedAt: now })
}
