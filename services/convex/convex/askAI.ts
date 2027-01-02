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
import { assertPageChartBounds, pageChartValidator } from "./lib/askAI/utilizationChart"
import { askAIMentionsValidator, cleanMentions } from "./lib/askAI/mentions"
import { answerPlanValidator } from "./lib/askAI/answerPlan"
import { askerValidator, cleanAsker, personalPartsValidator, type PersonalParts, type PersonalState } from "./lib/askAI/personalTouch"
import { titleFromPrompt, UNNAMED_THREAD } from "./lib/askAI/threadTitle"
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
  recordAskAIVoice,
  networkHashOf,
  recordAskAIMessage,
  recordGuestOrigin,
} from "./lib/askAI/botGuard"
import { jobHasTakers, releaseGenerationSlot, shardsInUse, takeGenerationSlot, takeNextTurn, tidyShard } from "./lib/askAI/generationSlots"
import { saveTurnSnapshot, turnSnapshot } from "./lib/askAI/turnSnapshot"
import { withoutProviderData } from "./lib/askAI/providerData"
import { stoppedAnswerOf, type StoppedAnswer } from "./lib/askAI/resume"
import { normalizeWallet, tryNormalizeWallet } from "./lib/wallet"
import { emailSettings } from "./lib/supportEmail"

type AskAICtx = QueryCtx | MutationCtx

const MESSAGES_DAILY = "messagesDaily"

/** Ask AI's one limit: 50 messages a day per person (a guest session or a wallet). */
const askAIRateLimiter = new RateLimiter(components.rateLimiter, {
  [MESSAGES_DAILY]: {
    kind: "fixed window",
    rate: ASK_AI_CONFIG.limits.messagesPerDay,
    period: 24 * 60 * 60 * 1_000,
    // Windows start at 00:00 UTC: with no start the limiter picks a random one for a new key, so the quota's "Resets at" moved after the first message.
    start: 0,
  },
})

/** No count limit; each file is checked when the question is sent (50 MB a file and a message), and an upload that is not one Ask AI takes, or that no question carries after a day, is swept (sweepStrayUploads). */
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

/** Checks the files a question carries (any number): each an upload of a type Ask AI takes (ASK_AI_FILE_TYPES), at most 50 MB, all of them 50 MB at most together (OpenAI's limits), and not claimed by another asker. */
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

async function defaultFilesPrompt(ctx: MutationCtx, ids: readonly Id<"_storage">[]) {
  for (const id of ids) {
    const file = await ctx.db.system.get(id)
    if (file && !isAskAIImageType(baseContentType(file.contentType))) return ASK_AI_IMAGE_LIMITS.defaultFilePrompt
  }
  return ASK_AI_IMAGE_LIMITS.defaultPrompt
}

/** How far back each hourly sweep looks (crons.ts runs it every hour, so each upload is seen about three times). */
const STRAY_UPLOAD_WINDOW_MS = 3 * 60 * 60 * 1_000
/** How old an upload no question carries must be before it is deleted, whatever its type: a file that was attached and never sent. */
export const UNSENT_UPLOAD_AGE_MS = 24 * 60 * 60 * 1_000
/** Uploads one sweep run reads; a full page schedules the next run from where it stopped. */
const STRAY_UPLOAD_PAGE = 200

/**
 * One page of the sweep, from `after`. The recent pass deletes an unclaimed file Ask AI would never take (off-list type or over
 * 50 MB). The aged pass reads only files older than UNSENT_UPLOAD_AGE_MS and deletes any no question claimed. A file with an
 * `askAIImages` row (every file a sent question carries) is never deleted.
 */
async function sweepUploadPage(ctx: MutationCtx, after: number, aged: boolean) {
  const until = aged ? Date.now() - UNSENT_UPLOAD_AGE_MS : Date.now()
  const page = await ctx.db.system
    .query("_storage")
    .withIndex("by_creation_time", (q) => q.gt("_creationTime", after).lte("_creationTime", until))
    .take(STRAY_UPLOAD_PAGE)
  let deleted = 0
  for (const file of page) {
    if (!aged && isAskAIFileType(file.contentType) && file.size <= ASK_AI_IMAGE_LIMITS.maxBytes) continue
    const claim = await ctx.db.query("askAIImages").withIndex("by_storage", (q) => q.eq("storageId", file._id)).first()
    if (claim) continue
    await ctx.storage.delete(file._id)
    deleted += 1
  }
  const last = page.at(-1)
  if (page.length === STRAY_UPLOAD_PAGE && last)
    await ctx.scheduler.runAfter(0, internal.askAI.sweepStrayUploads, { after: last._creationTime, ...(aged ? { aged: true } : {}) })
  return { scanned: page.length, deleted }
}

/** Deletes uploads no question claimed: at once when Ask AI would never take them, and any other once it is a day old. With `after`, runs one pass (`aged` picks which) from there. */
export const sweepStrayUploads = internalMutation({
  args: { after: v.optional(v.number()), aged: v.optional(v.boolean()) },
  handler: async (ctx, { after, aged }) => {
    if (after !== undefined) return await sweepUploadPage(ctx, after, aged === true)
    const now = Date.now()
    const recent = await sweepUploadPage(ctx, now - STRAY_UPLOAD_WINDOW_MS, false)
    const old = await sweepUploadPage(ctx, now - UNSENT_UPLOAD_AGE_MS - STRAY_UPLOAD_WINDOW_MS, true)
    return { scanned: recent.scanned + old.scanned, deleted: recent.deleted + old.deleted }
  },
})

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

// User-facing throws MUST be ConvexError: the friendly message then survives Convex's production error redaction and the client renders error.data.message.
type AskAIErrorCode = "ASK_AI_GENERATION_FAILED" | "ASK_AI_RATE_LIMITED" | "ASK_AI_UNAVAILABLE" | "ASK_AI_ATTACHMENT_REFUSED"

/** How long a running turn may go without a sign of life (touchRunningTurn) before it is failed. */
export const ASK_AI_RUNNING_TIMEOUT_MS = 90_000
/** Read bounds only (how many saved rows one query returns), never a limit on what a person sends. */
const MESSAGE_PARTS_READ_LIMIT = 500
const MAX_FAILED_TURNS_IN_QUEUE = 50
/** The last cancelled turns read to find the chat's stopped answer among questions taken out of the queue. */
const CANCELLED_TURNS_READ_LIMIT = 50
const QUEUED_TURNS_READ_LIMIT = ASK_AI_CONFIG.limits.messagesPerDay
/** Never a refusal: a turn over either waits in its queue and starts when a slot frees (claimQueuedTurn retries it with backoff), so OpenAI's rate limits are not hit by a burst. */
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

