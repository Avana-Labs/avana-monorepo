// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { queueRetryDelay } from "./lib/askAI/queueBackoff"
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
import { ConvexError, v, type GenericId } from "convex/values"
import { components, internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { internalMutation, internalQuery, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server"
import { ASK_AI_CONFIG, ASK_AI_IMAGE_LIMITS } from "./lib/askAI/config"
import { assertPageMarketsBounds, assertSandboxSnapshotBounds, pageMarketsValidator, sandboxSnapshotValidator } from "./lib/askAI/sandboxSnapshot"
import { priceChartWidgetValidator } from "./lib/askAI/widgets"
import { titleFromPrompt } from "./lib/askAI/threadTitle"
import { getAuthedWallet, getSessionIdentity, getSessionWallet } from "./walletAuth"
import { askAiModelValidator, askAiSettingsFor } from "./lib/preferences"
import { recordTurnOutcome } from "./askAITelemetry"
import { codedError } from "./codedError"
import { hmacHex } from "./lib/keeperHealth"
import { normalizeWallet, tryNormalizeWallet } from "./lib/wallet"

type AskAICtx = QueryCtx | MutationCtx

const askAIRateLimiter = new RateLimiter(components.rateLimiter, {
  // Renamed from perSubjectDaily when the limit went 20 → 50 (22 Dec 2026), so today's counts start at 50 at once.
  messagesDaily: {
    kind: "fixed window",
    rate: ASK_AI_CONFIG.limits.messagesPerDay,
    period: 24 * 60 * 60 * 1_000,
    // Windows start at 00:00 UTC: with no start the limiter picks a random one for a new key, so the quota's
    // "Resets at" moved after the first message.
    start: 0,
  },
  perSubjectBurst: {
    kind: "token bucket",
    rate: 1,
    period: ASK_AI_CONFIG.limits.minimumMessageIntervalMs,
    capacity: 1,
  },
  globalDailyTokens: {
    kind: "fixed window",
    rate: ASK_AI_CONFIG.limits.globalReservedTokensPerDay,
    period: 24 * 60 * 60 * 1_000,
  },
  globalDaily: {
    kind: "fixed window",
    rate: ASK_AI_CONFIG.limits.globalMessagesPerDay,
    period: 24 * 60 * 60 * 1_000,
  },
  // Cross-instance cap on minting NEW guest identities per client IP, so clearing the guest
  // cookie cannot yield unlimited fresh quotas across serverless instances.
  guestMintPerIp: { kind: "fixed window", rate: 30, period: 60 * 60 * 1_000 },
  threadCreatePerSubject: { kind: "fixed window", rate: 30, period: 60 * 60 * 1_000 },
  threadCreateGlobal: { kind: "fixed window", rate: 5_000, period: 60 * 60 * 1_000 },
  // Voice transcription (the mic fallback where the browser has no speech recognition), per signed-in or guest session.
  voicePerSubjectDaily: { kind: "fixed window", rate: 60, period: 24 * 60 * 60 * 1_000, start: 0 },
  voiceGlobalDaily: { kind: "fixed window", rate: 20_000, period: 24 * 60 * 60 * 1_000 },
})

/** Generates a one-time upload URL for an image a question will carry: no count or size limit (Josue, 22 Dec 2026). */
export const generateImageUploadUrl = mutation({
  args: {},
  handler: async (ctx): Promise<string> => {
    await requireOwnerSubject(ctx)
    return await ctx.storage.generateUploadUrl()
  },
})

/**
 * Checks the images a question carries (any number, any size): each an uploaded PNG, JPEG, WebP or GIF, and not
 * claimed by another asker. Returns each one's type and size for its `askAIImages` row.
 */
async function checkTurnImages(ctx: MutationCtx, ownerSubject: string, ids: readonly Id<"_storage">[]) {
  const unique = [...new Set(ids)]
  const checked: Array<{ storageId: Id<"_storage">; contentType: string; size: number; claimed: boolean }> = []
  for (const storageId of unique) {
    const file = await ctx.db.system.get(storageId)
    const contentType = file?.contentType?.toLowerCase().split(";")[0]?.trim() ?? ""
    if (!file) throw askAIError("ASK_AI_GENERATION_FAILED", "That image is no longer available. Attach it again.")
    if (!(ASK_AI_IMAGE_LIMITS.contentTypes as readonly string[]).includes(contentType))
      throw askAIError("ASK_AI_GENERATION_FAILED", "Images must be PNG, JPEG, WebP or GIF.")
    const claim = await ctx.db.query("askAIImages").withIndex("by_storage", (q) => q.eq("storageId", storageId)).first()
    if (claim && claim.ownerSubject !== ownerSubject)
      throw askAIError("ASK_AI_GENERATION_FAILED", "That image is no longer available. Attach it again.")
    checked.push({ storageId, contentType, size: file.size, claimed: Boolean(claim) })
  }
  return checked
}

/** The images sent in a chat, by the user message they came with; a URL is null once the image was deleted. */
export const messageImages = query({
  args: { threadId: v.string() },
  handler: async (ctx, { threadId }) => {
    await requireOwnedThread(ctx, threadId)
    const rows = await ctx.db.query("askAIImages").withIndex("by_thread", (q) => q.eq("threadId", threadId)).collect()
    const byMessage = new Map<string, Array<{ storageId: Id<"_storage">; url: string | null; contentType: string }>>()
    for (const row of rows) {
      const images = byMessage.get(row.promptMessageId) ?? []
      images.push({ storageId: row.storageId, url: await ctx.storage.getUrl(row.storageId), contentType: row.contentType })
      byMessage.set(row.promptMessageId, images)
    }
    return [...byMessage].map(([promptMessageId, images]) => ({ promptMessageId, images }))
  },
})

/** Takes one voice transcription from the session's daily allowance; false once it is used up. */
export const takeVoiceQuota = internalMutation({
  args: { subject: v.string() },
  handler: async (ctx, { subject }) => {
    const own = await askAIRateLimiter.limit(ctx, "voicePerSubjectDaily", { key: subject })
    if (!own.ok) return false
    return (await askAIRateLimiter.limit(ctx, "voiceGlobalDaily", {})).ok
  },
})

// User-facing throws MUST be ConvexError: the friendly message then survives Convex's
// production error redaction and the client renders error.data.message.
type AskAIErrorCode = "ASK_AI_GENERATION_FAILED" | "ASK_AI_RATE_LIMITED" | "ASK_AI_UNAVAILABLE"

const ASK_AI_RUNNING_TIMEOUT_MS = 90_000
const MAX_THREADS_PER_SUBJECT = 1_000
const MAX_TURNS_PER_THREAD = 500
const MAX_FAILED_TURNS_IN_QUEUE = 50
/** Global + per-subject caps on turns currently generating a model response. */
const MAX_CONCURRENT_GENERATIONS_GLOBAL = 100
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

// The rate limiter throws its own ConvexError ({ kind: "RateLimited", … }); re-map it to the
// shared Ask AI error shape so the client gets a friendly, redaction-safe message.
async function enforceAskAIRateLimit<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (isRateLimitError(error))
      throw askAIError(
        "ASK_AI_RATE_LIMITED",
        "Ask AI is handling a lot of requests right now. Please wait a moment and try again.",
      )
    throw error
  }
}

