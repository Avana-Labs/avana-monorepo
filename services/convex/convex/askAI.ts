// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { providerRetryDelay, queueRetryDelay } from "./lib/askAI/queueBackoff"
import {
  abortStream,
  createThread,
  listMessages,
  listStreams,
  listUIMessages,
  saveMessage,
  syncStreams,
  updateThreadMetadata,
  vStreamArgs,
} from "@convex-dev/agent"
import { RateLimiter, calculateRateLimit, isRateLimitError } from "@convex-dev/rate-limiter"
import { paginationOptsValidator } from "convex/server"
import { ConvexError, v, type GenericId, type Infer } from "convex/values"
import { components, internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import { internalMutation, internalQuery, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server"
import { ASK_AI_CONFIG, ASK_AI_IMAGE_LIMITS, baseContentType, isAskAIFileType, isAskAIImageType } from "./lib/askAI/config"
import { assertPageMarketsBounds, assertSandboxSnapshotBounds, knownTimeZone, pageMarketsValidator, sandboxSnapshotValidator } from "./lib/askAI/sandboxSnapshot"
import { priceChartWidgetValidator } from "./lib/askAI/widgets"
import { titleFromPrompt } from "./lib/askAI/threadTitle"
import { nextProposalOutcome, type ProposalOutcome } from "./lib/askAI/cardPolicy"
import { getAuthedWallet, getSessionIdentity, getSessionWallet } from "./walletAuth"
import { consumeWriteBudget } from "./writeRateLimit"
import { askAiModelValidator, askAiSettingsFor } from "./lib/preferences"
import { recordTurnOutcome } from "./askAITelemetry"
import { codedError } from "./codedError"
import { hmacHex } from "./lib/keeperHealth"
import { claimGuestShares, stopSharesOf } from "./lib/askAI/chatShares"
import {
  assertAskAINotPaused,
  askAIPausedUntil,
  recordAskAIEarlyStop,
  recordAskAIVoice,
  networkHashOf,
  recordAskAIMessage,
  recordGuestOrigin,
} from "./lib/askAI/botGuard"
import { countGlobalAskAITokens } from "./lib/askAI/globalTokenAlarm"
import { jobHasTakers, releaseGenerationSlot, shardsInUse, takeGenerationSlot, takeNextTurn, tidyShard } from "./lib/askAI/generationSlots"
import { saveTurnSnapshot, turnSnapshot } from "./lib/askAI/turnSnapshot"
import { withoutProviderData } from "./lib/askAI/providerData"
import { normalizeWallet, tryNormalizeWallet } from "./lib/wallet"

type AskAICtx = QueryCtx | MutationCtx

/**
 * The per-person daily message limiter's name (renamed from perSubjectDaily when the day went 20 → 50 on 22 Dec 2026,
 * so that day's counts started at 50 at once: a fixed window keeps the count it stored).
 */
const MESSAGES_DAILY = "messagesDaily"

/**
 * Ask AI's one limit: 50 messages a day per person (a guest session or a wallet). Once they are used the person still
 * reads every chat and sends again after the reset. Nothing else refuses a message: no app-wide, per-IP, per-chat, voice, spacing or token cap.
 * Only the bot guard (lib/askAI/botGuard.ts) pauses bot-speed use, and the day's tokens are counted for an alarm only
 * (lib/askAI/globalTokenAlarm.ts).
 */
const askAIRateLimiter = new RateLimiter(components.rateLimiter, {
  [MESSAGES_DAILY]: {
    kind: "fixed window",
    rate: ASK_AI_CONFIG.limits.messagesPerDay,
    period: 24 * 60 * 60 * 1_000,
    // Windows start at 00:00 UTC: with no start the limiter picks a random one for a new key, so the quota's
    // "Resets at" moved after the first message.
    start: 0,
  },
})

/**
 * Generates a one-time upload URL for a file a question will carry (an image, a PDF, a document, a spreadsheet, text or
 * code: lib/askAI/config.ts ASK_AI_FILE_TYPES). No count limit; each file is checked when the question is sent (50 MB
 * a file and a message), and an upload that is not one Ask AI takes is swept (sweepStrayUploads).
 */
export const generateImageUploadUrl = mutation({
  args: {},
  handler: async (ctx): Promise<string> => {
    await requireWritingOwner(ctx)
    return await ctx.storage.generateUploadUrl()
  },
})

/** The words a refused file gets: the webapp's own (ask-ai-attachments.tsx ASK_AI_IMAGE_ERRORS), translated there. */
const FILE_TYPE_REFUSED = "File type not supported"
const FILE_TOO_LARGE = "Files up to 50 MB each"
const MESSAGE_FILES_TOO_LARGE = "Up to 50 MB of files per message"
/** A file's name as the chat shows it: a read bound only, never a refusal. */
const FILE_NAME_MAX_CHARACTERS = 200

/**
 * Checks the files a question carries (any number): each an upload of a type Ask AI takes (ASK_AI_FILE_TYPES), at
 * most 50 MB, all of them 50 MB at most together (OpenAI's limits), and not claimed by another asker. Returns each
 * one's type, size and name for its `askAIImages` row.
 */
async function checkTurnImages(
  ctx: MutationCtx,
  ownerSubject: string,
  ids: readonly Id<"_storage">[],
  names: readonly string[] = [],
) {
  const nameOf = new Map<Id<"_storage">, string>()
  ids.forEach((id, index) => {
    const name = names[index]?.trim()
    if (name && !nameOf.has(id)) nameOf.set(id, name.slice(0, FILE_NAME_MAX_CHARACTERS))
  })
  const unique = [...new Set(ids)]
  const checked: Array<{ storageId: Id<"_storage">; contentType: string; size: number; claimed: boolean; name?: string }> = []
  let total = 0
  for (const storageId of unique) {
    const file = await ctx.db.system.get(storageId)
    const contentType = baseContentType(file?.contentType)
    if (!file) throw askAIError("ASK_AI_GENERATION_FAILED", "That file is no longer available. Attach it again.")
    if (!isAskAIFileType(contentType)) throw askAIError("ASK_AI_ATTACHMENT_REFUSED", FILE_TYPE_REFUSED)
    if (file.size > ASK_AI_IMAGE_LIMITS.maxBytes) throw askAIError("ASK_AI_ATTACHMENT_REFUSED", FILE_TOO_LARGE)
    total += file.size
    if (total > ASK_AI_IMAGE_LIMITS.maxMessageBytes) throw askAIError("ASK_AI_ATTACHMENT_REFUSED", MESSAGE_FILES_TOO_LARGE)
    const claim = await ctx.db.query("askAIImages").withIndex("by_storage", (q) => q.eq("storageId", storageId)).first()
    if (claim && claim.ownerSubject !== ownerSubject)
      throw askAIError("ASK_AI_GENERATION_FAILED", "That file is no longer available. Attach it again.")
    const name = nameOf.get(storageId)
    checked.push({ storageId, contentType, size: file.size, claimed: Boolean(claim), ...(name ? { name } : {}) })
  }
  return checked
}

/** The question saved for files sent without words: about "this image" when every one is an image. */
async function defaultFilesPrompt(ctx: MutationCtx, ids: readonly Id<"_storage">[]) {
  for (const id of ids) {
    const file = await ctx.db.system.get(id)
    if (file && !isAskAIImageType(baseContentType(file.contentType))) return ASK_AI_IMAGE_LIMITS.defaultFilePrompt
  }
  return ASK_AI_IMAGE_LIMITS.defaultPrompt
}

/** How far back each hourly sweep looks (crons.ts runs it every hour, so each upload is seen about three times). */
const STRAY_UPLOAD_WINDOW_MS = 3 * 60 * 60 * 1_000
/** Uploads one sweep run reads; a full page schedules the next run from where it stopped. */
const STRAY_UPLOAD_PAGE = 200

/**
 * Deletes uploads that bypassed the app and that Ask AI would never take: a file of a type not on ASK_AI_FILE_TYPES,
 * or over 50 MB, that no question claimed (no `askAIImages` row). An allowed file is never deleted, sent or not, and
 * neither is any file a question carries (records are kept). Ask AI is the app's only user of
 * file storage; the agent component keeps its own files apart.
 */
export const sweepStrayUploads = internalMutation({
  args: { after: v.optional(v.number()) },
  handler: async (ctx, { after }) => {
    const from = after ?? Date.now() - STRAY_UPLOAD_WINDOW_MS
    const page = await ctx.db.system
      .query("_storage")
      .withIndex("by_creation_time", (q) => q.gt("_creationTime", from))
      .take(STRAY_UPLOAD_PAGE)
    let deleted = 0
    for (const file of page) {
      if (isAskAIFileType(file.contentType) && file.size <= ASK_AI_IMAGE_LIMITS.maxBytes) continue
      const claim = await ctx.db.query("askAIImages").withIndex("by_storage", (q) => q.eq("storageId", file._id)).first()
      if (claim) continue
      await ctx.storage.delete(file._id)
      deleted += 1
    }
    const last = page.at(-1)
    if (page.length === STRAY_UPLOAD_PAGE && last)
      await ctx.scheduler.runAfter(0, internal.askAI.sweepStrayUploads, { after: last._creationTime })
    return { scanned: page.length, deleted }
  },
})

/** The files sent in a chat, by the user message they came with; a URL is null once the file was deleted. */
export const messageImages = query({
  args: { threadId: v.string() },
  handler: async (ctx, { threadId }) => {
    await requireOwnedThread(ctx, threadId)
    const rows = await ctx.db.query("askAIImages").withIndex("by_thread", (q) => q.eq("threadId", threadId)).collect()
    const byMessage = new Map<
      string,
      Array<{ storageId: Id<"_storage">; url: string | null; contentType: string; name?: string }>
    >()
    for (const row of rows) {
      const images = byMessage.get(row.promptMessageId) ?? []
      images.push({
        storageId: row.storageId,
        url: await ctx.storage.getUrl(row.storageId),
        contentType: row.contentType,
        ...(row.name ? { name: row.name } : {}),
      })
      byMessage.set(row.promptMessageId, images)
    }
    return [...byMessage].map(([promptMessageId, images]) => ({ promptMessageId, images }))
  },
})

// User-facing throws MUST be ConvexError: the friendly message then survives Convex's
// production error redaction and the client renders error.data.message.
// ASK_AI_PAUSED (lib/askAI/botGuard.ts) carries `pausedUntil` too.
// ASK_AI_ATTACHMENT_REFUSED: a file of a type Ask AI does not take, or over 50 MB (alone or with the message's others).
type AskAIErrorCode = "ASK_AI_GENERATION_FAILED" | "ASK_AI_RATE_LIMITED" | "ASK_AI_UNAVAILABLE" | "ASK_AI_ATTACHMENT_REFUSED"

/**
 * How long a running turn may go without a sign of life (touchRunningTurn) before it is failed. Counted from its last
 * one, not from the claim: a long answer still streaming at 90 s was failed mid-word and its reply deleted ("The
 * response stopped" on a long quoted question).
 */
export const ASK_AI_RUNNING_TIMEOUT_MS = 90_000
/** Read bounds only (how many saved rows one query returns), never a limit on what a person sends. */
const MESSAGE_PARTS_READ_LIMIT = 500
const MAX_FAILED_TURNS_IN_QUEUE = 50
/** A chat's waiting messages one read returns: a day's 50, so every queued message shows. */
const QUEUED_TURNS_READ_LIMIT = ASK_AI_CONFIG.limits.messagesPerDay
/**
 * How many answers one person has generating at once; the app-wide number is lib/askAI/generationSlots.ts. Never a
 * refusal: a turn over either waits in its queue and starts when a slot frees (claimQueuedTurn retries it with
 * backoff), so OpenAI's rate limits are not hit by a burst.
 */
const MAX_CONCURRENT_GENERATIONS_PER_SUBJECT = 2
const ASK_AI_COST_BUCKET_MS = 60 * 60 * 1_000

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let index = 0; index < a.length; index += 1) diff |= a.charCodeAt(index) ^ b.charCodeAt(index)
  return diff === 0
}

function askAIError(code: AskAIErrorCode, message: string): ConvexError<{ code: AskAIErrorCode; message: string }> {
  return new ConvexError({ code, message })
}

/** The words a person sees once the day's messages are used: the only "limit reached" text Ask AI has. */
const ASK_AI_DAILY_LIMIT_MESSAGE = `You've used today's ${ASK_AI_CONFIG.limits.messagesPerDay} Ask AI messages. Your chats stay open to read, and you can send again after the daily reset.`