/** The single atomic gate for EVERY turn submission entry point (enqueue and Retry), before any message or turn row is persisted: the bot guard's pause, then the person's 50 messages a day. */
async function enforceAskAICostGate(
  ctx: MutationCtx,
  ownerSubject: string,
  options: { message: { text: string; hasImages: boolean } },
) {
  const now = Date.now()
  await assertAskAINotPaused(ctx, ownerSubject, now)
  await ensureAskAIQuotaState(ctx, ownerSubject, now)
  // The rate limiter throws its own ConvexError ({ kind: "RateLimited", … }); re-mapped to the shared Ask AI error shape so the client gets a friendly, redaction-safe message.
  try {
    // Counted under the sender alone: one guest session or one wallet, never a network or a device.
    await askAIRateLimiter.limit(ctx, MESSAGES_DAILY, { key: ownerSubject, throws: true })
  } catch (error) {
    if (isRateLimitError(error)) throw askAIError("ASK_AI_RATE_LIMITED", ASK_AI_DAILY_LIMIT_MESSAGE)
    throw error
  }
  // Counted only after every check passed; a bot-speed sender is paused from its next message on.
  await recordAskAIMessage(ctx, ownerSubject, options.message, now)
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

async function currentMessagesWindow(ctx: AskAICtx, ownerSubject: string, now: number) {
  const stored = await askAIRateLimiter.getValue(ctx, MESSAGES_DAILY, { key: ownerSubject })
  const { value, ts } = calculateRateLimit(stored, stored.config, now)
  return { value, ts }
}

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
  // The ledger is authoritative.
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

async function releaseReservedTokens(ctx: MutationCtx, reservationId: Id<"askAIBudgetReservations"> | undefined) {
  const reservation = reservationId && (await ctx.db.get(reservationId))
  if (!reservation || reservation.settled || reservation.tokens === 0) return
  await ensureAskAIQuotaState(ctx, reservation.ownerSubject, Date.now())
  await ctx.db.patch(reservation._id, { tokens: 0 })
  await adjustAskAICostBucket(ctx, reservation.ownerSubject, reservation.createdAt, 0, -reservation.tokens)
}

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

/** An ended wallet sign-in still says so. */
export async function ownerSubjectIfAny(ctx: AskAICtx): Promise<string | null> {
  return (await getSessionIdentity(ctx))?.subject || null
}

/** The caller, for a write that spends no message (a new chat, a rename, a pin, feedback): held to the shared write budget (writeRateLimit.ts), far above any person's pace, so a script cannot fill the tables. */
export async function requireWritingOwner(ctx: MutationCtx): Promise<string> {
  const ownerSubject = await requireOwnerSubject(ctx)
  await consumeWriteBudget(ctx, `subject:${ownerSubject}`)
  return ownerSubject
}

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
  if (!thread || thread.ownerSubject !== ownerSubject || (thread.status === "deleted" && !withDeleted))
    throw new Error("Thread not found")
  return { ownerSubject, thread }
}

export const requireOwnedThread = (ctx: AskAICtx, threadId: string) => ownedThread(ctx, threadId)

/** For the two live reads the open chat stands on: false for a chat its owner deleted meanwhile. They then answer empty instead of throwing, which would crash the page another tab has it open in. */
async function openChatIsReadable(ctx: AskAICtx, threadId: string): Promise<boolean> {
  return (await ownedThread(ctx, threadId, true)).thread.status !== "deleted"
}

export const askAINetworkValidator = v.union(v.literal("sandbox"), v.literal("sepolia"))
export type AskAINetwork = "sandbox" | "sepolia"

/** The network a chat without one was started on. A chat's network only says where it began: one person has one chat list on every network. */
function legacyNetworkOf(ownerSubject: string): AskAINetwork {
  return ownerSubject.startsWith("ask-guest:") ? "sandbox" : "sepolia"
}

type NewThread = { network?: AskAINetwork; projectId?: Id<"askAIProjects"> }