/**
 * The single atomic cost gate for EVERY turn submission entry point: daily subject/global
 * message caps, burst spacing, optional concurrent-generation caps and the daily token budget,
 * all enforced before any message or turn row is persisted.
 */
async function enforceAskAICostGate(
  ctx: MutationCtx,
  ownerSubject: string,
  options: { enforceBurst: boolean; enforceConcurrent: boolean },
) {
  const now = Date.now()
  await ensureAskAIQuotaState(ctx, ownerSubject, now)
  const totals = await readAskAICostTotals(ctx, ownerSubject, now)
  if (
    totals.usedTokens + totals.reservedTokens + ASK_AI_CONFIG.limits.reservedTokensPerTurn >
    ASK_AI_CONFIG.limits.dailyTokenBudget
  ) {
    throw askAIError("ASK_AI_RATE_LIMITED", "Ask AI daily token limit reached. Need help? Contact Avana Support.")
  }

  if (options.enforceConcurrent) {
    await assertConcurrentGenerationCapacity(ctx, ownerSubject)
  }

  await enforceAskAIRateLimit(() => askAIRateLimiter.limit(ctx, "messagesDaily", { key: ownerSubject, throws: true }))
  if (options.enforceBurst) {
    await enforceAskAIRateLimit(() =>
      askAIRateLimiter.limit(ctx, "perSubjectBurst", { key: ownerSubject, throws: true }),
    )
  }
  await enforceAskAIRateLimit(() => askAIRateLimiter.limit(ctx, "globalDaily", { throws: true }))
  // Conservative: settled turns do NOT replenish this daily cap.
  await enforceAskAIRateLimit(() =>
    askAIRateLimiter.limit(ctx, "globalDailyTokens", {
      count: ASK_AI_CONFIG.limits.reservedTokensPerTurn,
      throws: true,
    }),
  )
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
  const stored = await askAIRateLimiter.getValue(ctx, "messagesDaily", { key: ownerSubject })
  const { value, ts } = calculateRateLimit(stored, stored.config, now)
  return { value, ts }
}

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