/**
 * The single atomic gate for EVERY turn submission entry point (enqueue and Retry), before any message or turn row is
 * persisted: the bot guard's pause, then the person's 50 messages a day. Nothing else refuses a turn. The turn's
 * reserved tokens are still recorded (cost tracking and the app-wide alarm), never checked against a budget.
 */
async function enforceAskAICostGate(
  ctx: MutationCtx,
  ownerSubject: string,
  options: { message: { text: string; hasImages: boolean } },
) {
  const now = Date.now()
  await assertAskAINotPaused(ctx, ownerSubject, now)
  await ensureAskAIQuotaState(ctx, ownerSubject, now)
  // The rate limiter throws its own ConvexError ({ kind: "RateLimited", … }); re-mapped to the shared Ask AI error
  // shape so the client gets a friendly, redaction-safe message.
  try {
    // Counted under the sender alone: one guest session or one wallet, never a network or a device.
    await askAIRateLimiter.limit(ctx, MESSAGES_DAILY, { key: ownerSubject, throws: true })
  } catch (error) {
    if (isRateLimitError(error)) throw askAIError("ASK_AI_RATE_LIMITED", ASK_AI_DAILY_LIMIT_MESSAGE)
    throw error
  }
  // Counted only after every check passed; a bot-speed sender is paused from its next message on.
  await recordAskAIMessage(ctx, ownerSubject, options.message, now)
  // Alarm only, never a refusal. Conservative: settled turns do NOT take their reservation back off the day.
  await countGlobalAskAITokens(ctx, ASK_AI_CONFIG.limits.reservedTokensPerTurn, now)
  const reservationCreatedAt = Date.now()
  const reservationId = await ctx.db.insert("askAIBudgetReservations", {
    ownerSubject,
    tokens: ASK_AI_CONFIG.limits.reservedTokensPerTurn,
    settled: false,
    createdAt: reservationCreatedAt,
  })
  await adjustAskAICostBucket(ctx, ownerSubject, reservationCreatedAt, 0, ASK_AI_CONFIG.limits.reservedTokensPerTurn)
  return reservationId
}

/**
 * Today's daily-message window. The limiter stores the count as of its last message, so a count from yesterday's window
 * read "1 message left" and "Resets at 7:00 PM" after that reset had passed, until the next send refilled it.
 */
async function currentMessagesWindow(ctx: AskAICtx, ownerSubject: string, now: number) {
  const stored = await askAIRateLimiter.getValue(ctx, MESSAGES_DAILY, { key: ownerSubject })
  const { value, ts } = calculateRateLimit(stored, stored.config, now)
  return { value, ts }
}

/** The person's day: their own session's or wallet's count, shared with nobody. */
const personMessagesWindow = currentMessagesWindow

function askAICostBucketStart(timestamp: number) {
  return Math.floor(timestamp / ASK_AI_COST_BUCKET_MS) * ASK_AI_COST_BUCKET_MS
}

async function ensureAskAIQuotaState(ctx: MutationCtx, ownerSubject: string, now: number) {
  const state = await ctx.db
    .query("askAIQuotaState")
    .withIndex("by_owner", (q) => q.eq("ownerSubject", ownerSubject))
    .unique()
  if (state) return

  const dayStart = now - 24 * 60 * 60 * 1_000
  const [usageRows, reservations, existingBuckets] = await Promise.all([
    ctx.db
      .query("askAIUsage")
      .withIndex("by_owner_created", (q) => q.eq("ownerSubject", ownerSubject).gte("createdAt", dayStart))
      .collect(),
    ctx.db
      .query("askAIBudgetReservations")
      .withIndex("by_owner_created", (q) => q.eq("ownerSubject", ownerSubject).gte("createdAt", dayStart))
      .collect(),
    ctx.db
      .query("askAICostBuckets")
      .withIndex("by_owner_bucket", (q) =>
        q.eq("ownerSubject", ownerSubject).gte("bucketStart", askAICostBucketStart(dayStart)),
      )
      .collect(),
  ])
  const buckets = new Map<number, { usedTokens: number; reservedTokens: number }>()
  const bucketFor = (timestamp: number) => {
    const bucketStart = askAICostBucketStart(timestamp)
    const existing = buckets.get(bucketStart) ?? { usedTokens: 0, reservedTokens: 0 }
    buckets.set(bucketStart, existing)
    return existing
  }
  for (const row of usageRows) bucketFor(row.createdAt).usedTokens += row.totalTokens
  for (const row of reservations) bucketFor(row.createdAt).reservedTokens += row.tokens
  // The ledger is authoritative. Replace any partial pre-initialization buckets
  // atomically rather than adding their totals again or creating duplicate keys.
  for (const row of existingBuckets) await ctx.db.delete(row._id)
  for (const [bucketStart, totals] of buckets) {
    await ctx.db.insert("askAICostBuckets", {
      ownerSubject,
      bucketStart,
      ...totals,
      updatedAt: now,
    })
  }
  await ctx.db.insert("askAIQuotaState", { ownerSubject, initializedAt: now })
}

async function readAskAICostTotals(ctx: AskAICtx, ownerSubject: string, now: number) {
  const state = await ctx.db
    .query("askAIQuotaState")
    .withIndex("by_owner", (q) => q.eq("ownerSubject", ownerSubject))
    .unique()
  if (!state) {
    const dayStart = now - 24 * 60 * 60 * 1_000
    const [usageRows, reservations] = await Promise.all([
      ctx.db
        .query("askAIUsage")
        .withIndex("by_owner_created", (q) => q.eq("ownerSubject", ownerSubject).gte("createdAt", dayStart))
        .collect(),
      ctx.db
        .query("askAIBudgetReservations")
        .withIndex("by_owner_created", (q) => q.eq("ownerSubject", ownerSubject).gte("createdAt", dayStart))
        .collect(),
    ])
    return {
      usedTokens: usageRows.reduce((sum, row) => sum + row.totalTokens, 0),
      reservedTokens: reservations.reduce((sum, row) => sum + row.tokens, 0),
    }
  }
  const buckets = await ctx.db
    .query("askAICostBuckets")
    .withIndex("by_owner_bucket", (q) =>
      q.eq("ownerSubject", ownerSubject).gte("bucketStart", askAICostBucketStart(now - 24 * 60 * 60 * 1_000)),
    )
    .collect()
  return {
    usedTokens: buckets.reduce((sum, row) => sum + row.usedTokens, 0),
    reservedTokens: buckets.reduce((sum, row) => sum + row.reservedTokens, 0),
  }
}

async function adjustAskAICostBucket(
  ctx: MutationCtx,
  ownerSubject: string,
  timestamp: number,
  usedDelta: number,
  reservedDelta: number,
) {
  const bucketStart = askAICostBucketStart(timestamp)
  const existing = await ctx.db
    .query("askAICostBuckets")
    .withIndex("by_owner_bucket", (q) => q.eq("ownerSubject", ownerSubject).eq("bucketStart", bucketStart))
    .unique()
  if (existing) {
    await ctx.db.patch(existing._id, {
      usedTokens: Math.max(0, existing.usedTokens + usedDelta),
      reservedTokens: Math.max(0, existing.reservedTokens + reservedDelta),
      updatedAt: Date.now(),
    })
    return
  }
  await ctx.db.insert("askAICostBuckets", {
    ownerSubject,
    bucketStart,
    usedTokens: Math.max(0, usedDelta),
    reservedTokens: Math.max(0, reservedDelta),
    updatedAt: Date.now(),
  })
}

async function releaseUnstartedReservation(ctx: MutationCtx, reservationId: Id<"askAIBudgetReservations">) {
  const reservation = await ctx.db.get(reservationId)
  if (!reservation || reservation.settled) return
  await ensureAskAIQuotaState(ctx, reservation.ownerSubject, Date.now())
  await ctx.db.patch(reservationId, { tokens: 0, settled: true })
  await adjustAskAICostBucket(ctx, reservation.ownerSubject, reservation.createdAt, 0, -reservation.tokens)
}

/**
 * Takes a stopped or timed-out attempt's reserved tokens back at once. The attempt stays open: its action still settles
 * it with the tokens it did use (settleBudgetReservation), unless it died.
 */
async function releaseReservedTokens(ctx: MutationCtx, reservationId: Id<"askAIBudgetReservations"> | undefined) {
  const reservation = reservationId && (await ctx.db.get(reservationId))
  if (!reservation || reservation.settled || reservation.tokens === 0) return
  await ensureAskAIQuotaState(ctx, reservation.ownerSubject, Date.now())
  await ctx.db.patch(reservation._id, { tokens: 0 })
  await adjustAskAICostBucket(ctx, reservation.ownerSubject, reservation.createdAt, 0, -reservation.tokens)
}

/** Whether this person already has as many answers being written as one person gets at a time. */
async function ownAnswersFull(ctx: MutationCtx, turn: Doc<"askAITurns">): Promise<boolean> {
  const running = await ctx.db
    .query("askAITurns")
    .withIndex("by_owner_status_created", (q) => q.eq("ownerSubject", turn.ownerSubject).eq("status", "running"))
    .take(MAX_CONCURRENT_GENERATIONS_PER_SUBJECT)
  return running.length >= MAX_CONCURRENT_GENERATIONS_PER_SUBJECT
}

export async function requireOwnerSubject(ctx: AskAICtx): Promise<string> {
  const identity = await getSessionIdentity(ctx)
  if (!identity?.subject) throw new Error("Ask AI session required")
  return identity.subject
}

/**
 * The caller of a list a page asks for as it opens, before its guest session may exist: null then, and the list
 * answers empty instead of failing (the page asks again by itself once it has its session). Nothing is read without a
 * session, so whose data a session may read is unchanged. An ended wallet sign-in still says so.
 */
export async function ownerSubjectIfAny(ctx: AskAICtx): Promise<string | null> {
  return (await getSessionIdentity(ctx))?.subject || null
}

/**
 * The caller, for a write that spends no message (a new chat, a rename, a pin, feedback): held to the shared write
 * budget (writeRateLimit.ts), far above any person's pace, so a script cannot fill the tables.
 */
export async function requireWritingOwner(ctx: MutationCtx): Promise<string> {
  const ownerSubject = await requireOwnerSubject(ctx)
  await consumeWriteBudget(ctx, `subject:${ownerSubject}`)
  return ownerSubject
}

/** `requireOwnedThread` for a write to the chat that spends no message (requireWritingOwner). */
export async function requireWritableThread(ctx: MutationCtx, threadId: string) {
  const owned = await ownedThread(ctx, threadId)
  await consumeWriteBudget(ctx, `subject:${owned.ownerSubject}`)
  return owned
}

async function ownedThread(ctx: AskAICtx, threadId: string, withDeleted = false) {
  const ownerSubject = await requireOwnerSubject(ctx)
  const thread = await ctx.db
    .query("askAIThreads")
    .withIndex("by_thread", (q) => q.eq("threadId", threadId))
    .unique()
  // A chat its owner deleted stays stored (every chat is kept as a record) but is gone for them.
  if (!thread || thread.ownerSubject !== ownerSubject || (thread.status === "deleted" && !withDeleted))
    throw new Error("Thread not found")
  return { ownerSubject, thread }
}

export const requireOwnedThread = (ctx: AskAICtx, threadId: string) => ownedThread(ctx, threadId)

/**
 * For the two live reads the open chat stands on: false for a chat its owner deleted meanwhile. They then answer empty
 * instead of throwing, which would crash the page another tab has it open in. Another person's chat still throws.
 */
async function openChatIsReadable(ctx: AskAICtx, threadId: string): Promise<boolean> {
  return (await ownedThread(ctx, threadId, true)).thread.status !== "deleted"
}

export const askAINetworkValidator = v.union(v.literal("sandbox"), v.literal("sepolia"))
export type AskAINetwork = "sandbox" | "sepolia"

/**
 * Whether a chat belongs on this network's list. Chats started before chats carried a network go where they most
 * likely began: a guest's on Sandbox (the default, and the guest session both networks share), a wallet's on Sepolia.
 * Every chat stays stored; another network only leaves it off this list.
 */
function legacyNetworkOf(ownerSubject: string): AskAINetwork {
  return ownerSubject.startsWith("ask-guest:") ? "sandbox" : "sepolia"
}

