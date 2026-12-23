// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/**
 * Support Center persistence. Every request sent from the Support Center form is written here so the team has a
 * durable, queryable record. Anyone can write in, in every network mode, because a visitor who cannot sign in (no
 * wallet yet, or trying the Sandbox) is often the one who needs help:
 *  - a signed-in sender is recorded under the wallet taken from ctx.auth, never from the client, so it cannot be
 *    spoofed;
 *  - a sender without a wallet (signed out, the Sandbox, an Ask AI guest) is recorded without one.
 * Hourly caps bound storage abuse: one per wallet, and one shared by every sender without a wallet, since a mutation
 * cannot tell those senders apart. Inputs are validated and clamped server-side; client-supplied lengths are never
 * trusted.
 *
 * Each stored request schedules one email to the team (`notifySupportRequest`, lib/supportEmail.ts), only when the
 * deployment has RESEND_API_KEY and SUPPORT_NOTIFY_EMAIL set: without them the request is stored and no action runs.
 */

import { codedError } from "./codedError"
import { v } from "convex/values"
import { internal } from "./_generated/api"
import { internalAction, internalQuery, mutation } from "./_generated/server"
import { emailSettings, sendTeamEmail, supportRequestEmail } from "./lib/supportEmail"
import { getSessionWallet } from "./walletAuth"
import { normalizeWallet } from "./lib/wallet"

const MESSAGE_MIN = 10
const MESSAGE_MAX = 5000
const FIELD_MAX = 200
const HOUR_MS = 60 * 60 * 1000

/** Hourly support-request cap of one wallet (anti-abuse). Exported for tests. */
export const MAX_REQUESTS_PER_HOUR = 20

/**
 * Hourly cap shared by every sender without a wallet. It bounds what callers nobody can identify may store; when it
 * is full, signed-in wallets can still send under their own cap. Exported for tests.
 */
export const MAX_ANONYMOUS_REQUESTS_PER_HOUR = 100

function clamp(value: string, max: number) {
  return value.trim().slice(0, max)
}

export const submitSupportRequest = mutation({
  args: {
    category: v.string(),
    categoryLabel: v.optional(v.string()),
    topic: v.string(),
    topicLabel: v.optional(v.string()),
    message: v.string(),
    userEmail: v.optional(v.string()),
    userAgent: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Resolved first: a wallet session that has ended fails with SESSION_ENDED instead of quietly sending without
    // its wallet, so the client can decide what to do.
    const session = await getSessionWallet(ctx)
    const wallet = session ? normalizeWallet(session) : undefined

    // Coded errors: Convex replaces a plain Error's message with "Server Error" in production.
    const message = args.message.trim()
    if (message.length < MESSAGE_MIN) {
      throw codedError(`INVALID_SUPPORT_REQUEST: describe the issue in at least ${MESSAGE_MIN} characters.`)
    }
    const category = clamp(args.category, FIELD_MAX)
    const topic = clamp(args.topic, FIELD_MAX)
    if (!category || !topic) {
      throw codedError("INVALID_SUPPORT_REQUEST: choose a category and topic before sending.")
    }

    // Rows without a wallet sit under `undefined` in the same index, so one bounded read serves both caps.
    // `take(cap)` stops at the cap instead of collecting the whole trailing hour to count it.
    const now = Date.now()
    const cap = wallet ? MAX_REQUESTS_PER_HOUR : MAX_ANONYMOUS_REQUESTS_PER_HOUR
    const recent = await ctx.db
      .query("supportRequests")
      .withIndex("by_wallet_created", (q) => q.eq("wallet", wallet).gte("createdAt", now - HOUR_MS))
      .take(cap)
    if (recent.length >= cap) {
      throw codedError(`RATE_LIMITED: more than ${cap} support requests in the last hour.`)
    }

    const fields = {
      wallet,
      userEmail: args.userEmail ? clamp(args.userEmail, FIELD_MAX) : undefined,
      category,
      categoryLabel: args.categoryLabel ? clamp(args.categoryLabel, FIELD_MAX) : undefined,
      topic,
      topicLabel: args.topicLabel ? clamp(args.topicLabel, FIELD_MAX) : undefined,
      message: message.slice(0, MESSAGE_MAX),
      userAgent: args.userAgent ? clamp(args.userAgent, FIELD_MAX) : undefined,
      createdAt: now,
    }
    const id = await ctx.db.insert("supportRequests", { ...fields, status: "new" })

    // One action per request, and none at all when email is not set up. It runs after this mutation commits, so a
    // failed send never loses the stored request.
    if (emailSettings()) {
      await ctx.scheduler.runAfter(0, internal.support.notifySupportRequest, fields)
    } else {
      console.warn("[support] request stored; no email: RESEND_API_KEY or SUPPORT_NOTIFY_EMAIL is not set")
    }

    return { id: String(id) }
  },
})

/** Emails the team one stored support request. Never throws: a missing setting or a failed send is logged. */
export const notifySupportRequest = internalAction({
  args: {
    wallet: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    category: v.string(),
    categoryLabel: v.optional(v.string()),
    topic: v.string(),
    topicLabel: v.optional(v.string()),
    message: v.string(),
    userAgent: v.optional(v.string()),
    createdAt: v.number(),
  },
  handler: async (_ctx, args) => {
    return await sendTeamEmail(supportRequestEmail(args))
  },
})

/**
 * Most-recent support requests (newest first). For an internal triage view only —
 * these rows contain other users' PII (wallet, email, message), so this is an
 * `internalQuery` and is never exposed on the public `api`.
 */
export const listRecentSupportRequests = internalQuery({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    const take = Math.min(Math.max(limit ?? 50, 1), 200)
    return await ctx.db.query("supportRequests").withIndex("by_created_at").order("desc").take(take)
  },
})