async function assertConcurrentGenerationCapacity(ctx: MutationCtx, ownerSubject: string): Promise<void> {
  const [subjectRunning, globalRunning] = await Promise.all([
    ctx.db
      .query("askAITurns")
      .withIndex("by_owner_status_created", (q) => q.eq("ownerSubject", ownerSubject).eq("status", "running"))
      .take(MAX_CONCURRENT_GENERATIONS_PER_SUBJECT + 1),
    ctx.db
      .query("askAITurns")
      .withIndex("by_status_created", (q) => q.eq("status", "running"))
      .take(MAX_CONCURRENT_GENERATIONS_GLOBAL + 1),
  ])
  if (subjectRunning.length >= MAX_CONCURRENT_GENERATIONS_PER_SUBJECT) {
    throw askAIError(
      "ASK_AI_RATE_LIMITED",
      "Ask AI is already generating a response. Wait for it to finish, or cancel it, then try again.",
    )
  }
  if (globalRunning.length >= MAX_CONCURRENT_GENERATIONS_GLOBAL) {
    throw askAIError(
      "ASK_AI_RATE_LIMITED",
      "Ask AI is handling a lot of requests right now. Please wait a moment and try again.",
    )
  }
}

async function requireOwnerSubject(ctx: AskAICtx): Promise<string> {
  const identity = await getSessionIdentity(ctx)
  if (!identity?.subject) throw new Error("Ask AI session required")
  return identity.subject
}

async function requireOwnedThread(ctx: AskAICtx, threadId: string) {
  const ownerSubject = await requireOwnerSubject(ctx)
  const thread = await ctx.db
    .query("askAIThreads")
    .withIndex("by_thread", (q) => q.eq("threadId", threadId))
    .unique()
  // A chat its owner deleted stays stored (every chat is kept as a record) but is gone for them.
  if (!thread || thread.ownerSubject !== ownerSubject || thread.status === "deleted") throw new Error("Thread not found")
  return { ownerSubject, thread }
}

const askAINetworkValidator = v.union(v.literal("sandbox"), v.literal("sepolia"))
type AskAINetwork = "sandbox" | "sepolia"

/**
 * Whether a chat belongs on this network's list. Chats started before chats carried a network go where they most
 * likely began: a guest's on Sandbox (the default, and the guest session both networks share), a wallet's on Sepolia.
 * Every chat stays stored; another network only leaves it off this list.
 */