export function threadOnNetwork(thread: { ownerSubject: string; network?: AskAINetwork }, network: AskAINetwork | undefined) {
  if (!network) return true
  return (thread.network ?? legacyNetworkOf(thread.ownerSubject)) === network
}

type NewThread = { network?: AskAINetwork; projectId?: Id<"askAIProjects"> }

async function openThread(ctx: MutationCtx, ownerSubject: string, { network, projectId }: NewThread) {
  // A chat started inside a project opens there: the project is the caller's, live, and on the chat's network.
  if (projectId) {
    const project = await requireOwnedProject(ctx, ownerSubject, projectId)
    if (project.network !== (network ?? legacyNetworkOf(ownerSubject))) throw new Error(PROJECT_OTHER_NETWORK)
  }
  // No cap on chats, per person or app-wide: only the 50 messages a day limit Ask AI.
  const title = "New Chat"
  const threadId = await createThread(ctx, components.agent, { userId: ownerSubject, title })
  const now = Date.now()
  const rowId = await ctx.db.insert("askAIThreads", {
    threadId,
    ownerSubject,
    title,
    status: "active",
    ...(network ? { network } : {}),
    ...(projectId ? { projectId } : {}),
    createdAt: now,
    updatedAt: now,
  })
  if (projectId) await ctx.db.patch(projectId, { updatedAt: now })
  return { rowId, threadId, title, createdAt: now, updatedAt: now, ...(projectId ? { projectId } : {}) }
}

/** A chat before its first message. The app now opens one with the message itself (enqueueTurn's `newThread`). */
export const create = mutation({
  args: { network: v.optional(askAINetworkValidator), projectId: v.optional(v.id("askAIProjects")) },
  handler: async (ctx, args) => {
    const { rowId: _rowId, ...thread } = await openThread(ctx, await requireWritingOwner(ctx), args)
    return thread
  },
})

/** Legacy non-paginated reader retained for older clients, but hard-bounded. */
export const list = query({
  args: { includeArchived: v.optional(v.boolean()) },
  handler: async (ctx, { includeArchived }) => {
    const ownerSubject = await requireOwnerSubject(ctx)
    if (includeArchived) {
      const rows = await ctx.db
        .query("askAIThreads")
        .withIndex("by_owner_status_updated", (q) => q.eq("ownerSubject", ownerSubject))
        .take(500)
      return rows.filter((row) => row.status !== "deleted").sort((a, b) => b.updatedAt - a.updatedAt)
    }
    return await ctx.db
      .query("askAIThreads")
      .withIndex("by_owner_status_updated", (q) => q.eq("ownerSubject", ownerSubject).eq("status", "active"))
      .order("desc")
      .take(500)
  },
})

/** The Search pop-up: the caller's chats whose questions match, best match first, each once. Titles match client-side. */
export const searchThreads = query({
  args: { query: v.string(), network: v.optional(askAINetworkValidator) },
  handler: async (ctx, { query: text, network }) => {
    const needle = text.trim().slice(0, 200)
    if (!needle) return []
    const ownerSubject = await requireOwnerSubject(ctx)
    const turns = await ctx.db
      .query("askAITurns")
      .withSearchIndex("search_prompt", (q) => q.search("prompt", needle).eq("ownerSubject", ownerSubject))
      .take(50)
    const seen = new Set<string>()
    const hits: { threadId: string; snippet: string }[] = []
    for (const turn of turns) {
      if (seen.has(turn.threadId)) continue
      seen.add(turn.threadId)
      const thread = await ctx.db
        .query("askAIThreads")
        .withIndex("by_thread", (q) => q.eq("threadId", turn.threadId))
        .first()
      if (!thread || thread.status === "deleted" || !threadOnNetwork(thread, network)) continue
      hits.push({ threadId: turn.threadId, snippet: turn.prompt.slice(0, 140) })
    }
    return hits.slice(0, 20)
  },
})

export const listPage = query({
  args: {
    status: v.union(v.literal("active"), v.literal("archived")),
    paginationOpts: paginationOptsValidator,
    network: v.optional(askAINetworkValidator),
  },
  handler: async (ctx, { status, paginationOpts, network }) => {
    const ownerSubject = await ownerSubjectIfAny(ctx)
    if (!ownerSubject) return { page: [], isDone: true, continueCursor: "" }
    const rows = ctx.db
      .query("askAIThreads")
      .withIndex("by_owner_status_updated", (q) => q.eq("ownerSubject", ownerSubject).eq("status", status))
      .order("desc")
    if (!network) return await rows.paginate(paginationOpts)
    // Sepolia listed the Sandbox's chats (both networks share the guest session): each network lists its own.
    const legacyHere = legacyNetworkOf(ownerSubject) === network
    return await rows
      .filter((q) =>
        legacyHere
          ? q.or(q.eq(q.field("network"), network), q.eq(q.field("network"), undefined))
          : q.eq(q.field("network"), network),
      )
      .paginate(paginationOpts)
  },
})

/**
 * The stream cursors a page may read: this chat's own. The agent component reads any stream id it is given, whichever
 * chat it belongs to, so another person's answer is refused here.
 */
async function ownStreams(ctx: QueryCtx, threadId: string, streamArgs: Infer<typeof vStreamArgs>): Promise<Infer<typeof vStreamArgs>> {
  if (streamArgs?.kind !== "deltas" || streamArgs.cursors.length === 0) return streamArgs
  const own = new Set((await listStreams(ctx, components.agent, { threadId, includeStatuses: ["streaming", "finished", "aborted"] })).map((stream) => stream.streamId))
  return { kind: "deltas", cursors: streamArgs.cursors.filter((cursor) => own.has(cursor.streamId)).slice(0, own.size) }
}

export const messages = query({
  args: {
    threadId: v.string(),
    paginationOpts: paginationOptsValidator,
    streamArgs: vStreamArgs,
  },
  handler: async (ctx, args) => {
    if (!(await openChatIsReadable(ctx, args.threadId))) {
      const kind = args.streamArgs?.kind
      return {
        page: [],
        isDone: true,
        continueCursor: "",
        streams:
          kind === "list"
            ? { kind: "list" as const, messages: [] }
            : kind === "deltas"
              ? { kind: "deltas" as const, deltas: [] }
              : undefined,
      }
    }
    // Hot path: re-runs on every (throttled) stream delta, so it must return ONLY the
    // streamed text. Rich parts are written once at turn completion and fetched by the
    // separate `messageParts` query, never re-collected per token. The page asks for the stream
    // with no messages (numItems 0): then none are read, twice per delta and reader.
    const streamOnly = args.streamArgs !== undefined && args.paginationOpts.numItems === 0
    const [result, streams] = await Promise.all([
      streamOnly ? { page: [], isDone: true, continueCursor: "" } : listUIMessages(ctx, components.agent, args),
      ownStreams(ctx, args.threadId, args.streamArgs).then((streamArgs) => syncStreams(ctx, components.agent, { ...args, streamArgs })),
    ])
    return withoutProviderData({ ...result, streams })
  },
})

/**
 * Cold companion to `messages`: persisted rich assistant parts (cards, retrieval chunks,
 * sources) by messageId. Not stream-subscribed, so it re-runs only when a turn completes.
 */
export const messageParts = query({
  args: { threadId: v.string() },
  handler: async (ctx, { threadId }) => {
    await requireOwnedThread(ctx, threadId)
    const rows = await ctx.db
      .query("askAIMessageParts")
      .withIndex("by_thread", (q) => q.eq("threadId", threadId))
      .order("desc")
      .take(MESSAGE_PARTS_READ_LIMIT)
    return rows.map((row) => ({ messageId: row.messageId, parts: row.parts }))
  },
})

export const quota = query({
  args: {},
  handler: async (ctx) => {
    const ownerSubject = await ownerSubjectIfAny(ctx)
    const now = Date.now()
    const limit = ASK_AI_CONFIG.limits.messagesPerDay
    // No session yet: a day nobody has used, as its first read with one will say.
    if (!ownerSubject) return { used: 0, limit, resetsAt: now + 24 * 60 * 60 * 1_000, tokensUsed: 0, pausedUntil: null, sendShape: 2 }
    const window = await personMessagesWindow(ctx, ownerSubject, now)
    const remaining = Math.max(0, Math.min(limit, Math.floor(window.value)))
    const { usedTokens, reservedTokens } = await readAskAICostTotals(ctx, ownerSubject, now)
    return {
      used: limit - remaining,
      limit,
      resetsAt: window.ts + 24 * 60 * 60 * 1_000,
      // Tracked for cost only: no token budget refuses a message.
      tokensUsed: usedTokens + reservedTokens,
      // When the bot guard's pause on this session ends (the page shows a note until then), or null.
      pausedUntil: await askAIPausedUntil(ctx, ownerSubject, now),
      // Tells the page this backend takes the newest message in one request (`newThread`, every snapshot field), so it
      // neither opens the chat first nor asks again with older shapes. Raise it with the next field an older page lacks.
      sendShape: 2,
    }
  },
})

/**
 * The session voice (askAIVoice.transcribe) asks for: the same as a message's (a live guest session or wallet sign-in,
 * a signed-out wallet refused) and not paused by the bot guard. Never a count: voice has no limit of its own.
 */
export const voiceSession = internalQuery({
  args: {},
  handler: async (ctx): Promise<{ ok: boolean }> => {
    const identity = await getSessionIdentity(ctx).catch(() => null)
    if (!identity?.subject) return { ok: false }
    return { ok: !(await askAIPausedUntil(ctx, identity.subject)) }
  },
})

/** Counts a recording of the caller's for the bot guard (lib/askAI/botGuard.ts recordAskAIVoice); false once paused. */
export const recordVoice = internalMutation({
  args: { seconds: v.optional(v.number()) },
  handler: async (ctx, { seconds }): Promise<{ ok: boolean }> => {
    const identity = await getSessionIdentity(ctx).catch(() => null)
    if (!identity?.subject) return { ok: false }
    return { ok: await recordAskAIVoice(ctx, identity.subject, seconds) }
  },
})

// Called by the pre-auth /api/ask-ai/session route (server secret required) for each NEW guest session: files the
// session under its network's salted hash (never the IP), as a record only. It never refuses a session and nothing is
// counted or paused by it: there is no per-IP or per-device limit, and BotID screens bots at the route. Always
// `ok: true` (the shape the route reads).
export const recordGuestMint = mutation({
  args: {
    ip: v.string(),
    secret: v.string(),
    guestSubject: v.optional(v.string()),
    // Still sent by the app, and unread: nothing is kept about a browser.
    userAgent: v.optional(v.string()),
    language: v.optional(v.string()),
  },
  handler: async (ctx, { ip, secret, guestSubject }) => {
    const requiredSecret = process.env.CONVEX_RATE_LIMIT_SECRET
    if (!requiredSecret || !safeEqual(secret, requiredSecret)) {
      throw new Error("UNAUTHORIZED: guest-mint secret required")
    }
    const network = (ip || "unknown").slice(0, 100)
    if (guestSubject)
      await recordGuestOrigin(ctx, guestSubject, await networkHashOf(network, requiredSecret), Date.now())
    return { ok: true, retryAfterMs: 0 }
  },
})