async function openThread(ctx: MutationCtx, ownerSubject: string, { network, projectId }: NewThread) {
  if (projectId) await requireOwnedProject(ctx, ownerSubject, projectId)
  // No cap on chats, per person or app-wide: only the 50 messages a day limit Ask AI.
  const title = UNNAMED_THREAD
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

export const create = mutation({
  args: { network: v.optional(askAINetworkValidator), projectId: v.optional(v.id("askAIProjects")) },
  handler: async (ctx, args) => {
    const { rowId: _rowId, ...thread } = await openThread(ctx, await requireWritingOwner(ctx), args)
    return thread
  },
})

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

/** How many messages one search reads: a person's best matches, never all they wrote. */
const SEARCHED_MESSAGES = 40

/** The line of a message a search result shows: from a little before the first word searched for, in plain text. */
export function searchSnippet(text: string, needle: string, length = 140): string {
  const plain = text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`#>|]+/g, " ").replace(/\s+/g, " ").trim()
  const lower = plain.toLowerCase()
  const at = needle
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => lower.indexOf(word))
    .filter((index) => index >= 0)
    .sort((a, b) => a - b)[0]
  if (at === undefined || at < 30) return plain.slice(0, length)
  const start = plain.lastIndexOf(" ", at - 20) + 1
  return `…${plain.slice(start, start + length - 1)}`
}

export const searchThreads = query({
  /** `network` is taken from pages built before the one chat list, and not used. */
  args: { query: v.string(), network: v.optional(askAINetworkValidator) },
  handler: async (ctx, { query: text }) => {
    const needle = text.trim().slice(0, 200)
    if (!needle) return []
    const ownerSubject = await requireOwnerSubject(ctx)
    const [titled, turns, said] = await Promise.all([
      ctx.db
        .query("askAIThreads")
        .withSearchIndex("search_title", (q) => q.search("title", needle).eq("ownerSubject", ownerSubject).eq("status", "active"))
        .take(50),
      ctx.db
        .query("askAITurns")
        .withSearchIndex("search_prompt", (q) => q.search("prompt", needle).eq("ownerSubject", ownerSubject))
        .take(50),
      // The words of every message, the answers' too ("health" finds a chat whose answers say "health factor"), through the messages' own search index.
      ctx
        .runQuery(components.agent.messages.textSearch, { searchAllMessagesForUserId: ownerSubject, text: needle, limit: SEARCHED_MESSAGES })
        .catch(() => []),
    ])
    const seen = new Set<string>()
    const hits: { threadId: string; title: string; updatedAt: number; snippet?: string }[] = []
    const add = (thread: Doc<"askAIThreads">, snippet?: string) => {
      if (thread.status !== "active") return
      hits.push({ threadId: thread.threadId, title: thread.title, updatedAt: thread.updatedAt, ...(snippet ? { snippet } : {}) })
    }
    for (const turn of turns) {
      if (seen.has(turn.threadId)) continue
      seen.add(turn.threadId)
      const thread = await ctx.db
        .query("askAIThreads")
        .withIndex("by_thread", (q) => q.eq("threadId", turn.threadId))
        .first()
      if (thread) add(thread, turn.prompt.slice(0, 140))
    }
    for (const message of said) {
      if (seen.has(message.threadId) || message.status !== "success" || !message.text?.trim()) continue
      seen.add(message.threadId)
      const thread = await ctx.db
        .query("askAIThreads")
        .withIndex("by_thread", (q) => q.eq("threadId", message.threadId))
        .first()
      // Only the caller's own chat: a message's user is who wrote in it, the chat's owner is who holds it now.
      if (thread && thread.ownerSubject === ownerSubject) add(thread, searchSnippet(message.text, needle))
    }
    for (const thread of titled) if (!seen.has(thread.threadId)) add(thread)
    return hits.slice(0, 20)
  },
})

export const listPage = query({
  args: {
    status: v.union(v.literal("active"), v.literal("archived")),
    paginationOpts: paginationOptsValidator,
    /** Taken from pages built before the one chat list, and not used: a person's chats from every network list together. */
    network: v.optional(askAINetworkValidator),
  },
  handler: async (ctx, { status, paginationOpts }) => {
    const ownerSubject = await ownerSubjectIfAny(ctx)
    if (!ownerSubject) return { page: [], isDone: true, continueCursor: "" }
    return await ctx.db
      .query("askAIThreads")
      .withIndex("by_owner_status_updated", (q) => q.eq("ownerSubject", ownerSubject).eq("status", status))
      .order("desc")
      .paginate(paginationOpts)
  },
})

/** The stream cursors a page may read: this chat's own. The agent component reads any stream id it is given, whichever chat it belongs to, so another person's answer is refused here. */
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
    // Hot path: re-runs on every (throttled) stream delta, so it must return ONLY the streamed text.
    const streamOnly = args.streamArgs !== undefined && args.paginationOpts.numItems === 0
    const [result, streams] = await Promise.all([
      streamOnly ? { page: [], isDone: true, continueCursor: "" } : listUIMessages(ctx, components.agent, args),
      ownStreams(ctx, args.threadId, args.streamArgs).then((streamArgs) => syncStreams(ctx, components.agent, { ...args, streamArgs })),
    ])
    return withoutProviderData({ ...result, streams })
  },
})

export const messageParts = query({
  args: { threadId: v.string() },
  handler: async (ctx, { threadId }) => {
    const { ownerSubject } = await requireOwnedThread(ctx, threadId)
    const rows = await ctx.db
      .query("askAIMessageParts")
      .withIndex("by_thread", (q) => q.eq("threadId", threadId))
      .order("desc")
      .take(MESSAGE_PARTS_READ_LIMIT)
    // The feedback the person gave each answer, so its thumb reads pressed on any device they open the chat on.
    const feedback = new Map(
      (await ctx.db.query("askAIFeedback").withIndex("by_thread", (q) => q.eq("threadId", threadId)).take(MESSAGE_PARTS_READ_LIMIT))
        .filter((row) => row.ownerSubject === ownerSubject)
        .map((row) => [row.messageId, feedbackGiven(row.categories)] as const),
    )
    // Feedback is taken only on an answer with saved parts (submitFeedback), so each thumb rides on its row.
    return rows.map((row) => {
      const given = feedback.get(row.messageId)
      return { messageId: row.messageId, parts: row.parts, ...(given ? { feedback: given } : {}) }
    })
  },
})

export const quota = query({
  args: {},
  handler: async (ctx) => {
    const ownerSubject = await ownerSubjectIfAny(ctx)
    const now = Date.now()
    const limit = ASK_AI_CONFIG.limits.messagesPerDay
    // No session yet: a day nobody has used, as its first read with one will say.
    if (!ownerSubject) return { used: 0, limit, resetsAt: now + 24 * 60 * 60 * 1_000, tokensUsed: 0, pausedUntil: null, sendShape: ASK_AI_SEND_SHAPE }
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
      sendShape: ASK_AI_SEND_SHAPE,
    }
  },
})

/** The session voice (askAIVoice.transcribe) asks for: the same as a message's (a live guest session or wallet sign-in, a signed-out wallet refused) and not paused by the bot guard. */
export const voiceSession = internalQuery({
  args: {},
  handler: async (ctx): Promise<{ ok: boolean }> => {
    const identity = await getSessionIdentity(ctx).catch(() => null)
    if (!identity?.subject) return { ok: false }
    return { ok: !(await askAIPausedUntil(ctx, identity.subject)) }
  },
})

/** An answer's words for Read aloud (askAIVoice.speak): only an answer in the caller's own chat, so speech is never made of any other text. */
export const answerTextForSpeech = internalQuery({
  args: { threadId: v.string(), messageId: v.string() },
  handler: async (ctx, { threadId, messageId }): Promise<string | null> => {
    if (!(await openChatIsReadable(ctx, threadId).catch(() => false))) return null
    // An answer that used tools shows under its first message, whose words are in its last one.
    const parts = await ctx.db
      .query("askAIMessageParts")
      .withIndex("by_message", (q) => q.eq("messageId", messageId))
      .unique()
    const wordsId = parts?.threadId === threadId && parts.answerMessageId ? parts.answerMessageId : messageId
    const [message] = await ctx.runQuery(components.agent.messages.getMessagesByIds, { messageIds: [wordsId] }).catch(() => [null])
    if (!message || message.threadId !== threadId || message.message?.role !== "assistant") return null
    return typeof message.text === "string" && message.text.trim() ? message.text : null
  },
})

/** A reported answer's words for the team's email (support.notifyAnswerReport): internal, run after the owner reported it. */
export const reportedAnswerText = internalQuery({
  args: { threadId: v.string(), messageId: v.string() },
  handler: async (ctx, { threadId, messageId }): Promise<string | null> => {
    const parts = await ctx.db
      .query("askAIMessageParts")
      .withIndex("by_message", (q) => q.eq("messageId", messageId))
      .unique()
    const wordsId = parts?.threadId === threadId && parts.answerMessageId ? parts.answerMessageId : messageId
    const [message] = await ctx.runQuery(components.agent.messages.getMessagesByIds, { messageIds: [wordsId] }).catch(() => [null])
    if (!message || message.threadId !== threadId) return null
    return typeof message.text === "string" && message.text.trim() ? message.text : null
  },
})

/** Counts a recording of the caller's for the bot guard (lib/askAI/botGuard.ts recordAskAIVoice); false once paused. */
export const recordVoice = internalMutation({
  args: {
    seconds: v.optional(v.number()),
    session: v.optional(v.string()),
    estimate: v.optional(v.object({ id: v.string(), seconds: v.number() })),
    whole: v.optional(v.boolean()),
  },
  handler: async (ctx, { seconds, session, estimate, whole }): Promise<{ ok: boolean }> => {
    const identity = await getSessionIdentity(ctx).catch(() => null)
    if (!identity?.subject) return { ok: false }
    return { ok: await recordAskAIVoice(ctx, identity.subject, seconds, Date.now(), session, estimate, whole) }
  },
})

// Called by the pre-auth /api/ask-ai/session route (server secret required) for each NEW guest session: files the session under its network's salted hash (never the IP), as a record only.
export const recordGuestMint = mutation({
  args: {
    ip: v.string(),
    secret: v.string(),
    guestSubject: v.optional(v.string()),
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
    threadId: v.optional(v.string()),
    /** Opens a chat with this message, in one step: a refused message leaves no empty chat behind. */
    newThread: v.optional(v.object({ network: v.optional(askAINetworkValidator), projectId: v.optional(v.id("askAIProjects")) })),
    /** The network this message is asked from: a chat started on one network may be continued on the other, and the answer is for where the person is now. */
    network: v.optional(askAINetworkValidator),
    prompt: v.string(),
    clientRequestId: v.string(),
    model: v.optional(askAiModelValidator),
    aaveData: v.optional(v.boolean()),
    sandboxSnapshot: v.optional(sandboxSnapshotValidator),
    pageMarkets: v.optional(pageMarketsValidator),
    /** A market's line as its page draws it, when the question asks for that chart (lib/askAI/utilizationChart.ts). */
    pageChart: v.optional(pageChartValidator),
    /** The Memory switch: true lets this answer draw on the asker's earlier chats. Chats are kept either way. */
    memory: v.optional(v.boolean()),
    imageStorageIds: v.optional(v.array(v.id("_storage"))),
    imageNames: v.optional(v.array(v.string())),
    timeZone: v.optional(v.string()),
    /** What the person picked with "@" in the input: markets, tokens or their positions, as exact references. */
    mentions: v.optional(askAIMentionsValidator),
    /** The tab's language, currency and region, and whether a name is set: Ask AI offers to switch, or asks a name (lib/askAI/personalTouch.ts). */
    asker: v.optional(askerValidator),
  },
  handler: async (
    ctx,
    { threadId: openThreadId, newThread, network, prompt, clientRequestId, model, aaveData, sandboxSnapshot, pageMarkets, pageChart, memory, imageStorageIds, imageNames, timeZone, mentions, asker },
  ) => {
    if ((openThreadId === undefined) === (newThread === undefined))
      throw askAIError("ASK_AI_GENERATION_FAILED", "A message goes to one chat, an open one or a new one")
    const owned = openThreadId === undefined ? null : await requireOwnedThread(ctx, openThreadId)
    if (owned && owned.thread.status !== "active") throw new Error("Thread is archived")
    // Opening a chat is a write of its own, from the same budget as `create`.
    const ownerSubject = owned ? owned.ownerSubject : await requireWritingOwner(ctx)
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
    if (pageChart) {
      try {
        assertPageChartBounds(pageChart)
      } catch (error) {
        throw askAIError("ASK_AI_GENERATION_FAILED", error instanceof Error ? error.message : "Chart is invalid")
      }
    }
    // Checked before the cost gate, so a refused file never spends a message.
    const images = imageStorageIds?.length ? await checkTurnImages(ctx, ownerSubject, imageStorageIds, imageNames) : []
    // The one gate before any message/turn persistence: the bot guard and the person's 50 a day.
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
    const firstTitle = thread.title === UNNAMED_THREAD ? titleFromPrompt(text) : undefined
    const turnId = await ctx.db.insert("askAITurns", {
      threadId,
      ownerSubject,
      clientRequestId: requestId,
      ...(firstTitle ? { firstTitle } : {}),
      budgetReservationId,
      ...(wallet ? { wallet } : {}),
      promptMessageId: saved.messageId,
      prompt: text,
      ...(network ? { network } : {}),
      ...(turnModel !== "auto" ? { model: turnModel } : {}),
      ...(turnAaveData ? {} : { aaveData: false }),
      ...(memory ? { memory: true } : {}),
      ...(images.length ? { imageStorageIds: images.map((image) => image.storageId) } : {}),
      ...(knownTimeZone(timeZone?.slice(0, 64)) ? { timeZone: timeZone!.slice(0, 64) } : {}),
      ...(cleanMentions(mentions).length ? { mentions: cleanMentions(mentions) } : {}),
      ...(cleanAsker(asker) ? { asker: cleanAsker(asker) } : {}),
      status: "queued",
      timeoutOutcome: "pending",
      createdAt: now,
      updatedAt: now,
    })
    await saveTurnSnapshot(ctx, turnId, {
      // A connected wallet's live positions ("wallet") are taken only from a turn signed in with a wallet: a guest's tab could otherwise send any figures as a wallet's real ones.
      ...(sandboxSnapshot && (sandboxSnapshot.source !== "wallet" || wallet) ? { sandboxSnapshot } : {}),
      ...(pageMarkets?.length ? { pageMarkets } : {}),
      ...(pageChart ? { pageChart } : {}),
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
    // The chat keeps "New Chat" (shown as no title) until its final title is written: the model's, or this one if that fails.
    if (firstTitle) await ctx.db.patch(thread._id, { updatedAt: now })
    await ctx.scheduler.runAfter(0, internal.askAIAgent.generateTurn, { turnId })
    return { turnId, promptMessageId: saved.messageId, threadId, duplicate: false }
  },
})

async function openThreadForMessage(ctx: MutationCtx, ownerSubject: string, { network, projectId }: NewThread) {
  const project = projectId ? await ctx.db.get(projectId) : null
  const usable = project && project.ownerSubject === ownerSubject && project.status === "active"
  const { rowId } = await openThread(ctx, ownerSubject, { network, ...(usable ? { projectId } : {}) })
  return (await ctx.db.get(rowId))!
}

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
    if (!claimed && turn.slotId) await releaseGenerationSlot(ctx, turnId)
    return claimed
  },
})

export const someoneWaits = internalQuery({
  args: { slotId: v.id("askAIGenerationSlots"), now: v.number() },
  handler: async (ctx, { slotId, now }): Promise<boolean> => await jobHasTakers(ctx, slotId, now),
})

export const nextWaitingTurn = internalMutation({
  args: { slotId: v.id("askAIGenerationSlots") },
  handler: async (ctx, { slotId }): Promise<Id<"askAITurns"> | null> => await takeNextTurn(ctx, slotId),
})

export const tidyGenerationSlots = internalMutation({
  args: { shard: v.number() },
  handler: async (ctx, { shard }) => await tidyShard(ctx, shard),
})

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
  const attachments: Array<{ url: string; contentType: string; name?: string }> = []
  for (const id of turn.imageStorageIds ?? []) {
    const url = await ctx.storage.getUrl(id)
    const file = await ctx.db.system.get(id)
    if (!url || !file) continue
    const row = await ctx.db.query("askAIImages").withIndex("by_storage", (q) => q.eq("storageId", id)).first()
    attachments.push({ url, contentType: baseContentType(file.contentType), ...(row?.name ? { name: row.name } : {}) })
  }
  const { sandboxSnapshot: shot, pageChart } = await turnSnapshot(ctx, turn)
  const timeZone = turn.timeZone ?? shot?.timeZone
  const slotId = (await ctx.db.get(turnId))?.slotId
  const resume = turn.resuming ? await stoppedAnswer(ctx, turn) : null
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
    ...(shot && shot.source !== "wallet" ? { sandbox: true } : {}),
    network: shot
      ? shot.source === "wallet"
        ? ("sepolia" as const)
        : ("sandbox" as const)
      : (turn.network ?? thread.network ?? legacyNetworkOf(thread.ownerSubject)),
    ...(knownTimeZone(timeZone) ? { timeZone: timeZone! } : {}),
    ...(turn.mentions?.length ? { mentions: turn.mentions } : {}),
    ...(pageChart ? { pageChart } : {}),
    ...(resume ? { resume } : {}),
    ...(turn.asker ? { asker: turn.asker } : {}),
  }
}

/** The words an answer stopped with Stop shows, for Resume to go on from (lib/askAI/resume.ts). */
async function stoppedAnswer(ctx: MutationCtx, turn: Doc<"askAITurns">): Promise<StoppedAnswer | null> {
  const [prompt] = await ctx.runQuery(components.agent.messages.getMessagesByIds, { messageIds: [turn.promptMessageId] })
  if (!prompt) return null
  const { page } = await ctx.runQuery(components.agent.messages.listMessagesByThreadId, {
    threadId: turn.threadId,
    order: "desc",
    paginationOpts: { cursor: null, numItems: 40 },
  })
  return stoppedAnswerOf(page, prompt)
}

/** A resumed answer is whole: the words kept from before Stop count as its own, in the chat and in later questions' history. */
async function settleResumedAnswer(ctx: MutationCtx, turn: Doc<"askAITurns">) {
  if (!turn.resuming) return
  const stopped = await stoppedAnswer(ctx, turn)
  for (const messageId of stopped?.writtenIds ?? [])
    await ctx.runMutation(components.agent.messages.updateMessage, { messageId, patch: { status: "success" } })
}

/** What a message may carry, for the page to send only what this backend takes: 2, the current snapshot; 3, market rows with a Loop's section, borrowed token and page address; 4, the network an open chat is asked from; 5, a market's chart line (`pageChart`); 6, Resume under a stopped answer (`resumeStoppedTurn`); 7, the tab's language, currency and name (`asker`); 8, a collateral market row's own asset figures (`assetBorrowedUsd`). */
export const ASK_AI_SEND_SHAPE = 8

export const ANSWER_RESTARTS = 1

/** Puts a running turn back to wait because the provider refused it for being busy (lib/askAI/providerBusy.ts). */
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
    await discardStrayAssistantMessage(ctx, turn, Boolean(turn.resuming))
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
    await discardStrayAssistantMessage(ctx, turn, Boolean(turn.resuming))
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

async function completeWithSavedAnswer(ctx: MutationCtx, turn: Doc<"askAITurns">): Promise<boolean> {
  const { page } = await ctx.runQuery(components.agent.messages.listMessagesByThreadId, {
    threadId: turn.threadId,
    order: "desc",
    paginationOpts: { cursor: null, numItems: 20 },
  })
  const answered = page.some(
    (message) =>
      message._creationTime >= turn.updatedAt && message.status === "success" && !message.tool && message.message?.role === "assistant" && (message.text ?? "").trim() !== "",
  )
  if (!answered) return false
  await settleResumedAnswer(ctx, turn)
  await recordTurnOutcome(ctx, turn, "completed")
  await releaseReservedTokens(ctx, turn.budgetReservationId)
  await releaseGenerationSlot(ctx, turn._id)
  await ctx.db.patch(turn._id, { status: "complete", timeoutOutcome: "completed", resuming: undefined, updatedAt: Date.now() })
  await scheduleNextQueuedTurn(ctx, turn.threadId)
  return true
}

/** A running turn's sign of life, sent by generateTurn while it reads and streams: the watchdog counts from the last. */
export const touchRunningTurn = internalMutation({
  args: { turnId: v.id("askAITurns"), budgetReservationId: v.optional(v.id("askAIBudgetReservations")), attempt: v.optional(v.number()) },
  handler: async (ctx, { turnId, ...run }) => {
    const turn = await ctx.db.get(turnId)
    if (!turn || !isCurrentRun(turn, run)) return false
    await ctx.db.patch(turnId, { lastProgressAt: Date.now() })
    return true
  },
})

/** A multi-step ask's planned steps, shown while it runs (lib/askAI/answerPlan.ts); an earlier run of the turn changes nothing. */
export const setTurnPlan = internalMutation({
  args: { turnId: v.id("askAITurns"), attempt: v.optional(v.number()), plan: answerPlanValidator },
  handler: async (ctx, { turnId, attempt, plan }) => {
    const turn = await ctx.db.get(turnId)
    if (!turn || turn.status !== "running" || (attempt !== undefined && turn.attempt !== attempt)) return false
    await ctx.db.patch(turnId, { plan })
    return true
  },
})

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

/** Every minute: starts again the queued turns whose start was lost (a worker that died, or claims that kept failing), so no message hangs. */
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

/** A turn that began writing at least once: Stop stopped it part-way, where a question taken out of the queue never began. */
const wasStarted = (turn: Doc<"askAITurns">) => turn.attempt !== undefined

export const turnQueue = query({
  args: { threadId: v.string() },
  handler: async (ctx, { threadId }) => {
    if (!(await openChatIsReadable(ctx, threadId))) return []
    // MUST scope to this thread via the threadId prefix index: an owner-wide scan on a live subscription let any user's turn write invalidate every open queue.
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
        // The last stopped answer: its note's Resume goes on from it (resumeStoppedTurn). A question taken out of the
        // queue is cancelled too but never started (no attempt): it is never the stopped answer, and the chat leaves it
        // out ("removed"), as it was never asked.
        ctx.db
          .query("askAITurns")
          .withIndex("by_thread_status_created", (q) => q.eq("threadId", threadId).eq("status", "cancelled"))
          .order("desc")
          .take(CANCELLED_TURNS_READ_LIMIT)
          .then((rows) => [
            ...rows.filter(wasStarted).slice(0, 1),
            ...rows.filter((row) => !wasStarted(row)).map((row) => ({ ...row, status: "removed" as const })),
          ]),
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
        ...(row.status === "queued" && (row.waitingSince !== undefined || row.providerRetries) ? { waiting: true } : {}),
        ...(row.failureCode ? { failureCode: row.failureCode } : {}),
        ...(row.status === "running" && row.plan?.length ? { plan: row.plan } : {}),
        // Resume is going on from a stopped answer: the page shows those words as the answer being written.
        ...(row.resuming && (row.status === "queued" || row.status === "running") ? { resuming: true } : {}),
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
    // A turn that started meanwhile is stopped as Stop stops it; one already over has nothing left to cancel.
    if (turn.status === "running") return void (await stopRunningTurn(ctx, turn.threadId))
    if (turn.status !== "queued") return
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
    // A Resume that failed keeps its words: its Retry goes on from them again, never writing the answer a second time.
    await requeueTurn(ctx, turn, { resuming: turn.status === "failed" && turn.resuming === true })
  },
})

/** Resume under an answer stopped with Stop: the same answer goes on from its last word (lib/askAI/resume.ts). */
export const resumeStoppedTurn = mutation({
  args: { turnId: v.id("askAITurns") },
  handler: async (ctx, { turnId }) => {
    const turn = await ctx.db.get(turnId)
    if (!turn) throw new Error("Ask AI turn not found")
    const ownerSubject = await requireOwnerSubject(ctx)
    if (turn.ownerSubject !== ownerSubject || turn.status !== "cancelled") throw new Error("Ask AI turn cannot be resumed")
    await requireOwnedThread(ctx, turn.threadId)
    // Stopped before its first word, there is nothing to go on from: it is answered afresh, as Retry does.
    await requeueTurn(ctx, turn, { resuming: (await stoppedAnswer(ctx, turn)) !== null })
  },
})

/** Retry and Resume put the turn back in line as one more message: the same gate, the same 50 a day. */
async function requeueTurn(ctx: MutationCtx, turn: Doc<"askAITurns">, { resuming }: { resuming: boolean }) {
  // Same gate as enqueue: a retry is a message (bot guard and the 50 a day), and waits for a slot like any turn.
  const budgetReservationId = await enforceAskAICostGate(ctx, turn.ownerSubject, {
    // A retry counts toward the bot guard's pace, never its repeated-text rule: Retry after a failure repeats the words.
    message: { text: "", hasImages: false },
  })
  await ctx.db.patch(turn._id, {
    status: "queued",
    timeoutOutcome: "pending",
    budgetReservationId,
    failureCode: undefined,
    providerRetries: undefined,
    answerRestarts: undefined,
    nextCapacityRetryAt: undefined,
    resuming: resuming || undefined,
    updatedAt: Date.now(),
  })
  // Only with no answer being written in the chat: that one's unsaved reply must stay. A resumed answer keeps its words.
  const writing =
    turn.status === "cancelled" &&
    (await ctx.db
      .query("askAITurns")
      .withIndex("by_thread_status_created", (q) => q.eq("threadId", turn.threadId).eq("status", "running"))
      .first())
  if (turn.status === "cancelled" && !resuming && !writing) await discardStrayAssistantMessage(ctx, turn)
  await ctx.scheduler.runAfter(0, internal.askAIAgent.generateTurn, { turnId: turn._id })
}

// The reply counts once it has words the person can read; a step, reasoning or a tool call alone shows nothing.
const isShownWords = (part: unknown) => {
  const { type, delta, text } = (part as { type?: unknown; delta?: unknown; text?: unknown } | null) ?? {}
  if (type !== "text-delta" && type !== "text") return false
  const words = typeof delta === "string" ? delta : typeof text === "string" ? text : ""
  return words.trim() !== ""
}

async function wordsShown(ctx: MutationCtx, turn: Doc<"askAITurns">, streamIds: readonly string[]): Promise<boolean> {
  for (const streamId of streamIds) {
    for (let cursor: number | undefined = 0; cursor !== undefined; ) {
      const deltas: Array<{ end: number; parts: unknown[] }> = await ctx.runQuery(components.agent.streams.listDeltas, { threadId: turn.threadId, cursors: [{ streamId, cursor }] })
      if (deltas.some((delta) => delta.parts.some(isShownWords))) return true
      cursor = deltas.at(-1)?.end
    }
  }
  const { page } = await ctx.runQuery(components.agent.messages.listMessagesByThreadId, {
    threadId: turn.threadId,
    order: "desc",
    paginationOpts: { cursor: null, numItems: 20 },
  })
  return page.some((message) => message._creationTime >= turn.updatedAt && message.message?.role === "assistant" && (message.text ?? "").trim() !== "")
}

export const cancelRunningTurn = mutation({
  args: { threadId: v.string() },
  handler: async (ctx, { threadId }) => stopRunningTurn(ctx, threadId),
})

async function stopRunningTurn(ctx: MutationCtx, threadId: string): Promise<boolean> {
  const { ownerSubject } = await requireOwnedThread(ctx, threadId)
  const running = await ctx.db
    .query("askAITurns")
    .withIndex("by_thread_status_created", (q) => q.eq("threadId", threadId).eq("status", "running"))
    .first()
  if (!running || running.ownerSubject !== ownerSubject) return false
  const streams = await listStreams(ctx, components.agent, { threadId, includeStatuses: ["streaming"] })
  const answered = await wordsShown(ctx, running, streams.map((stream) => stream.streamId))
  await Promise.all(
    streams.map((stream) =>
      abortStream(ctx, components.agent, { streamId: stream.streamId, reason: "Cancelled by user" }),
    ),
  )
  await recordTurnOutcome(ctx, running, "cancelled")
  await releaseReservedTokens(ctx, running.budgetReservationId)
  await releaseGenerationSlot(ctx, running._id)
  await ctx.db.patch(running._id, { status: "cancelled", timeoutOutcome: "cancelled", ...(answered ? {} : { refundedAttempt: running.attempt }), updatedAt: Date.now() })
  // Stopped before any words showed, the message is given back.
  if (!answered) await refundAskAIMessage(ctx, running.ownerSubject)
  await scheduleNextQueuedTurn(ctx, threadId)
  return true
}

export const completeGeneratedTurn = internalMutation({
  args: {
    turnId: v.id("askAITurns"),
    assistantMessageId: v.string(),
    /** The answer's first message: the chat shows an answer of several steps under it, so its cards and context go there. */
    partsMessageId: v.optional(v.string()),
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
              /** The number the answer cites this source by ("[2]"). */
              n: v.optional(v.number()),
            }),
          ),
        ),
        usage: v.optional(v.object({ inputTokens: v.number(), outputTokens: v.number(), totalTokens: v.number() })),
        /** How long the model thought before answering, when it did. */
        thoughtMs: v.optional(v.number()),
        /** A multi-step ask's steps and which ran. */
        plan: v.optional(answerPlanValidator),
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
              dataProvenance: v.optional(
                v.union(v.literal("connected_wallet"), v.literal("onchain")),
              ),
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
        widgets: v.optional(v.array(priceChartWidgetValidator)),
        modeRun: v.optional(v.any()),
        /** What the answer offered or settled: a language switch, a name (lib/askAI/personalTouch.ts). */
        personal: v.optional(personalPartsValidator),
      }),
    ),
  },
  handler: async (ctx, { turnId, assistantMessageId, partsMessageId, budgetReservationId, attempt, model, usage, richParts }) => {
    const turn = await ctx.db.get(turnId)
    if (!turn) throw new Error("Ask AI turn not found")
    const thread = await ctx.db
      .query("askAIThreads")
      .withIndex("by_thread", (q) => q.eq("threadId", turn.threadId))
      .unique()
    if (!thread || thread.ownerSubject !== turn.ownerSubject) throw new Error("Ask AI turn not found")
    // Cancelled while the stream was finishing: cancelRunningTurn already set the terminal status, so never resurrect it as a completed answer.
    if (!isCurrentRun(turn, { budgetReservationId, attempt })) {
      if (attempt !== undefined && attempt <= (turn.refundedAttempt ?? 0))
        await ctx.runMutation(components.agent.messages.deleteByIds, { messageIds: [assistantMessageId] })
      return
    }
    const partsId = partsMessageId ?? assistantMessageId
    const existingParts = await ctx.db
      .query("askAIMessageParts")
      .withIndex("by_message", (q) => q.eq("messageId", partsId))
      .unique()
    if (richParts && !existingParts)
      await ctx.db.insert("askAIMessageParts", {
        threadId: turn.threadId,
        messageId: partsId,
        ...(partsId !== assistantMessageId ? { answerMessageId: assistantMessageId } : {}),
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
    if (richParts?.personal?.nameDeclined) await keepNameDeclined(ctx, turn)
    await settleResumedAnswer(ctx, turn)
    const now = Date.now()
    await recordTurnOutcome(ctx, turn, "completed")
    await releaseGenerationSlot(ctx, turnId)
    await ctx.db.patch(turn._id, { status: "complete", timeoutOutcome: "completed", resuming: undefined, updatedAt: now })
    await ctx.db.patch(thread._id, { updatedAt: now })
    await scheduleNextQueuedTurn(ctx, turn.threadId)
  },
})

/** Whose "no" to a name ask this is: the wallet's, or the asker's where none is signed in. */
const personalKey = (turn: Pick<Doc<"askAITurns">, "wallet" | "ownerSubject">) => turn.wallet ?? turn.ownerSubject

async function keepNameDeclined(ctx: MutationCtx, turn: Doc<"askAITurns">) {
  const who = personalKey(turn)
  const row = await ctx.db.query("askAIPersonal").withIndex("by_who", (q) => q.eq("who", who)).unique()
  if (row) await ctx.db.patch(row._id, { nameDeclinedAt: Date.now() })
  else await ctx.db.insert("askAIPersonal", { who, nameDeclinedAt: Date.now() })
}

/** The chat's offers and asks so far, for this message's own (lib/askAI/personalTouch.ts `personalPlan`). */
export const personalStateForTurn = internalQuery({
  args: { turnId: v.id("askAITurns") },
  handler: async (ctx, { turnId }): Promise<Omit<PersonalState, "canSaveName" | "named"> & { profileName: boolean }> => {
    const turn = await ctx.db.get(turnId)
    if (!turn) return { offered: [], languageDeclined: false, nameAsked: false, nameDeclined: false, messages: 1, profileName: false }
    const [rows, turns, declined, profile] = await Promise.all([
      ctx.db.query("askAIMessageParts").withIndex("by_thread", (q) => q.eq("threadId", turn.threadId)).order("desc").take(MESSAGE_PARTS_READ_LIMIT),
      ctx.db.query("askAITurns").withIndex("by_thread_status_created", (q) => q.eq("threadId", turn.threadId)).take(MESSAGE_PARTS_READ_LIMIT),
      ctx.db.query("askAIPersonal").withIndex("by_who", (q) => q.eq("who", personalKey(turn))).unique(),
      turn.wallet ? ctx.db.query("walletProfiles").withIndex("by_wallet", (q) => q.eq("wallet", turn.wallet!)).unique() : null,
    ])
    const earlier = turns.filter((other) => other._id !== turn._id && other.createdAt <= turn.createdAt).sort((a, b) => b.createdAt - a.createdAt)
    const personal = rows.flatMap((row) => ((row.parts as { personal?: PersonalParts } | null)?.personal ? [{ at: row.createdAt, parts: (row.parts as { personal: PersonalParts }).personal }] : []))
    // The last answer's own offer or ask: one written before the question it answers, or none.
    const newest = rows[0]
    const lastPersonal = newest && (!earlier[0] || newest.createdAt >= earlier[0].createdAt) ? (newest.parts as { personal?: PersonalParts } | null)?.personal : undefined
    return {
      offered: [...new Set(personal.flatMap(({ parts }) => (parts.languageOffer ? [parts.languageOffer.language] : [])))],
      languageDeclined: personal.some(({ parts }) => parts.languageDeclined),
      nameAsked: personal.some(({ parts }) => parts.nameAsk),
      nameDeclined: Boolean(declined),
      ...(lastPersonal ? { last: lastPersonal } : {}),
      messages: earlier.filter((other) => other.status !== "cancelled").length + 1,
      profileName: Boolean((profile?.preferences as { name?: unknown } | undefined)?.name),
    }
  },
})

// Remove any assistant message that never settled or has no visible text. A resumed answer's words (`keepWritten`) stay,
// and so do the words of another question's answer: an answer stopped earlier in the chat keeps what it wrote.
async function discardStrayAssistantMessage(ctx: MutationCtx, turn: Doc<"askAITurns">, keepWritten = false) {
  const [[prompt], { page }] = await Promise.all([
    // A question whose message cannot be read (gone, or an id from elsewhere) has no answer of its own here: only empty messages go.
    ctx.runQuery(components.agent.messages.getMessagesByIds, { messageIds: [turn.promptMessageId] }).catch(() => []),
    listMessages(ctx, components.agent, {
      threadId: turn.threadId,
      excludeToolMessages: true,
      paginationOpts: { cursor: null, numItems: 20 },
    }),
  ])
  const stale: GenericId<"messages">[] = []
  for (const message of page) {
    if (message.message?.role !== "assistant") continue
    const written = (message.text ?? "").trim().length > 0
    const settled = message.status === "success" && written
    const own = prompt != null && message.order === prompt.order
    if (!settled && !(keepWritten && written) && (own || !written)) stale.push(message._id as GenericId<"messages">)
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
    await discardStrayAssistantMessage(ctx, turn, Boolean(turn.resuming))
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

/** Thumbs up ("Helpful") or down (a reported problem): the later one replaces the earlier, as submitFeedback keeps one row an answer. */
export function feedbackGiven(categories: readonly string[]): "helpful" | "reported" {
  return categories.includes("Helpful") ? "helpful" : "reported"
}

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
    // A thumbs-down reaches the team as the support form does (an email), once an answer: pressing it again sends none.
    const reported = feedbackGiven(cleanCategories) === "reported"
    if (reported && (!existing || feedbackGiven(existing.categories) !== "reported") && emailSettings()) {
      const wallet = await getSessionWallet(ctx).catch(() => null)
      await ctx.scheduler.runAfter(0, internal.support.notifyAnswerReport, {
        ...(wallet ? { wallet: normalizeWallet(wallet) } : {}),
        threadId,
        messageId,
        reasons: cleanCategories,
        ...(cleanNote ? { note: cleanNote } : {}),
        createdAt: now,
      })
    }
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

/** A done card never runs again: a second claim is refused (lib/askAI/actionTools.ts nextProposalOutcome). */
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

const PROJECT_NOT_FOUND = "Project not found"
/** Chats one delete call moves back to Recents; a larger project continues in a scheduled run. */
const PROJECT_RELEASE_BATCH = 200

function cleanProjectName(value: string) {
  const name = value
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  if (!name || name.length > 80) throw new Error("Project name must contain 1 to 80 characters")
  return name
}

async function requireOwnedProject(ctx: AskAICtx, ownerSubject: string, projectId: Id<"askAIProjects">) {
  const project = await ctx.db.get(projectId)
  if (!project || project.ownerSubject !== ownerSubject || project.status !== "active") throw new Error(PROJECT_NOT_FOUND)
  return project
}

const PROJECT_NETWORKS: readonly AskAINetwork[] = ["sandbox", "sepolia"]

/** One project list on every network; a project's network only says where it was made. */
export const listProjects = query({
  /** `network` is taken from pages built before the one list, and not used. */
  args: { network: v.optional(askAINetworkValidator) },
  handler: async (ctx) => {
    const ownerSubject = await ownerSubjectIfAny(ctx)
    if (!ownerSubject) return []
    const perNetwork = await Promise.all(
      PROJECT_NETWORKS.map((network) =>
        ctx.db
          .query("askAIProjects")
          .withIndex("by_owner_network_status_updated", (q) =>
            q.eq("ownerSubject", ownerSubject).eq("network", network).eq("status", "active"),
          )
          .collect(),
      ),
    )
    return perNetwork
      .flat()
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((row) => ({ projectId: row._id, name: row.name, createdAt: row.createdAt, updatedAt: row.updatedAt }))
  },
})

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
  args: { name: v.string(), network: v.optional(askAINetworkValidator) },
  handler: async (ctx, { name, network }) => {
    const ownerSubject = await requireWritingOwner(ctx)
    const cleaned = cleanProjectName(name)
    const now = Date.now()
    const projectId = await ctx.db.insert("askAIProjects", {
      ownerSubject,
      name: cleaned,
      network: network ?? legacyNetworkOf(ownerSubject),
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
    if (!project || project.status !== "deleted") return 0
    return await releaseProjectChatsBatch(ctx, projectId)
  },
})

export const moveThreadToProject = mutation({
  args: { threadId: v.string(), projectId: v.union(v.id("askAIProjects"), v.null()) },
  handler: async (ctx, { threadId, projectId }) => {
    const { ownerSubject, thread } = await requireWritableThread(ctx, threadId)
    if (projectId === null) {
      if (thread.projectId) await ctx.db.patch(thread._id, { projectId: undefined })
      return { threadId, projectId: null }
    }
    await requireOwnedProject(ctx, ownerSubject, projectId)
    await ctx.db.patch(thread._id, { projectId })
    await ctx.db.patch(projectId, { updatedAt: Date.now() })
    return { threadId, projectId }
  },
})

export const settleBudgetReservation = internalMutation({
  args: {
    reservationId: v.id("askAIBudgetReservations"),
    threadId: v.string(),
    model: v.string(),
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
    // The rest is released whether the answer finished or failed: tokens are counted, never a limit, and two failed turns read as 50,000 used beside no message used.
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

/** How many of a guest's messages today have already been counted on a wallet, so a repeated claim never counts one twice. */
const GUEST_CARRIED = "guestMessagesCarried"
const GUEST_CARRY_TALLY = 1_000_000
const guestCarryTally = new RateLimiter(components.rateLimiter, {
  [GUEST_CARRIED]: { kind: "fixed window", rate: GUEST_CARRY_TALLY, period: 24 * 60 * 60 * 1_000, start: 0 },
})

/** A guest's messages today count toward the wallet's daily messages once the guest connects that wallet: asking as a guest and then connecting never gives a second day's worth. */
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

const GUEST_SUBJECT_PREFIX = "ask-guest:"
const GUEST_SUBJECT_MAX = 200

/** Called by the web app's sign-in route: this browser's guest messages today count on the wallet's day at once, whether or not the page later moves the chats. */
export const carryGuestMessagesAtSignIn = mutation({
  args: { secret: v.string(), guestSubject: v.string(), wallet: v.string() },
  handler: async (ctx, { secret, guestSubject, wallet }): Promise<{ carried: number }> => {
    const requiredSecret = process.env.CONVEX_RATE_LIMIT_SECRET
    if (!requiredSecret || !safeEqual(secret, requiredSecret)) throw new Error("UNAUTHORIZED: sign-in secret required")
    if (!guestSubject.startsWith(GUEST_SUBJECT_PREFIX) || guestSubject.length <= GUEST_SUBJECT_PREFIX.length || guestSubject.length > GUEST_SUBJECT_MAX) {
      throw codedError("ASK_AI_CLAIM_INVALID: not a guest session.")
    }
    return { carried: await carryGuestMessages(ctx, guestSubject, normalizeWallet(wallet)) }
  },
})
/** How far ahead a claim proof may expire: the web app signs one for each sign-in. */
const CLAIM_PROOF_MAX_AHEAD_MS = 10 * 60 * 1_000
/** Rows one claim call moves at most; a larger guest history takes further calls until `done`. */
const CLAIM_BATCH = 200

const claimProofArgs = { guestSubject: v.string(), expiresAt: v.number(), proof: v.string() }

/** The signed-in wallet, once the web app's proof shows this browser's guest and that wallet are the same person. */
async function walletOfClaim(
  ctx: AskAICtx,
  { guestSubject, expiresAt, proof }: { guestSubject: string; expiresAt: number; proof: string },
  now: number,
): Promise<string> {
  const session = await getSessionWallet(ctx)
  if (!session) throw codedError("UNAUTHENTICATED: connect a wallet and sign in to keep your Ask AI chats.")
  const wallet = normalizeWallet(session)
  const secret = process.env.ASK_AI_CLAIM_SECRET
  if (!secret) throw codedError("ASK_AI_CLAIM_UNAVAILABLE: guest chats cannot be moved right now.")
  if (!guestSubject.startsWith(GUEST_SUBJECT_PREFIX) || guestSubject.length <= GUEST_SUBJECT_PREFIX.length || guestSubject.length > GUEST_SUBJECT_MAX) {
    throw codedError("ASK_AI_CLAIM_INVALID: not a guest session.")
  }
  if (!Number.isFinite(expiresAt) || expiresAt <= now || expiresAt > now + CLAIM_PROOF_MAX_AHEAD_MS) {
    throw codedError("ASK_AI_CLAIM_EXPIRED: sign in again to keep your Ask AI chats.")
  }
  const expected = await hmacHex(secret, `${guestSubject}.${wallet}.${expiresAt}`)
  if (!safeEqual(proof.toLowerCase(), expected)) throw codedError("ASK_AI_CLAIM_INVALID: the claim proof does not match.")
  return wallet
}

/** How many chats this browser's guest still has (active or archived), for the "Keep your chats" card after sign-in. Only with the same proof the move takes. */
export const guestChatCount = query({
  args: claimProofArgs,
  handler: async (ctx, claim): Promise<{ count: number }> => {
    await walletOfClaim(ctx, claim, Date.now())
    let count = 0
    for (const status of ["active", "archived"] as const)
      count += (
        await ctx.db
          .query("askAIThreads")
          .withIndex("by_owner_status_updated", (q) => q.eq("ownerSubject", claim.guestSubject).eq("status", status))
          .collect()
      ).length
    return { count }
  },
})

/** Moves a guest's Ask AI history to the signed-in wallet, so threads started before sign-in stay with the wallet. */
export const claimGuestThreads = mutation({
  args: claimProofArgs,
  handler: async (ctx, { guestSubject, expiresAt, proof }): Promise<{ moved: number; done: boolean }> => {
    const now = Date.now()
    const wallet = await walletOfClaim(ctx, { guestSubject, expiresAt, proof }, now)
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