function legacyNetworkOf(ownerSubject: string): AskAINetwork {
  return ownerSubject.startsWith("ask-guest:") ? "sandbox" : "sepolia"
}

function threadOnNetwork(thread: { ownerSubject: string; network?: AskAINetwork }, network: AskAINetwork | undefined) {
  if (!network) return true
  return (thread.network ?? legacyNetworkOf(thread.ownerSubject)) === network
}

export const create = mutation({
  args: { network: v.optional(askAINetworkValidator) },
  handler: async (ctx, { network }) => {
    const ownerSubject = await requireOwnerSubject(ctx)
    // Deleted chats stay stored but don't count against the owner's chats.
    const shown = async (status: "active" | "archived") =>
      await ctx.db
        .query("askAIThreads")
        .withIndex("by_owner_status_updated", (q) => q.eq("ownerSubject", ownerSubject).eq("status", status))
        .take(MAX_THREADS_PER_SUBJECT)
    const existing = [...(await shown("active")), ...(await shown("archived"))]
    if (existing.length >= MAX_THREADS_PER_SUBJECT) {
      throw askAIError("ASK_AI_RATE_LIMITED", "Ask AI thread limit reached. Archive and reuse an existing chat.")
    }
    await enforceAskAIRateLimit(() =>
      askAIRateLimiter.limit(ctx, "threadCreatePerSubject", { key: ownerSubject, throws: true }),
    )
    await enforceAskAIRateLimit(() => askAIRateLimiter.limit(ctx, "threadCreateGlobal", { throws: true }))
    const title = "New Chat"
    const threadId = await createThread(ctx, components.agent, { userId: ownerSubject, title })
    const now = Date.now()
    await ctx.db.insert("askAIThreads", {
      threadId,
      ownerSubject,
      title,
      status: "active",
      ...(network ? { network } : {}),
      createdAt: now,
      updatedAt: now,
    })
    return { threadId, title, createdAt: now, updatedAt: now }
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
    const ownerSubject = await requireOwnerSubject(ctx)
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

export const messages = query({
  args: { threadId: v.string(), paginationOpts: paginationOptsValidator, streamArgs: vStreamArgs },
  handler: async (ctx, args) => {
    await requireOwnedThread(ctx, args.threadId)
    // Hot path: re-runs on every (throttled) stream delta, so it must return ONLY the
    // streamed text. Rich parts are written once at turn completion and fetched by the
    // separate `messageParts` query, never re-collected per token.
    const [result, streams] = await Promise.all([
      listUIMessages(ctx, components.agent, args),
      syncStreams(ctx, components.agent, args),
    ])
    return { ...result, streams }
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
      .take(MAX_TURNS_PER_THREAD)
    return rows.map((row) => ({ messageId: row.messageId, parts: row.parts }))
  },
})

export const quota = query({
  args: {},
  handler: async (ctx) => {
    const ownerSubject = await requireOwnerSubject(ctx)
    const now = Date.now()
    const window = await currentMessagesWindow(ctx, ownerSubject, now)
    const limit = ASK_AI_CONFIG.limits.messagesPerDay
    const remaining = Math.max(0, Math.min(limit, Math.floor(window.value)))
    const { usedTokens, reservedTokens } = await readAskAICostTotals(ctx, ownerSubject, now)
    const tokensUsed = usedTokens + reservedTokens
    return {
      used: limit - remaining,
      limit,
      resetsAt: window.ts + 24 * 60 * 60 * 1_000,
      tokensUsed,
      tokenLimit: ASK_AI_CONFIG.limits.dailyTokenBudget,
      tokensRemaining: Math.max(0, ASK_AI_CONFIG.limits.dailyTokenBudget - tokensUsed),
    }
  },
})

// Cross-instance guest-mint throttle for the pre-auth /api/ask-ai/session route, so no
// identity is required. `ip` is derived server-side; a forged ip only spends that key's own
// budget and cannot mint a JWT (minting stays in the route), so a public mutation is safe.
export const recordGuestMint = mutation({
  args: { ip: v.string(), secret: v.string() },
  handler: async (ctx, { ip, secret }) => {
    const requiredSecret = process.env.CONVEX_RATE_LIMIT_SECRET
    if (!requiredSecret || !safeEqual(secret, requiredSecret)) {
      throw new Error("UNAUTHORIZED: guest-mint secret required")
    }
    const key = (ip || "unknown").slice(0, 100)
    const result = await askAIRateLimiter.limit(ctx, "guestMintPerIp", { key })
    return { ok: result.ok, retryAfterMs: Math.max(0, Math.ceil(result.retryAfter ?? 0)) }
  },
})

export const enqueueTurn = mutation({
  args: {
    threadId: v.string(),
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
    /** Images uploaded through generateImageUploadUrl (any number and size: PNG, JPEG, WebP or GIF). */
    imageStorageIds: v.optional(v.array(v.id("_storage"))),
  },
  handler: async (ctx, { threadId, prompt, clientRequestId, model, aaveData, sandboxSnapshot, pageMarkets, memory, imageStorageIds }) => {
    const { ownerSubject, thread } = await requireOwnedThread(ctx, threadId)
    if (thread.status !== "active") throw new Error("Thread is archived")
    // An image sent without words still asks something.
    const text = prompt.trim() || (imageStorageIds?.length ? ASK_AI_IMAGE_LIMITS.defaultPrompt : "")
    const requestId = clientRequestId.trim()
    if (!requestId || requestId.length > 100)
      throw askAIError("ASK_AI_GENERATION_FAILED", "Message request ID is invalid")
    const existing = await ctx.db
      .query("askAITurns")
      .withIndex("by_owner_request", (q) => q.eq("ownerSubject", ownerSubject).eq("clientRequestId", requestId))
      .unique()
    if (existing) {
      if (existing.threadId !== threadId || existing.prompt !== text)
        throw askAIError("ASK_AI_GENERATION_FAILED", "Message request ID was already used")
      return { turnId: existing._id, promptMessageId: existing.promptMessageId, duplicate: true }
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
    // Checked before the cost gate, so a bad image never spends a message.
    const images = imageStorageIds?.length ? await checkTurnImages(ctx, ownerSubject, imageStorageIds) : []
    const [queued, threadTurns] = await Promise.all([
      ctx.db
        .query("askAITurns")
        .withIndex("by_thread_status_created", (q) => q.eq("threadId", threadId).eq("status", "queued"))
        .take(10),
      ctx.db
        .query("askAITurns")
        .withIndex("by_thread_status_created", (q) => q.eq("threadId", threadId))
        .take(MAX_TURNS_PER_THREAD),
    ])
    if (queued.length >= 10) throw askAIError("ASK_AI_RATE_LIMITED", "Ask AI queue is full")
    if (threadTurns.length >= MAX_TURNS_PER_THREAD) {
      throw askAIError("ASK_AI_RATE_LIMITED", "This chat is full. Start a new chat to continue.")
    }
    // Atomic cost gate before any message/turn persistence. Concurrency is enforced at claim
    // time so queued turns can stack safely; burst is enforced on retry only, and enqueue
    // relies on queue depth plus the daily/global/token caps.
    const budgetReservationId = await enforceAskAICostGate(ctx, ownerSubject, {
      enforceBurst: false,
      enforceConcurrent: false,
    })
    const saved = await saveMessage(ctx, components.agent, { threadId, userId: ownerSubject, prompt: text })
    const now = Date.now()
    const wallet = tryNormalizeWallet(await getAuthedWallet(ctx))
    const savedChoice = wallet
      ? askAiSettingsFor(await ctx.db.query("walletProfiles").withIndex("by_wallet", (q) => q.eq("wallet", wallet)).unique())
      : { model: "auto" as const, aaveData: true }
    const turnModel = model ?? savedChoice.model
    const turnAaveData = aaveData ?? savedChoice.aaveData
    const turnId = await ctx.db.insert("askAITurns", {
      threadId,
      ownerSubject,
      clientRequestId: requestId,
      budgetReservationId,
      ...(wallet ? { wallet } : {}),
      promptMessageId: saved.messageId,
      prompt: text,
      ...(turnModel !== "auto" ? { model: turnModel } : {}),
      ...(turnAaveData ? {} : { aaveData: false }),
      ...(sandboxSnapshot ? { sandboxSnapshot } : {}),
      ...(pageMarkets?.length ? { pageMarkets } : {}),
      ...(memory ? { memory: true } : {}),
      ...(images.length ? { imageStorageIds: images.map((image) => image.storageId) } : {}),
      status: "queued",
      timeoutOutcome: "pending",
      createdAt: now,
      updatedAt: now,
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
        createdAt: now,
      })
    }
    if (thread.title === "New Chat") {
      const title = titleFromPrompt(text)
      await ctx.db.patch(thread._id, { title, updatedAt: now })
      await ctx.scheduler.runAfter(0, internal.askAIAgent.nameThread, { threadId, prompt: text, title })
    }
    await ctx.scheduler.runAfter(0, internal.askAIAgent.generateTurn, { turnId })
    return { turnId, promptMessageId: saved.messageId, duplicate: false }
  },
})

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
    if (!turn || turn.status !== "queued") return null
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
      return null
    }
    try {
      await assertConcurrentGenerationCapacity(ctx, turn.ownerSubject)
    } catch {
      const attempt = turn.capacityAttempts ?? 0
      const delay = queueRetryDelay(attempt, String(turnId))
      await ctx.db.patch(turnId, { capacityAttempts: attempt + 1, nextCapacityRetryAt: Date.now() + delay })
      await ctx.scheduler.runAfter(delay, internal.askAIAgent.generateTurn, { turnId })
      return null
    }
    await ctx.db.patch(turnId, {
      status: "running",
      capacityAttempts: 0,
      nextCapacityRetryAt: undefined,
      updatedAt: Date.now(),
    })
    await ctx.scheduler.runAfter(ASK_AI_RUNNING_TIMEOUT_MS, internal.askAI.timeoutRunningTurn, { turnId })
    // The model reads each image from its storage URL; one deleted meanwhile is left out.
    const imageUrls = (await Promise.all((turn.imageStorageIds ?? []).map((id) => ctx.storage.getUrl(id)))).filter(
      (url): url is string => typeof url === "string",
    )
    return {
      ...(imageUrls.length ? { imageUrls } : {}),
      turnId: turn._id,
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
      ...(turn.sandboxSnapshot && turn.sandboxSnapshot.source !== "wallet" ? { sandbox: true } : {}),
    }
  },
})