export const enqueueTurn = mutation({
  args: {
    /** The chat the message goes to; absent with `newThread`. */
    threadId: v.optional(v.string()),
    /** Opens a chat with this message, in one step: a refused message leaves no empty chat behind. */
    newThread: v.optional(v.object({ network: v.optional(askAINetworkValidator), projectId: v.optional(v.id("askAIProjects")) })),
    prompt: v.string(),
    clientRequestId: v.string(),
    /** The model choice for this turn; absent uses the wallet's saved choice (default "auto"). */
    model: v.optional(askAiModelValidator),
    /** False runs the turn without the Aave tools; absent uses the wallet's saved choice (default true). */
    aaveData: v.optional(v.boolean()),
    /**
     * The asker's positions as their own tab shows them: the Sandbox tab's simulated ones, or (source "wallet") a
     * connected wallet's live read, the same one the Portfolio and the side panel show.
     */
    sandboxSnapshot: v.optional(sandboxSnapshotValidator),
    /**
     * A chain tab's market rows, built with its Borrow, Earn and Loop pages' own functions, so a market answer quotes
     * each figure as those pages show it (test-network rates and premiums included). Bounded as a snapshot's markets.
     */
    pageMarkets: v.optional(pageMarketsValidator),
    /** The Memory switch: true lets this answer draw on the asker's earlier chats. Chats are kept either way. */
    memory: v.optional(v.boolean()),
    /**
     * Files uploaded through generateImageUploadUrl (any number; images, PDFs, documents, spreadsheets, text or code;
     * 50 MB each and together).
     */
    imageStorageIds: v.optional(v.array(v.id("_storage"))),
    /** Each file's name, in the order of imageStorageIds, for its chip in the chat. */
    imageNames: v.optional(v.array(v.string())),
    /** The asker's IANA time zone ("America/New_York"): times are answered in it, and converted from it when asked. */
    timeZone: v.optional(v.string()),
  },
  handler: async (
    ctx,
    { threadId: openThreadId, newThread, prompt, clientRequestId, model, aaveData, sandboxSnapshot, pageMarkets, memory, imageStorageIds, imageNames, timeZone },
  ) => {
    if ((openThreadId === undefined) === (newThread === undefined))
      throw askAIError("ASK_AI_GENERATION_FAILED", "A message goes to one chat, an open one or a new one")
    const owned = openThreadId === undefined ? null : await requireOwnedThread(ctx, openThreadId)
    if (owned && owned.thread.status !== "active") throw new Error("Thread is archived")
    // Opening a chat is a write of its own, from the same budget as `create`.
    const ownerSubject = owned ? owned.ownerSubject : await requireWritingOwner(ctx)
    // A file sent without words still asks something.
    const text = prompt.trim() || (imageStorageIds?.length ? await defaultFilesPrompt(ctx, imageStorageIds) : "")
    const requestId = clientRequestId.trim()
    if (!requestId || requestId.length > 100)
      throw askAIError("ASK_AI_GENERATION_FAILED", "Message request ID is invalid")
    const existing = await ctx.db
      .query("askAITurns")
      .withIndex("by_owner_request", (q) => q.eq("ownerSubject", ownerSubject).eq("clientRequestId", requestId))
      .unique()
    if (existing) {
      if ((openThreadId !== undefined && existing.threadId !== openThreadId) || existing.prompt !== text)
        throw askAIError("ASK_AI_GENERATION_FAILED", "Message request ID was already used")
      return { turnId: existing._id, promptMessageId: existing.promptMessageId, threadId: existing.threadId, duplicate: true }
    }
    if (!text || text.length > ASK_AI_CONFIG.maxInputCharacters)
      throw askAIError(
        "ASK_AI_GENERATION_FAILED",
        `Message must contain 1 to ${ASK_AI_CONFIG.maxInputCharacters} characters`,
      )
    if (sandboxSnapshot) {
      try {
        assertSandboxSnapshotBounds(sandboxSnapshot)
      } catch (error) {
        throw askAIError("ASK_AI_GENERATION_FAILED", error instanceof Error ? error.message : "Sandbox snapshot is invalid")
      }
    }
    if (pageMarkets) {
      try {
        assertPageMarketsBounds(pageMarkets)
      } catch (error) {
        throw askAIError("ASK_AI_GENERATION_FAILED", error instanceof Error ? error.message : "Market rows are invalid")
      }
    }
    // Checked before the cost gate, so a refused file never spends a message.
    const images = imageStorageIds?.length ? await checkTurnImages(ctx, ownerSubject, imageStorageIds, imageNames) : []
    // The one gate before any message/turn persistence: the bot guard and the person's 50 a day. No cap on a chat's
    // length or its queue; generation slots are taken at claim time, where a turn without one waits.
    const budgetReservationId = await enforceAskAICostGate(ctx, ownerSubject, {
      message: { text, hasImages: images.length > 0 },
    })
    const thread = owned?.thread ?? (await openThreadForMessage(ctx, ownerSubject, newThread!))
    const threadId = thread.threadId
    const saved = await saveMessage(ctx, components.agent, { threadId, userId: ownerSubject, prompt: text })
    const now = Date.now()
    const wallet = tryNormalizeWallet(await getAuthedWallet(ctx))
    const savedChoice = wallet
      ? askAiSettingsFor(await ctx.db.query("walletProfiles").withIndex("by_wallet", (q) => q.eq("wallet", wallet)).unique())
      : { model: "auto" as const, aaveData: true }
    const turnModel = model ?? savedChoice.model
    const turnAaveData = aaveData ?? savedChoice.aaveData
    // The title comes from the first message at once; the job that answers it writes a better one.
    const firstTitle = thread.title === "New Chat" ? titleFromPrompt(text) : undefined
    const turnId = await ctx.db.insert("askAITurns", {
      threadId,
      ownerSubject,
      clientRequestId: requestId,
      ...(firstTitle ? { firstTitle } : {}),
      budgetReservationId,
      ...(wallet ? { wallet } : {}),
      promptMessageId: saved.messageId,
      prompt: text,
      ...(turnModel !== "auto" ? { model: turnModel } : {}),
      ...(turnAaveData ? {} : { aaveData: false }),
      ...(memory ? { memory: true } : {}),
      ...(images.length ? { imageStorageIds: images.map((image) => image.storageId) } : {}),
      ...(knownTimeZone(timeZone?.slice(0, 64)) ? { timeZone: timeZone!.slice(0, 64) } : {}),
      status: "queued",
      timeoutOutcome: "pending",
      createdAt: now,
      updatedAt: now,
    })
    await saveTurnSnapshot(ctx, turnId, {
      // A connected wallet's live positions ("wallet") are taken only from a turn signed in with a wallet: a guest's
      // tab could otherwise send any figures as a wallet's real ones. The Sandbox's simulated
      // positions need no wallet.
      ...(sandboxSnapshot && (sandboxSnapshot.source !== "wallet" || wallet) ? { sandboxSnapshot } : {}),
      ...(pageMarkets?.length ? { pageMarkets } : {}),
    })
    for (const image of images) {
      if (image.claimed) continue
      await ctx.db.insert("askAIImages", {
        storageId: image.storageId,
        ownerSubject,
        threadId,
        turnId,
        promptMessageId: saved.messageId,
        contentType: image.contentType,
        size: image.size,
        ...(image.name ? { name: image.name } : {}),
        createdAt: now,
      })
    }
    if (firstTitle) await ctx.db.patch(thread._id, { title: firstTitle, updatedAt: now })
    await ctx.scheduler.runAfter(0, internal.askAIAgent.generateTurn, { turnId })
    return { turnId, promptMessageId: saved.messageId, threadId, duplicate: false }
  },
})

/** The chat a message opens: in its project, or in Recents when that was deleted or is another network's meanwhile. */
async function openThreadForMessage(ctx: MutationCtx, ownerSubject: string, { network, projectId }: NewThread) {
  const project = projectId ? await ctx.db.get(projectId) : null
  const usable = project && project.ownerSubject === ownerSubject && project.status === "active" && project.network === (network ?? legacyNetworkOf(ownerSubject))
  const { rowId } = await openThread(ctx, ownerSubject, { network, ...(usable ? { projectId } : {}) })
  return (await ctx.db.get(rowId))!
}

/** Puts the model's title on a chat that still has the one its first message gave it (a rename meanwhile wins). */
export const setThreadTitle = internalMutation({
  args: { threadId: v.string(), from: v.string(), title: v.string() },
  handler: async (ctx, { threadId, from, title }) => {
    const thread = await ctx.db.query("askAIThreads").withIndex("by_thread", (q) => q.eq("threadId", threadId)).unique()
    if (!thread || thread.title !== from || title === from) return false
    await ctx.db.patch(thread._id, { title: cleanThreadTitle(title) })
    return true
  },
})

export const claimQueuedTurn = internalMutation({
  args: { turnId: v.id("askAITurns") },
  handler: async (ctx, { turnId }) => {
    const turn = await ctx.db.get(turnId)
    // A turn in line is started by a job with room, never by a second start of its own.
    if (!turn || turn.status !== "queued" || turn.waitingSince !== undefined) return null
    const claimed = await startQueuedTurn(ctx, turn)
    // A place given to a turn that does not start goes to the next in line.
    if (!claimed && turn.slotId) await releaseGenerationSlot(ctx, turnId)
    return claimed
  },
})

/** Whether anyone waits whom this job could answer beside its own turns (askAIAgent.generateTurn asks while it runs). */
export const someoneWaits = internalQuery({
  args: { slotId: v.id("askAIGenerationSlots"), now: v.number() },
  handler: async (ctx, { slotId, now }): Promise<boolean> => await jobHasTakers(ctx, slotId, now),
})

/** For a job with room: the next turn in line, now holding its place (lib/askAI/generationSlots.ts). */
export const nextWaitingTurn = internalMutation({
  args: { slotId: v.id("askAIGenerationSlots") },
  handler: async (ctx, { slotId }): Promise<Id<"askAITurns"> | null> => await takeNextTurn(ctx, slotId),
})

/** One shard's minute check of the places and the line (lib/askAI/generationSlots.ts), from restartWaitingTurns. */
export const tidyGenerationSlots = internalMutation({
  args: { shard: v.number() },
  handler: async (ctx, { shard }) => await tidyShard(ctx, shard),
})

/** Checks a queued turn may start now, takes its place and marks it running; null leaves it queued (or ends it with its chat). */
async function startQueuedTurn(ctx: MutationCtx, turn: Doc<"askAITurns">) {
  const turnId = turn._id
  if (turn.nextCapacityRetryAt && turn.nextCapacityRetryAt > Date.now()) return null
  const running = await ctx.db
    .query("askAITurns")
    .withIndex("by_thread_status_created", (q) => q.eq("threadId", turn.threadId).eq("status", "running"))
    .first()
  if (running) return null
  const firstQueued = await ctx.db
    .query("askAITurns")
    .withIndex("by_thread_status_created", (q) => q.eq("threadId", turn.threadId).eq("status", "queued"))
    .first()
  if (!firstQueued || firstQueued._id !== turnId) return null
  const thread = await ctx.db
    .query("askAIThreads")
    .withIndex("by_thread", (q) => q.eq("threadId", turn.threadId))
    .unique()
  if (!thread || thread.ownerSubject !== turn.ownerSubject || thread.status !== "active") {
    if (turn.budgetReservationId) await releaseUnstartedReservation(ctx, turn.budgetReservationId)
    await recordTurnOutcome(ctx, turn, "cancelled")
    await ctx.db.patch(turnId, { status: "cancelled", timeoutOutcome: "cancelled", updatedAt: Date.now() })
    await refundAskAIMessage(ctx, turn.ownerSubject)
    // The chat's other waiting messages end the same way now, not one a minute.
    await scheduleNextQueuedTurn(ctx, turn.threadId)
    return null
  }
  // Their own answers are still being written: the turn tries again shortly (never an error to the person).
  if (await ownAnswersFull(ctx, turn)) {
    const attempt = turn.capacityAttempts ?? 0
    const delay = queueRetryDelay(attempt, String(turnId))
    await ctx.db.patch(turnId, { capacityAttempts: attempt + 1, nextCapacityRetryAt: Date.now() + delay })
    await ctx.scheduler.runAfter(delay, internal.askAIAgent.generateTurn, { turnId })
    return null
  }
  // Every job is taken: the turn waits in line, oldest question first.
  if (!(await takeGenerationSlot(ctx, turn))) return null
  const attempt = (turn.attempt ?? 0) + 1
  await ctx.db.patch(turnId, {
    status: "running",
    attempt,
    capacityAttempts: 0,
    nextCapacityRetryAt: undefined,
    updatedAt: Date.now(),
  })
  await ctx.scheduler.runAfter(ASK_AI_RUNNING_TIMEOUT_MS, internal.askAI.timeoutRunningTurn, { turnId })
  // The model reads each file from its storage URL, with the type it was stored under (an image goes as an image,
  // any other file as a file); one deleted meanwhile is left out.
  const attachments: Array<{ url: string; contentType: string; name?: string }> = []
  for (const id of turn.imageStorageIds ?? []) {
    const url = await ctx.storage.getUrl(id)
    const file = await ctx.db.system.get(id)
    if (!url || !file) continue
    const row = await ctx.db.query("askAIImages").withIndex("by_storage", (q) => q.eq("storageId", id)).first()
    attachments.push({ url, contentType: baseContentType(file.contentType), ...(row?.name ? { name: row.name } : {}) })
  }
  const shot = (await turnSnapshot(ctx, turn)).sandboxSnapshot
  const timeZone = turn.timeZone ?? shot?.timeZone
  const slotId = (await ctx.db.get(turnId))?.slotId
  return {
    ...(slotId ? { slotId } : {}),
    ...(attempt === 1 && turn.firstTitle ? { firstTitle: turn.firstTitle } : {}),
    ...(attachments.length ? { attachments } : {}),
    turnId: turn._id,
    attempt,
    threadId: turn.threadId,
    ownerSubject: turn.ownerSubject,
    promptMessageId: turn.promptMessageId,
    budgetReservationId: turn.budgetReservationId,
    prompt: turn.prompt,
    wallet: turn.wallet,
    ...(turn.model ? { model: turn.model } : {}),
    ...(turn.aaveData === false ? { aaveData: false } : {}),
    ...(turn.memory ? { memory: true } : {}),
    // Asked in Sandbox: the chain's market rows are not the Sandbox's markets.
    ...(shot && shot.source !== "wallet" ? { sandbox: true } : {}),
    // The network the turn is on, said to the model every turn ("Which network am I on?" was web-searched).
    // The tab's positions say it first; a turn without them goes by its chat's network.
    network: shot
      ? shot.source === "wallet"
        ? ("sepolia" as const)
        : ("sandbox" as const)
      : (thread.network ?? legacyNetworkOf(thread.ownerSubject)),
    // The asker's own zone, so "what time is it" and "that time in Congo" answer from it.
    ...(knownTimeZone(timeZone) ? { timeZone: timeZone! } : {}),
  }
}

/** Fresh starts an answer gets when the provider breaks it off after its first words (waitForProvider `begun`). */
export const ANSWER_RESTARTS = 1

/**
 * Puts a running turn back to wait because the provider refused it for being busy (lib/askAI/providerBusy.ts). Before
 * a word was written there is no end to it: the turn waits and is asked again until the provider answers, each wait
 * longer than the last up to a minute, never shorter than the provider's own Retry-After, and different per turn so
 * the refused ones do not all come back at once. The page shows it as waiting (turnQueue), and the person can stop it.
 *
 * `begun`: the provider broke the answer off after its first words. The words are dropped and the answer is written
 * afresh, once; a second break ends the turn as failed, with its message given back. Only once, because a question
 * that breaks its own answer every time would be paid for again and again, and only for a run whose tools changed
 * nothing (the caller checks), because a fresh start runs them again.
 *
 * False when the run is over or has no fresh start left: the caller then ends it as failed.
 */
export const waitForProvider = internalMutation({
  args: {
    turnId: v.id("askAITurns"),
    budgetReservationId: v.optional(v.id("askAIBudgetReservations")),
    attempt: v.optional(v.number()),
    /** The wait the provider's refusal asked for. */
    retryAfterMs: v.optional(v.number()),
    begun: v.optional(v.boolean()),
  },
  handler: async (ctx, { turnId, retryAfterMs, begun, ...run }): Promise<boolean> => {
    const turn = await ctx.db.get(turnId)
    if (!turn || !isCurrentRun(turn, run)) return false
    const restarts = turn.answerRestarts ?? 0
    if (begun && restarts >= ANSWER_RESTARTS) return false
    const retries = turn.providerRetries ?? 0
    const now = Date.now()
    const delay = providerRetryDelay(retries, String(turnId), retryAfterMs)
    if (begun) {
      // Its streams end with it, so the page stops showing the dropped words.
      const streams = await listStreams(ctx, components.agent, { threadId: turn.threadId, includeStatuses: ["streaming"] })
      await Promise.all(streams.map((stream) => abortStream(ctx, components.agent, { streamId: stream.streamId, reason: "Provider broke off" })))
    }
    await releaseGenerationSlot(ctx, turnId)
    await ctx.db.patch(turnId, {
      status: "queued",
      providerRetries: retries + 1,
      ...(begun ? { answerRestarts: restarts + 1 } : {}),
      nextCapacityRetryAt: now + delay,
      lastProgressAt: undefined,
      updatedAt: now,
    })
    await discardStrayAssistantMessage(ctx, turn.threadId)
    await ctx.scheduler.runAfter(delay, internal.askAIAgent.generateTurn, { turnId })
    return true
  },
})

export const timeoutRunningTurn = internalMutation({
  args: { turnId: v.id("askAITurns") },
  handler: async (ctx, { turnId }) => {
    const turn = await ctx.db.get(turnId)
    if (!turn || turn.status !== "running") return false
    // Still answering (a sign of life since): look again once it could have gone quiet for the whole window.
    const quietFor = Date.now() - Math.max(turn.updatedAt, turn.lastProgressAt ?? 0)
    if (quietFor < ASK_AI_RUNNING_TIMEOUT_MS) {
      await ctx.scheduler.runAfter(ASK_AI_RUNNING_TIMEOUT_MS - quietFor, internal.askAI.timeoutRunningTurn, { turnId })
      return false
    }
    if (await completeWithSavedAnswer(ctx, turn)) return true
    await recordTurnOutcome(ctx, turn, "timed_out")
    await releaseReservedTokens(ctx, turn.budgetReservationId)
    await releaseGenerationSlot(ctx, turnId)
    await ctx.db.patch(turnId, { status: "failed", timeoutOutcome: "timed_out", refundedAttempt: turn.attempt, updatedAt: Date.now() })
    await discardStrayAssistantMessage(ctx, turn.threadId)
    // A message that got no reply never counts against the day's allowance (2 of 7 used quota unanswered).
    await refundAskAIMessage(ctx, turn.ownerSubject)
    await scheduleNextQueuedTurn(ctx, turn.threadId)
    return true
  },
})

/** Whether `run` is the turn's run right now: not stopped, not timed out, and not replaced by a Retry. */
function isCurrentRun(turn: Doc<"askAITurns">, run: { budgetReservationId?: Id<"askAIBudgetReservations">; attempt?: number }) {
  if (turn.status !== "running") return false
  if (run.budgetReservationId && turn.budgetReservationId !== run.budgetReservationId) return false
  return run.attempt === undefined || turn.attempt === run.attempt
}

/**
 * A run that ends in an error after its whole answer was saved is an answered turn: it is completed and its message
 * counts. Given back, a prompt written to break the last step was answered in full for free, again and again.
 */
async function completeWithSavedAnswer(ctx: MutationCtx, turn: Doc<"askAITurns">): Promise<boolean> {
  const { page } = await ctx.runQuery(components.agent.messages.listMessagesByThreadId, {
    threadId: turn.threadId,
    order: "desc",
    paginationOpts: { cursor: null, numItems: 20 },
  })
  // `updatedAt` of a running turn is when it was claimed. Words before a tool call are not the answer.
  const answered = page.some(
    (message) =>
      message._creationTime >= turn.updatedAt && message.status === "success" && !message.tool && message.message?.role === "assistant" && (message.text ?? "").trim() !== "",
  )
  if (!answered) return false
  await recordTurnOutcome(ctx, turn, "completed")
  await releaseReservedTokens(ctx, turn.budgetReservationId)
  await releaseGenerationSlot(ctx, turn._id)
  await ctx.db.patch(turn._id, { status: "complete", timeoutOutcome: "completed", updatedAt: Date.now() })
  await scheduleNextQueuedTurn(ctx, turn.threadId)
  return true
}

/**
 * A running turn's sign of life, sent by generateTurn while it reads and streams: the watchdog counts from the last.
 * False once the run is stopped, timed out or replaced: generateTurn then writes no more.
 */
export const touchRunningTurn = internalMutation({
  args: { turnId: v.id("askAITurns"), budgetReservationId: v.optional(v.id("askAIBudgetReservations")), attempt: v.optional(v.number()) },
  handler: async (ctx, { turnId, ...run }) => {
    const turn = await ctx.db.get(turnId)
    if (!turn || !isCurrentRun(turn, run)) return false
    await ctx.db.patch(turnId, { lastProgressAt: Date.now() })
    return true
  },
})

/** Whether the run may go on (isCurrentRun), read often while it has no word out: a Stop then ends its model call. */
export const turnIsRunning = internalQuery({
  args: { turnId: v.id("askAITurns"), budgetReservationId: v.optional(v.id("askAIBudgetReservations")), attempt: v.optional(v.number()) },
  handler: async (ctx, { turnId, ...run }) => {
    const turn = await ctx.db.get(turnId)
    return turn !== null && isCurrentRun(turn, run)
  },
})

async function scheduleNextQueuedTurn(ctx: MutationCtx, threadId: string) {
  const next = await ctx.db
    .query("askAITurns")
    .withIndex("by_thread_status_created", (q) => q.eq("threadId", threadId).eq("status", "queued"))
    .first()
  if (next) await ctx.scheduler.runAfter(0, internal.askAIAgent.generateTurn, { turnId: next._id })
}

/** A queued turn older than this with nothing running in its chat has lost its start. */
export const ASK_AI_QUEUED_TOO_LONG_MS = 60_000
/** Queued turns one sweep run reads; a longer queue continues in the next run. */
const WAITING_TURNS_PAGE = 100

/**
 * Every minute: starts again the queued turns whose start was lost (a worker that died, or claims that kept failing),
 * so no message hangs. A turn behind a running answer, behind another in its chat, or already waiting for a slot has a
 * start of its own coming; a second start of one turn is harmless, only one claims it. The first page also has the
 * places and the lines checked, one shard at a time.
 */
export const restartWaitingTurns = internalMutation({
  args: { cursor: v.optional(v.string()), before: v.optional(v.number()) },
  handler: async (ctx, { cursor, before }): Promise<{ restarted: number }> => {
    const now = Date.now()
    const waitingSince = before ?? now - ASK_AI_QUEUED_TOO_LONG_MS
    if (cursor === undefined)
      for (const shard of await shardsInUse(ctx)) await ctx.scheduler.runAfter(0, internal.askAI.tidyGenerationSlots, { shard })
    const page = await ctx.db
      .query("askAITurns")
      .withIndex("by_status_created", (q) => q.eq("status", "queued").lt("createdAt", waitingSince))
      .paginate({ cursor: cursor ?? null, numItems: WAITING_TURNS_PAGE })
    let restarted = 0
    const seen = new Set<string>()
    for (const turn of page.page) {
      if (seen.has(turn.threadId)) continue
      seen.add(turn.threadId)
      // In line: tidyGenerationSlots looks after it.
      if (turn.waitingSince !== undefined) continue
      const inThread = (status: "running" | "queued") =>
        ctx.db
          .query("askAITurns")
          .withIndex("by_thread_status_created", (q) => q.eq("threadId", turn.threadId).eq("status", status))
          .first()
      const [running, first] = await Promise.all([inThread("running"), inThread("queued")])
      if (running || first?._id !== turn._id) continue
      // Put back in the queue by a Retry a moment ago, or its own next try is due.
      if (turn.updatedAt >= waitingSince || (turn.nextCapacityRetryAt ?? 0) > now - ASK_AI_QUEUED_TOO_LONG_MS / 2) continue
      await ctx.scheduler.runAfter(0, internal.askAIAgent.generateTurn, { turnId: turn._id })
      restarted += 1
    }
    if (restarted > 0) console.warn(`ask ai: started ${restarted} queued turn(s) again that had lost their start`)
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.askAI.restartWaitingTurns, { cursor: page.continueCursor, before: waitingSince })
    return { restarted }
  },
})

export const turnQueue = query({
  args: { threadId: v.string() },
  handler: async (ctx, { threadId }) => {
    if (!(await openChatIsReadable(ctx, threadId))) return []
    // MUST scope to this thread via the threadId prefix index: an owner-wide scan on a live
    // subscription let any user's turn write invalidate every open queue.
    const rows = (
      await Promise.all([
        ctx.db
          .query("askAITurns")
          .withIndex("by_thread_status_created", (q) => q.eq("threadId", threadId).eq("status", "queued"))
          .take(QUEUED_TURNS_READ_LIMIT),
        ctx.db
          .query("askAITurns")
          .withIndex("by_thread_status_created", (q) => q.eq("threadId", threadId).eq("status", "running"))
          .take(1),
        ctx.db
          .query("askAITurns")
          .withIndex("by_thread_status_created", (q) => q.eq("threadId", threadId).eq("status", "failed"))
          .order("desc")
          .take(MAX_FAILED_TURNS_IN_QUEUE),
        // The last stopped answer: its "Stopped" note retries this turn (retryFailedTurn).
        ctx.db
          .query("askAITurns")
          .withIndex("by_thread_status_created", (q) => q.eq("threadId", threadId).eq("status", "cancelled"))
          .order("desc")
          .take(1),
      ])
    ).flat()
    return rows
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((row) => ({
        id: row._id,
        clientRequestId: row.clientRequestId,
        promptMessageId: row.promptMessageId,
        prompt: row.prompt,
        status: row.status,
        // Every place is taken, or the provider is busy: the page says so instead of "Thinking…".
        ...(row.status === "queued" && (row.waitingSince !== undefined || row.providerRetries) ? { waiting: true } : {}),
        ...(row.failureCode ? { failureCode: row.failureCode } : {}),
      }))
  },
})