export const timeoutRunningTurn = internalMutation({
  args: { turnId: v.id("askAITurns") },
  handler: async (ctx, { turnId }) => {
    const turn = await ctx.db.get(turnId)
    if (!turn || turn.status !== "running" || Date.now() - turn.updatedAt < ASK_AI_RUNNING_TIMEOUT_MS) return false
    await recordTurnOutcome(ctx, turn, "timed_out")
    await ctx.db.patch(turnId, { status: "failed", timeoutOutcome: "timed_out", updatedAt: Date.now() })
    await discardStrayAssistantMessage(ctx, turn.threadId)
    // A message that got no reply never counts against the day's 50 (23 Dec review: 2 of 7 used quota unanswered).
    await refundAskAIMessage(ctx, turn.ownerSubject)
    await scheduleNextQueuedTurn(ctx, turn.threadId)
    return true
  },
})

async function scheduleNextQueuedTurn(ctx: MutationCtx, threadId: string) {
  const next = await ctx.db
    .query("askAITurns")
    .withIndex("by_thread_status_created", (q) => q.eq("threadId", threadId).eq("status", "queued"))
    .first()
  if (next) await ctx.scheduler.runAfter(0, internal.askAIAgent.generateTurn, { turnId: next._id })
}

export const turnQueue = query({
  args: { threadId: v.string() },
  handler: async (ctx, { threadId }) => {
    await requireOwnedThread(ctx, threadId)
    // MUST scope to this thread via the threadId prefix index: an owner-wide scan on a live
    // subscription let any user's turn write invalidate every open queue.
    const rows = (
      await Promise.all([
        ctx.db
          .query("askAITurns")
          .withIndex("by_thread_status_created", (q) => q.eq("threadId", threadId).eq("status", "queued"))
          .take(10),
        ctx.db
          .query("askAITurns")
          .withIndex("by_thread_status_created", (q) => q.eq("threadId", threadId).eq("status", "running"))
          .take(1),
        ctx.db
          .query("askAITurns")
          .withIndex("by_thread_status_created", (q) => q.eq("threadId", threadId).eq("status", "failed"))
          .order("desc")
          .take(MAX_FAILED_TURNS_IN_QUEUE),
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
    if (turn.status !== "queued") throw new Error("Only queued turns can be cancelled")
    if (turn.budgetReservationId) await releaseUnstartedReservation(ctx, turn.budgetReservationId)
    await recordTurnOutcome(ctx, turn, "cancelled")
    await ctx.db.patch(turnId, { status: "cancelled", timeoutOutcome: "cancelled", updatedAt: Date.now() })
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
    if (turn.ownerSubject !== ownerSubject || turn.status !== "failed") throw new Error("Ask AI turn cannot be retried")
    // Same atomic cost gate as enqueue/begin — retries must not bypass daily/token/concurrent caps.
    const budgetReservationId = await enforceAskAICostGate(ctx, ownerSubject, {
      enforceBurst: true,
      enforceConcurrent: true,
    })
    await ctx.db.patch(turnId, {
      status: "queued",
      timeoutOutcome: "pending",
      budgetReservationId,
      updatedAt: Date.now(),
    })
    await ctx.scheduler.runAfter(0, internal.askAIAgent.generateTurn, { turnId })
  },
})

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
    await Promise.all(
      streams.map((stream) =>
        abortStream(ctx, components.agent, { streamId: stream.streamId, reason: "Cancelled by user" }),
      ),
    )
    await recordTurnOutcome(ctx, running, "cancelled")
    await ctx.db.patch(running._id, { status: "cancelled", timeoutOutcome: "cancelled", updatedAt: Date.now() })
    await scheduleNextQueuedTurn(ctx, threadId)
    return true
  },
})