export const cancelQueuedTurn = mutation({
  args: { turnId: v.id("askAITurns") },
  handler: async (ctx, { turnId }) => {
    const turn = await ctx.db.get(turnId)
    if (!turn) return
    const ownerSubject = await requireOwnerSubject(ctx)
    if (turn.ownerSubject !== ownerSubject) throw new Error("Ask AI turn not found")
    await requireOwnedThread(ctx, turn.threadId)
    if (turn.status !== "queued") throw new Error("Only queued turns can be cancelled")
    if (turn.budgetReservationId) await releaseUnstartedReservation(ctx, turn.budgetReservationId)
    await recordTurnOutcome(ctx, turn, "cancelled")
    await ctx.db.patch(turnId, { status: "cancelled", timeoutOutcome: "cancelled", waitingSince: undefined, updatedAt: Date.now() })
    if (turn.slotId) await releaseGenerationSlot(ctx, turnId)
    await refundAskAIMessage(ctx, turn.ownerSubject)
    await scheduleNextQueuedTurn(ctx, turn.threadId)
  },
})

export const retryFailedTurn = mutation({
  args: { turnId: v.id("askAITurns") },
  handler: async (ctx, { turnId }) => {
    const turn = await ctx.db.get(turnId)
    if (!turn) throw new Error("Ask AI turn not found")
    const ownerSubject = await requireOwnerSubject(ctx)
    // A stopped answer (cancelled) retries like a failed one; its stopped reply makes way for the new one.
    if (turn.ownerSubject !== ownerSubject || (turn.status !== "failed" && turn.status !== "cancelled"))
      throw new Error("Ask AI turn cannot be retried")
    await requireOwnedThread(ctx, turn.threadId)
    // Same gate as enqueue: a retry is a message (bot guard and the 50 a day), and waits for a slot like any turn.
    const budgetReservationId = await enforceAskAICostGate(ctx, ownerSubject, {
      // A retry counts toward the bot guard's pace, never its repeated-text rule: Retry after a failure repeats the words.
      message: { text: "", hasImages: false },
    })
    await ctx.db.patch(turnId, {
      status: "queued",
      timeoutOutcome: "pending",
      budgetReservationId,
      failureCode: undefined,
      providerRetries: undefined,
      answerRestarts: undefined,
      nextCapacityRetryAt: undefined,
      updatedAt: Date.now(),
    })
    // Only with no answer being written in the chat: that one's unsaved reply must stay.
    const writing =
      turn.status === "cancelled" &&
      (await ctx.db
        .query("askAITurns")
        .withIndex("by_thread_status_created", (q) => q.eq("threadId", turn.threadId).eq("status", "running"))
        .first())
    if (turn.status === "cancelled" && !writing) await discardStrayAssistantMessage(ctx, turn.threadId)
    await ctx.scheduler.runAfter(0, internal.askAIAgent.generateTurn, { turnId })
  },
})

const isAnswerText = (part: unknown) => {
  const chunk = part as { type?: unknown; delta?: unknown }
  return chunk?.type === "text-delta" && typeof chunk.delta === "string" && chunk.delta.trim().length > 0
}

/**
 * Whether the running attempt has already shown words of its answer: in a stream still being written, or in a message
 * saved since the attempt began (between the last word and the turn's completion the stream is over).
 */
async function answerHasWords(ctx: MutationCtx, turn: Doc<"askAITurns">, streamIds: readonly string[]): Promise<boolean> {
  for (const streamId of streamIds) {
    // One read returns a page of the stream; steps with long tool calls can fill the first before any word.
    for (let cursor: number | undefined = 0; cursor !== undefined; ) {
      const deltas: Array<{ end: number; parts: unknown[] }> = await ctx.runQuery(components.agent.streams.listDeltas, { threadId: turn.threadId, cursors: [{ streamId, cursor }] })
      if (deltas.some((delta) => delta.parts.some(isAnswerText))) return true
      cursor = deltas.at(-1)?.end
    }
  }
  const { page } = await ctx.runQuery(components.agent.messages.listMessagesByThreadId, {
    threadId: turn.threadId,
    order: "desc",
    paginationOpts: { cursor: null, numItems: 20 },
  })
  // `updatedAt` of a running turn is when it was claimed: an earlier attempt's stopped words are older.
  return page.some((message) => message._creationTime >= turn.updatedAt && message.message?.role === "assistant" && (message.text ?? "").trim() !== "")
}

export const cancelRunningTurn = mutation({
  args: { threadId: v.string() },
  handler: async (ctx, { threadId }) => {
    const { ownerSubject } = await requireOwnedThread(ctx, threadId)
    const running = await ctx.db
      .query("askAITurns")
      .withIndex("by_thread_status_created", (q) => q.eq("threadId", threadId).eq("status", "running"))
      .first()
    if (!running || running.ownerSubject !== ownerSubject) return false
    const streams = await listStreams(ctx, components.agent, { threadId, includeStatuses: ["streaming"] })
    const answered = await answerHasWords(ctx, running, streams.map((stream) => stream.streamId))
    await Promise.all(
      streams.map((stream) =>
        abortStream(ctx, components.agent, { streamId: stream.streamId, reason: "Cancelled by user" }),
      ),
    )
    await recordTurnOutcome(ctx, running, "cancelled")
    await releaseReservedTokens(ctx, running.budgetReservationId)
    await releaseGenerationSlot(ctx, running._id)
    await ctx.db.patch(running._id, { status: "cancelled", timeoutOutcome: "cancelled", ...(answered ? {} : { refundedAttempt: running.attempt }), updatedAt: Date.now() })
    // Stopped before its first word, the message is given back (Stop took 20 → 19). Once words arrived it counts:
    // a script read each answer, stopped it and never used up its day.
    if (!answered) {
      await refundAskAIMessage(ctx, running.ownerSubject)
      await recordAskAIEarlyStop(ctx, running.ownerSubject)
    }
    await scheduleNextQueuedTurn(ctx, threadId)
    return true
  },
})

export const completeGeneratedTurn = internalMutation({
  args: {
    turnId: v.id("askAITurns"),
    assistantMessageId: v.string(),
    budgetReservationId: v.optional(v.id("askAIBudgetReservations")),
    attempt: v.optional(v.number()),
    model: v.string(),
    usage: v.object({ inputTokens: v.number(), outputTokens: v.number(), totalTokens: v.number() }),
    // Explicit shape so the rich parts the UI renders are validated at the trust boundary.
    richParts: v.optional(
      v.object({
        sources: v.optional(
          v.array(
            v.object({
              domain: v.string(),
              title: v.string(),
              locator: v.string(),
              url: v.optional(v.string()),
              kind: v.optional(v.string()),
              version: v.optional(v.string()),
            }),
          ),
        ),
        usage: v.optional(v.object({ inputTokens: v.number(), outputTokens: v.number(), totalTokens: v.number() })),
        financialResults: v.optional(
          v.array(
            v.object({
              kind: v.union(
                v.literal("portfolio"),
                v.literal("market"),
                v.literal("pool"),
                v.literal("borrow_capacity"),
                v.literal("position_risk"),
                v.literal("engine_snapshot"),
                v.literal("simulate_borrow"),
                v.literal("stress_position"),
                v.literal("aave_reserve"),
                v.literal("aave_emode"),
                v.literal("aave_positions"),
                v.literal("aave_rewards"),
                v.literal("aave_preview"),
                v.literal("aave_governance"),
                v.literal("aave_hubs"),
                v.literal("action"),
                v.literal("swap"),
                v.literal("checkins"),
              ),
              // Supplied by Lane D on the tool result; optional until it ships.
              dataProvenance: v.optional(
                v.union(v.literal("connected_wallet"), v.literal("onchain")),
              ),
              // The tool's structured result verbatim; genuinely arbitrary shape.
              payload: v.any(),
            }),
          ),
        ),
        retrievalChunks: v.optional(
          v.array(
            v.object({
              title: v.string(),
              locator: v.string(),
              text: v.string(),
              score: v.optional(v.number()),
            }),
          ),
        ),
        visual: v.optional(
          v.object({
            label: v.string(),
            value: v.string(),
            delta: v.optional(v.string()),
            points: v.array(v.number()),
            kind: v.optional(v.literal("aave_apy")),
            timestamps: v.optional(v.array(v.number())),
            side: v.optional(v.union(v.literal("supply"), v.literal("borrow"))),
            window: v.optional(v.string()),
            asOf: v.optional(v.number()),
          }),
        ),
        // Typed widgets shown under the answer; today the CoinGecko price chart (lib/askAI/widgets.ts).
        widgets: v.optional(v.array(priceChartWidgetValidator)),
        // Deterministic mode-run (Risk / Stress / Returns), stored structurally like
        // financialResults.payload. Only written when the mode-runs flag is on.
        modeRun: v.optional(v.any()),
        // Figures in the answer that nothing the turn read accounts for (lib/askAI/grounding.ts).
        unverifiedFigures: v.optional(v.array(v.string())),
      }),
    ),
  },
  handler: async (ctx, { turnId, assistantMessageId, budgetReservationId, attempt, model, usage, richParts }) => {
    const turn = await ctx.db.get(turnId)
    if (!turn) throw new Error("Ask AI turn not found")
    const thread = await ctx.db
      .query("askAIThreads")
      .withIndex("by_thread", (q) => q.eq("threadId", turn.threadId))
      .unique()
    if (!thread || thread.ownerSubject !== turn.ownerSubject) throw new Error("Ask AI turn not found")
    // Cancelled while the stream was finishing: cancelRunningTurn already set the terminal
    // status, so never resurrect it as a completed answer. Mirrors the guard in failTurn.
    if (!isCurrentRun(turn, { budgetReservationId, attempt })) {
      // Stopped before a word (or timed out) and its message given back: the answer it wrote all the same goes too.
      if (attempt !== undefined && attempt <= (turn.refundedAttempt ?? 0))
        await ctx.runMutation(components.agent.messages.deleteByIds, { messageIds: [assistantMessageId] })
      return
    }
    const existingParts = await ctx.db
      .query("askAIMessageParts")
      .withIndex("by_message", (q) => q.eq("messageId", assistantMessageId))
      .unique()
    if (richParts && !existingParts)
      await ctx.db.insert("askAIMessageParts", {
        threadId: turn.threadId,
        messageId: assistantMessageId,
        // The model that wrote the answer: the input's status row names it.
        parts: { ...richParts, model },
        createdAt: Date.now(),
      })
    const existingUsage = await ctx.db
      .query("askAIUsage")
      .withIndex("by_message", (q) => q.eq("messageId", assistantMessageId))
      .unique()
    if (!existingUsage && !turn.budgetReservationId) {
      await ensureAskAIQuotaState(ctx, turn.ownerSubject, Date.now())
      await ctx.db.insert("askAIUsage", {
        ownerSubject: turn.ownerSubject,
        threadId: turn.threadId,
        messageId: assistantMessageId,
        model,
        provider: "openai",
        ...usage,
        createdAt: Date.now(),
      })
      await adjustAskAICostBucket(ctx, turn.ownerSubject, Date.now(), usage.totalTokens, 0)
    }
    const now = Date.now()
    await recordTurnOutcome(ctx, turn, "completed")
    await releaseGenerationSlot(ctx, turnId)
    await ctx.db.patch(turn._id, { status: "complete", timeoutOutcome: "completed", updatedAt: now })
    await ctx.db.patch(thread._id, { updatedAt: now })
    await scheduleNextQueuedTurn(ctx, turn.threadId)
  },
})

// A failed turn can leave saveStreamDeltas' partial/empty assistant message persisted, which
// the list query would return as a normal answer (Copy / feedback controls beside an error
// card). Remove any assistant message that never settled or has no visible text.
async function discardStrayAssistantMessage(ctx: MutationCtx, threadId: string) {
  const { page } = await listMessages(ctx, components.agent, {
    threadId,
    excludeToolMessages: true,
    paginationOpts: { cursor: null, numItems: 20 },
  })
  const stale: GenericId<"messages">[] = []
  for (const message of page) {
    if (message.message?.role !== "assistant") continue
    const settled = message.status === "success" && (message.text ?? "").trim().length > 0
    if (!settled) stale.push(message._id as GenericId<"messages">)
  }
  if (stale.length > 0) await ctx.runMutation(components.agent.messages.deleteByIds, { messageIds: stale })
}

export const failTurn = internalMutation({
  args: {
    turnId: v.id("askAITurns"),
    budgetReservationId: v.optional(v.id("askAIBudgetReservations")),
    attempt: v.optional(v.number()),
    failureCode: v.optional(v.literal("ASK_AI_NOT_CONFIGURED")),
  },
  handler: async (ctx, { turnId, budgetReservationId, attempt, failureCode }) => {
    const turn = await ctx.db.get(turnId)
    if (!turn || !isCurrentRun(turn, { budgetReservationId, attempt })) return
    if (await completeWithSavedAnswer(ctx, turn)) return
    await recordTurnOutcome(ctx, turn, "failed")
    await releaseReservedTokens(ctx, turn.budgetReservationId)
    await releaseGenerationSlot(ctx, turnId)
    await ctx.db.patch(turn._id, {
      status: "failed",
      timeoutOutcome: "failed",
      refundedAttempt: turn.attempt,
      updatedAt: Date.now(),
      ...(failureCode ? { failureCode } : {}),
    })
    await discardStrayAssistantMessage(ctx, turn.threadId)
    await refundAskAIMessage(ctx, turn.ownerSubject)
    await scheduleNextQueuedTurn(ctx, turn.threadId)
  },
})

// A failed answer gives its daily message back (capped at the limit) so a broken reply never uses up quota.
async function refundAskAIMessage(ctx: MutationCtx, ownerSubject: string) {
  const current = await currentMessagesWindow(ctx, ownerSubject, Date.now())
  // Never above the day's 50.
  if (current.value + 1 > ASK_AI_CONFIG.limits.messagesPerDay) return
  await askAIRateLimiter.limit(ctx, MESSAGES_DAILY, { key: ownerSubject, count: -1 })
}

const FEEDBACK_CATEGORIES = [
  "Helpful",
  "Incorrect",
  "Outdated data",
  "Not helpful",
  "Missing context",
  "Unsafe",
  "Other",
]

export const submitFeedback = mutation({
  args: { threadId: v.string(), messageId: v.string(), categories: v.array(v.string()), note: v.optional(v.string()) },
  handler: async (ctx, { threadId, messageId, categories, note }) => {
    const { ownerSubject } = await requireWritableThread(ctx, threadId)
    const messageParts = await ctx.db
      .query("askAIMessageParts")
      .withIndex("by_message", (q) => q.eq("messageId", messageId))
      .unique()
    if (!messageParts || messageParts.threadId !== threadId) throw new Error("Assistant message not found")
    const cleanCategories = [...new Set(categories)].filter((category) => FEEDBACK_CATEGORIES.includes(category))
    const cleanNote = note?.trim().slice(0, 1_000) || undefined
    if (cleanCategories.length === 0 && !cleanNote) throw new Error("Choose a reason or add a note")
    const existing = await ctx.db
      .query("askAIFeedback")
      .withIndex("by_owner_message", (q) => q.eq("ownerSubject", ownerSubject).eq("messageId", messageId))
      .unique()
    const now = Date.now()
    if (existing) {
      await ctx.db.patch(existing._id, { categories: cleanCategories, note: cleanNote, updatedAt: now })
      return existing._id
    }
    return await ctx.db.insert("askAIFeedback", {
      ownerSubject,
      threadId,
      messageId,
      categories: cleanCategories,
      note: cleanNote,
      createdAt: now,
      updatedAt: now,
    })
  },
})

/**
 * What became of an answer's action card, kept with the answer so every device shows it: a run claimed on "yes"
 * ("running"), its receipt ("done") or a "no" ("cancelled"). `index` counts the answer's cards in order. A done card
 * never runs again: a second claim is refused (lib/askAI/actionTools.ts nextProposalOutcome).
 */
export const recordProposalOutcome = mutation({
  args: {
    messageId: v.string(),
    index: v.number(),
    status: v.union(v.literal("running"), v.literal("done"), v.literal("cancelled"), v.literal("pending")),
    label: v.optional(v.string()),
    fee: v.optional(v.string()),
  },
  handler: async (ctx, { messageId, index, status, label, fee }) => {
    const row = await ctx.db
      .query("askAIMessageParts")
      .withIndex("by_message", (q) => q.eq("messageId", messageId))
      .unique()
    if (!row) throw new Error("Assistant message not found")
    await requireWritableThread(ctx, row.threadId)
    const parts = (row.parts && typeof row.parts === "object" ? row.parts : {}) as Record<string, unknown>
    const cards = (Array.isArray(parts.financialResults) ? parts.financialResults : []).filter(
      (entry) => entry && typeof entry === "object" && ["action", "swap"].includes((entry as { kind?: unknown }).kind as string),
    ).length
    if (!Number.isInteger(index) || index < 0 || index >= cards) throw new Error("Action card not found")
    const outcomes = { ...((parts.proposalOutcomes ?? {}) as Record<string, ProposalOutcome>) }
    const result = nextProposalOutcome(outcomes[String(index)], { status, label: label?.trim().slice(0, 120) || undefined, fee: fee?.trim().slice(0, 40) || undefined }, Date.now())
    if (result.ok) await ctx.db.patch(row._id, { parts: { ...parts, proposalOutcomes: { ...outcomes, [String(index)]: result.outcome } } })
    return result
  },
})

export const feedbackReport = internalQuery({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    const rows = await ctx.db
      .query("askAIFeedback")
      .withIndex("by_created_at")
      .order("desc")
      .take(Math.min(limit ?? 100, 500))
    const categories = Object.fromEntries(FEEDBACK_CATEGORIES.map((category) => [category, 0]))
    const daily: Record<string, number> = {}
    for (const row of rows)
      for (const category of row.categories) categories[category] = (categories[category] ?? 0) + 1
    for (const row of rows) {
      const day = new Date(row.createdAt).toISOString().slice(0, 10)
      daily[day] = (daily[day] ?? 0) + 1
    }
    const enrichedRows = await Promise.all(
      rows.map(async (row) => {
        const [thread, usage] = await Promise.all([
          ctx.db
            .query("askAIThreads")
            .withIndex("by_thread", (q) => q.eq("threadId", row.threadId))
            .unique(),
          ctx.db
            .query("askAIUsage")
            .withIndex("by_message", (q) => q.eq("messageId", row.messageId))
            .unique(),
        ])
        return {
          ...row,
          threadTitle: thread?.title ?? "Deleted thread",
          model: usage?.model,
          provider: usage?.provider,
          totalTokens: usage?.totalTokens,
        }
      }),
    )
    return { total: rows.length, categories, daily, rows: enrichedRows }
  },
})

export const archive = mutation({
  args: { threadId: v.string() },
  handler: async (ctx, { threadId }) => {
    const { thread } = await requireWritableThread(ctx, threadId)
    await ctx.db.patch(thread._id, { status: "archived", updatedAt: Date.now() })
  },
})

function cleanThreadTitle(value: string) {
  const title = value
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  if (!title || title.length > 80) throw new Error("Thread title must contain 1 to 80 characters")
  return title
}

/**
 * Removes one chat for its owner: it disappears from their list, search and links, but nothing is erased. The thread,
 * its messages, rich parts, turns and images all stay stored as a record (deleted and archived
 * chats are kept to study from).
 */
export const forget = mutation({
  args: { threadId: v.string() },
  handler: async (ctx, { threadId }) => {
    const { thread } = await requireWritableThread(ctx, threadId)
    const busy = await ctx.db
      .query("askAITurns")
      .withIndex("by_thread_status_created", (q) => q.eq("threadId", threadId).eq("status", "running"))
      .first()
    if (busy) return { forgotten: false }
    const now = Date.now()
    await ctx.db.patch(thread._id, { status: "deleted", deletedAt: now, updatedAt: now })
    await stopSharesOf(ctx, threadId, now)
    return { forgotten: true }
  },
})

export const rename = mutation({
  args: { threadId: v.string(), title: v.string() },
  handler: async (ctx, { threadId, title }) => {
    const { thread } = await requireWritableThread(ctx, threadId)
    const nextTitle = cleanThreadTitle(title)
    // `updatedAt` stays: a new name is not a new message, and the chat keeps its place in the list.
    await ctx.db.patch(thread._id, { title: nextTitle })
    return { threadId, title: nextTitle }
  },
})

export const unarchive = mutation({
  args: { threadId: v.string() },
  handler: async (ctx, { threadId }) => {
    const { thread } = await requireWritableThread(ctx, threadId)
    await ctx.db.patch(thread._id, { status: "active", updatedAt: Date.now() })
  },
})

// Projects: a person's named groups of chats, one network each. No cap on projects or on the chats in one; a deleted project is only hidden and
// its chats go back to Recents. No chat or image is ever deleted here.

const PROJECT_NOT_FOUND = "Project not found"
const PROJECT_OTHER_NETWORK = "That project is on another network"
/** Chats one delete call moves back to Recents; a larger project continues in a scheduled run. */
const PROJECT_RELEASE_BATCH = 200

/** A project's name: one line, 1 to 80 characters, as a chat's title (cleanThreadTitle). */
function cleanProjectName(value: string) {
  const name = value
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  if (!name || name.length > 80) throw new Error("Project name must contain 1 to 80 characters")
  return name
}

/** The caller's live project, or "Project not found" (another person's, a deleted one, or none). */
async function requireOwnedProject(ctx: AskAICtx, ownerSubject: string, projectId: Id<"askAIProjects">) {
  const project = await ctx.db.get(projectId)
  if (!project || project.ownerSubject !== ownerSubject || project.status !== "active") throw new Error(PROJECT_NOT_FOUND)
  return project
}

/** The network a chat lists on: its own, or for a chat from before chats carried one, its owner's likely one. */
function threadNetworkOf(thread: { ownerSubject: string; network?: AskAINetwork }): AskAINetwork {
  return thread.network ?? legacyNetworkOf(thread.ownerSubject)
}

/** The caller's projects on this network, the most recently used first. */
export const listProjects = query({
  args: { network: askAINetworkValidator },
  handler: async (ctx, { network }) => {
    const ownerSubject = await ownerSubjectIfAny(ctx)
    if (!ownerSubject) return []
    const rows = await ctx.db
      .query("askAIProjects")
      .withIndex("by_owner_network_status_updated", (q) =>
        q.eq("ownerSubject", ownerSubject).eq("network", network).eq("status", "active"),
      )
      .order("desc")
      .collect()
    return rows.map((row) => ({ projectId: row._id, name: row.name, createdAt: row.createdAt, updatedAt: row.updatedAt }))
  },
})