export const completeGeneratedTurn = internalMutation({
  args: {
    turnId: v.id("askAITurns"),
    assistantMessageId: v.string(),
    budgetReservationId: v.optional(v.id("askAIBudgetReservations")),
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
  handler: async (ctx, { turnId, assistantMessageId, budgetReservationId, model, usage, richParts }) => {
    const turn = await ctx.db.get(turnId)
    if (!turn) throw new Error("Ask AI turn not found")
    const thread = await ctx.db
      .query("askAIThreads")
      .withIndex("by_thread", (q) => q.eq("threadId", turn.threadId))
      .unique()
    if (!thread || thread.ownerSubject !== turn.ownerSubject) throw new Error("Ask AI turn not found")
    // Cancelled while the stream was finishing: cancelRunningTurn already set the terminal
    // status, so never resurrect it as a completed answer. Mirrors the guard in failTurn.
    if (turn.status !== "running" || (budgetReservationId && turn.budgetReservationId !== budgetReservationId)) return
    const existingParts = await ctx.db
      .query("askAIMessageParts")
      .withIndex("by_message", (q) => q.eq("messageId", assistantMessageId))
      .unique()
    if (richParts && !existingParts)
      await ctx.db.insert("askAIMessageParts", {
        threadId: turn.threadId,
        messageId: assistantMessageId,
        parts: richParts,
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
    failureCode: v.optional(v.literal("ASK_AI_NOT_CONFIGURED")),
  },
  handler: async (ctx, { turnId, budgetReservationId, failureCode }) => {
    const turn = await ctx.db.get(turnId)
    if (!turn) return
    if (turn.status !== "running" || (budgetReservationId && turn.budgetReservationId !== budgetReservationId)) return
    await recordTurnOutcome(ctx, turn, "failed")
    await ctx.db.patch(turn._id, {
      status: "failed",
      timeoutOutcome: "failed",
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
  if (current.value + 1 > ASK_AI_CONFIG.limits.messagesPerDay) return
  await askAIRateLimiter.limit(ctx, "messagesDaily", { key: ownerSubject, count: -1 })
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
    const { ownerSubject } = await requireOwnedThread(ctx, threadId)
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
    const { thread } = await requireOwnedThread(ctx, threadId)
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
 * its messages, rich parts, turns and images all stay stored as a record (Josue, 22 Dec 2026: deleted and archived
 * chats are kept to study from).
 */
export const forget = mutation({
  args: { threadId: v.string() },
  handler: async (ctx, { threadId }) => {
    const { thread } = await requireOwnedThread(ctx, threadId)
    const busy = await ctx.db
      .query("askAITurns")
      .withIndex("by_thread_status_created", (q) => q.eq("threadId", threadId).eq("status", "running"))
      .first()
    if (busy) return { forgotten: false }
    const now = Date.now()
    await ctx.db.patch(thread._id, { status: "deleted", deletedAt: now, updatedAt: now })
    return { forgotten: true }
  },
})

export const rename = mutation({
  args: { threadId: v.string(), title: v.string() },
  handler: async (ctx, { threadId, title }) => {
    const { thread } = await requireOwnedThread(ctx, threadId)
    const nextTitle = cleanThreadTitle(title)
    await ctx.db.patch(thread._id, { title: nextTitle, updatedAt: Date.now() })
    return { threadId, title: nextTitle }
  },
})

export const unarchive = mutation({
  args: { threadId: v.string() },
  handler: async (ctx, { threadId }) => {
    const { thread } = await requireOwnedThread(ctx, threadId)
    await ctx.db.patch(thread._id, { status: "active", updatedAt: Date.now() })
  },
})

/** Settle the specific attempt, even when its turn was cancelled or retried. */
export const settleBudgetReservation = internalMutation({
  args: {
    reservationId: v.id("askAIBudgetReservations"),
    threadId: v.string(),
    model: v.string(),
    complete: v.boolean(),
    usage: v.object({ inputTokens: v.number(), outputTokens: v.number(), totalTokens: v.number() }),
  },
  handler: async (ctx, { reservationId, threadId, model, complete, usage }) => {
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
    // A failed stream can omit the final provider usage; keep the allocation charged.
    const remainingReserved = complete ? 0 : Math.max(0, reservation.tokens - usage.totalTokens)
    await ctx.db.patch(reservationId, {
      tokens: remainingReserved,
      settled: true,
    })
    await adjustAskAICostBucket(
      ctx,
      reservation.ownerSubject,
      reservation.createdAt,
      usage.totalTokens,
      remainingReserved - reservation.tokens,
    )
  },
})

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
 * (with the message store's thread owner), turns, feedback and usage rows move, at most 200 per call: call again until `done`.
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

    let budget = CLAIM_BATCH
    let moved = 0
    const threads = await ctx.db
      .query("askAIThreads")
      .withIndex("by_owner_status_updated", (q) => q.eq("ownerSubject", guestSubject))
      .take(budget)
    for (const thread of threads) {
      await ctx.db.patch(thread._id, { ownerSubject: wallet })
      await updateThreadMetadata(ctx, components.agent, { threadId: thread.threadId, patch: { userId: wallet } })
    }
    moved += threads.length
    budget -= threads.length
    if (budget === 0) return { moved, done: false }

    const turns = await ctx.db
      .query("askAITurns")
      .withIndex("by_owner_request", (q) => q.eq("ownerSubject", guestSubject))
      .take(budget)
    for (const turn of turns) {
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