/** A project's open chats, the most recent first (its archived ones stay under Archived). */
export const projectThreads = query({
  args: { projectId: v.id("askAIProjects"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { projectId, paginationOpts }) => {
    const ownerSubject = await requireOwnerSubject(ctx)
    await requireOwnedProject(ctx, ownerSubject, projectId)
    return await ctx.db
      .query("askAIThreads")
      .withIndex("by_project_status_updated", (q) => q.eq("projectId", projectId).eq("status", "active"))
      .order("desc")
      .filter((q) => q.eq(q.field("ownerSubject"), ownerSubject))
      .paginate(paginationOpts)
  },
})

export const createProject = mutation({
  args: { name: v.string(), network: askAINetworkValidator },
  handler: async (ctx, { name, network }) => {
    const ownerSubject = await requireWritingOwner(ctx)
    const cleaned = cleanProjectName(name)
    const now = Date.now()
    const projectId = await ctx.db.insert("askAIProjects", {
      ownerSubject,
      name: cleaned,
      network,
      status: "active",
      createdAt: now,
      updatedAt: now,
    })
    return { projectId, name: cleaned }
  },
})

export const renameProject = mutation({
  args: { projectId: v.id("askAIProjects"), name: v.string() },
  handler: async (ctx, { projectId, name }) => {
    const ownerSubject = await requireWritingOwner(ctx)
    await requireOwnedProject(ctx, ownerSubject, projectId)
    const cleaned = cleanProjectName(name)
    await ctx.db.patch(projectId, { name: cleaned, updatedAt: Date.now() })
    return { projectId, name: cleaned }
  },
})

/** Moves up to one batch of a deleted project's chats back to Recents; schedules itself for the rest. */
async function releaseProjectChatsBatch(ctx: MutationCtx, projectId: Id<"askAIProjects">): Promise<number> {
  const rows = await ctx.db
    .query("askAIThreads")
    .withIndex("by_project_status_updated", (q) => q.eq("projectId", projectId))
    .take(PROJECT_RELEASE_BATCH)
  for (const row of rows) await ctx.db.patch(row._id, { projectId: undefined })
  if (rows.length === PROJECT_RELEASE_BATCH)
    await ctx.scheduler.runAfter(0, internal.askAI.releaseProjectChats, { projectId })
  return rows.length
}

/**
 * Deletes a project for its owner: the project is only hidden ("deleted", kept as a record) and every chat in it goes
 * back to Recents. No chat, message or image is deleted.
 */
export const deleteProject = mutation({
  args: { projectId: v.id("askAIProjects") },
  handler: async (ctx, { projectId }) => {
    const ownerSubject = await requireWritingOwner(ctx)
    await requireOwnedProject(ctx, ownerSubject, projectId)
    const now = Date.now()
    await ctx.db.patch(projectId, { status: "deleted", deletedAt: now, updatedAt: now })
    const released = await releaseProjectChatsBatch(ctx, projectId)
    return { deleted: true, released }
  },
})

export const releaseProjectChats = internalMutation({
  args: { projectId: v.id("askAIProjects") },
  handler: async (ctx, { projectId }): Promise<number> => {
    const project = await ctx.db.get(projectId)
    // Only a deleted project's chats move: a live one keeps them.
    if (!project || project.status !== "deleted") return 0
    return await releaseProjectChatsBatch(ctx, projectId)
  },
})

/** Moves one of the caller's chats into one of their projects on the same network, or (null) back to Recents. */
export const moveThreadToProject = mutation({
  args: { threadId: v.string(), projectId: v.union(v.id("askAIProjects"), v.null()) },
  handler: async (ctx, { threadId, projectId }) => {
    const { ownerSubject, thread } = await requireWritableThread(ctx, threadId)
    if (projectId === null) {
      if (thread.projectId) await ctx.db.patch(thread._id, { projectId: undefined })
      return { threadId, projectId: null }
    }
    const project = await requireOwnedProject(ctx, ownerSubject, projectId)
    if (project.network !== threadNetworkOf(thread)) throw new Error(PROJECT_OTHER_NETWORK)
    await ctx.db.patch(thread._id, { projectId })
    await ctx.db.patch(projectId, { updatedAt: Date.now() })
    return { threadId, projectId }
  },
})

/** Settle the specific attempt, even when its turn was cancelled or retried. */
export const settleBudgetReservation = internalMutation({
  args: {
    reservationId: v.id("askAIBudgetReservations"),
    threadId: v.string(),
    model: v.string(),
    /** Unread: a turn still running from before a deploy sends it. */
    complete: v.optional(v.boolean()),
    usage: v.object({ inputTokens: v.number(), outputTokens: v.number(), totalTokens: v.number() }),
  },
  handler: async (ctx, { reservationId, threadId, model, usage }) => {
    const reservation = await ctx.db.get(reservationId)
    if (!reservation || reservation.settled) return
    if (Object.values(usage).some((value) => !Number.isSafeInteger(value) || value < 0))
      throw Error("Invalid token usage")
    await ensureAskAIQuotaState(ctx, reservation.ownerSubject, Date.now())
    await ctx.db.insert("askAIUsage", {
      ownerSubject: reservation.ownerSubject,
      threadId,
      messageId: String(reservationId),
      model,
      provider: "openai",
      ...usage,
      createdAt: reservation.createdAt,
    })
    // The rest is released whether the answer finished or failed: tokens are counted, never a limit, and two failed
    // turns read as 50,000 used beside no message used.
    await ctx.db.patch(reservationId, { tokens: 0, settled: true })
    await adjustAskAICostBucket(
      ctx,
      reservation.ownerSubject,
      reservation.createdAt,
      usage.totalTokens,
      -reservation.tokens,
    )
  },
})

/**
 * How many of a guest's messages today have already been counted on a wallet, so a repeated claim never counts one
 * twice. A tally, not a limit: its rate only has to stay above any day's count. Same 00:00 UTC day as the daily count.
 */
const GUEST_CARRIED = "guestMessagesCarried"
const GUEST_CARRY_TALLY = 1_000_000
const guestCarryTally = new RateLimiter(components.rateLimiter, {
  [GUEST_CARRIED]: { kind: "fixed window", rate: GUEST_CARRY_TALLY, period: 24 * 60 * 60 * 1_000, start: 0 },
})

/**
 * A guest's messages today count toward the wallet's daily messages once the guest connects that wallet: asking as a
 * guest and then connecting never gives a second day's worth. Only what was not carried before is
 * added, and never past the wallet's day. Returns how many were added.
 */
export async function carryGuestMessages(ctx: MutationCtx, guestSubject: string, wallet: string, now = Date.now()): Promise<number> {
  const limit = ASK_AI_CONFIG.limits.messagesPerDay
  const guest = await currentMessagesWindow(ctx, guestSubject, now)
  const usedToday = Math.max(0, Math.min(limit, Math.round(limit - guest.value)))
  if (usedToday === 0) return 0
  const tally = await guestCarryTally.getValue(ctx, GUEST_CARRIED, { key: guestSubject })
  const alreadyCarried = Math.max(0, Math.round(GUEST_CARRY_TALLY - calculateRateLimit(tally, tally.config, now).value))
  const toCarry = usedToday - alreadyCarried
  if (toCarry <= 0) return 0
  await guestCarryTally.limit(ctx, GUEST_CARRIED, { key: guestSubject, count: toCarry })
  const walletLeft = Math.max(0, Math.floor((await currentMessagesWindow(ctx, wallet, now)).value))
  const count = Math.min(toCarry, walletLeft)
  if (count > 0) await askAIRateLimiter.limit(ctx, MESSAGES_DAILY, { key: wallet, count })
  return count
}

/** Prefix of the subject a guest Ask AI session carries (`ask-guest:<uuid>`). */
const GUEST_SUBJECT_PREFIX = "ask-guest:"
const GUEST_SUBJECT_MAX = 200
/** How far ahead a claim proof may expire: the web app signs one for each sign-in. */
const CLAIM_PROOF_MAX_AHEAD_MS = 10 * 60 * 1_000
/** Rows one claim call moves at most; a larger guest history takes further calls until `done`. */
const CLAIM_BATCH = 200

/**
 * Moves a guest's Ask AI history to the signed-in wallet, so threads started before sign-in stay with the wallet.
 * The web app holds the guest session and signs `proof` = hex HMAC-SHA256(ASK_AI_CLAIM_SECRET,
 * `${guestSubject}.${wallet}.${expiresAt}`), wallet lower-cased, `expiresAt` in ms at most 10 minutes ahead. Threads
 * (with the message store's thread owner), share links, projects, turns, feedback and usage rows move, at
 * most 200 per call: call again until `done`.
 * A repeated call moves nothing more.
 */
export const claimGuestThreads = mutation({
  args: { guestSubject: v.string(), expiresAt: v.number(), proof: v.string() },
  handler: async (ctx, { guestSubject, expiresAt, proof }): Promise<{ moved: number; done: boolean }> => {
    const session = await getSessionWallet(ctx)
    if (!session) throw codedError("UNAUTHENTICATED: connect a wallet and sign in to keep your Ask AI chats.")
    const wallet = normalizeWallet(session)
    const secret = process.env.ASK_AI_CLAIM_SECRET
    if (!secret) throw codedError("ASK_AI_CLAIM_UNAVAILABLE: guest chats cannot be moved right now.")
    if (!guestSubject.startsWith(GUEST_SUBJECT_PREFIX) || guestSubject.length <= GUEST_SUBJECT_PREFIX.length || guestSubject.length > GUEST_SUBJECT_MAX) {
      throw codedError("ASK_AI_CLAIM_INVALID: not a guest session.")
    }
    const now = Date.now()
    if (!Number.isFinite(expiresAt) || expiresAt <= now || expiresAt > now + CLAIM_PROOF_MAX_AHEAD_MS) {
      throw codedError("ASK_AI_CLAIM_EXPIRED: sign in again to keep your Ask AI chats.")
    }
    const expected = await hmacHex(secret, `${guestSubject}.${wallet}.${expiresAt}`)
    if (!safeEqual(proof.toLowerCase(), expected)) throw codedError("ASK_AI_CLAIM_INVALID: the claim proof does not match.")
    // The guest's messages today now count on the wallet's day (only those not counted before: every call is safe).
    await carryGuestMessages(ctx, guestSubject, wallet, now)

    let moved = await claimGuestShares(ctx, guestSubject, wallet, CLAIM_BATCH)
    let budget = CLAIM_BATCH - moved
    if (budget === 0) return { moved, done: false }
    const threads = await ctx.db
      .query("askAIThreads")
      .withIndex("by_owner_status_updated", (q) => q.eq("ownerSubject", guestSubject))
      .take(budget)
    const moveTurn = async (turn: Doc<"askAITurns">) => {
      const requestId = turn.clientRequestId
      // A request id the wallet already used would make its idempotency lookup ambiguous: the moved turn drops it.
      const clash =
        requestId !== undefined &&
        (await ctx.db
          .query("askAITurns")
          .withIndex("by_owner_request", (q) => q.eq("ownerSubject", wallet).eq("clientRequestId", requestId))
          .first()) !== null
      await ctx.db.patch(turn._id, { ownerSubject: wallet, wallet, ...(clash ? { clientRequestId: undefined } : {}) })
    }
    for (const thread of threads) {
      await ctx.db.patch(thread._id, { ownerSubject: wallet })
      await updateThreadMetadata(ctx, components.agent, { threadId: thread.threadId, patch: { userId: wallet } })
      // The chat's open messages move in the same step: between two calls they had another owner than their chat, which
      // cancelled the waiting ones and failed the running one.
      for (const status of ["running", "queued"] as const)
        for (const turn of await ctx.db
          .query("askAITurns")
          .withIndex("by_thread_status_created", (q) => q.eq("threadId", thread.threadId).eq("status", status))
          .take(QUEUED_TURNS_READ_LIMIT))
          if (turn.ownerSubject === guestSubject) {
            await moveTurn(turn)
            moved += 1
          }
    }
    moved += threads.length
    budget -= threads.length
    if (budget === 0) return { moved, done: false }

    // The guest's projects go with their chats, so a moved chat stays in its project.
    const projects = await ctx.db
      .query("askAIProjects")
      .withIndex("by_owner_network_status_updated", (q) => q.eq("ownerSubject", guestSubject))
      .take(budget)
    for (const project of projects) await ctx.db.patch(project._id, { ownerSubject: wallet })
    moved += projects.length
    budget -= projects.length
    if (budget === 0) return { moved, done: false }

    const turns = await ctx.db
      .query("askAITurns")
      .withIndex("by_owner_request", (q) => q.eq("ownerSubject", guestSubject))
      .take(budget)
    for (const turn of turns) await moveTurn(turn)
    moved += turns.length
    budget -= turns.length
    if (budget === 0) return { moved, done: false }

    const feedback = await ctx.db
      .query("askAIFeedback")
      .withIndex("by_owner_message", (q) => q.eq("ownerSubject", guestSubject))
      .take(budget)
    for (const row of feedback) await ctx.db.patch(row._id, { ownerSubject: wallet })
    moved += feedback.length
    budget -= feedback.length
    if (budget === 0) return { moved, done: false }

    const usage = await ctx.db
      .query("askAIUsage")
      .withIndex("by_owner_created", (q) => q.eq("ownerSubject", guestSubject))
      .take(budget)
    for (const row of usage) await ctx.db.patch(row._id, { ownerSubject: wallet })
    moved += usage.length
    budget -= usage.length
    return { moved, done: budget > 0 }
  },
})
