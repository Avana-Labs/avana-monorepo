// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/**
 * Support Center persistence. Every request sent from the Support Center form is written here so the team has a
 * durable, queryable record. Anyone can write in, in every network mode, because a visitor who cannot sign in (no
 * wallet yet, or trying the Sandbox) is often the one who needs help:
 *  - a signed-in sender is recorded under the wallet taken from ctx.auth, never from the client, so it cannot be
 *    spoofed;
 *  - a sender without a wallet (signed out, the Sandbox, an Ask AI guest) is recorded without one.
 * Hourly caps bound storage abuse: one per wallet and one shared by all wallets, one per visitor without a wallet and
 * one shared by all of those visitors, each counted by the rate limiter, so a refused call reads no stored request. A mutation cannot see who calls it, so the app's /api/support route names the visitor: it sends the caller's
 * IP with the server-only secret, and only a salted hash of it is stored. A call made without the route shares a cap of
 * its own, so it can never use up the visitors' one. Inputs are validated and clamped server-side; client-supplied
 * lengths are never trusted.
 *
 * Each stored request schedules one email to the team (`notifySupportRequest`, lib/supportEmail.ts), only when the
 * deployment has RESEND_API_KEY and SUPPORT_NOTIFY_EMAIL set: without them the request is stored and no action runs.
 */

import { codedError } from "./codedError"
import { RateLimiter } from "@convex-dev/rate-limiter"
import { v } from "convex/values"
import { components, internal } from "./_generated/api"
import { type MutationCtx, internalAction, internalQuery, mutation } from "./_generated/server"
import { hmacHex, sameText } from "./lib/keeperHealth"
import { emailSettings, sendTeamEmail, supportRequestEmail } from "./lib/supportEmail"
import { getSessionWallet } from "./walletAuth"
import { normalizeWallet } from "./lib/wallet"

const MESSAGE_MIN = 10
const MESSAGE_MAX = 5000
const FIELD_MAX = 200
const HOUR_MS = 60 * 60 * 1000

/** Hourly support-request cap of one wallet (anti-abuse). Exported for tests. */
export const MAX_REQUESTS_PER_HOUR = 20

/** Hourly cap of one visitor without a wallet, by the network they write from. Exported for tests. */
export const MAX_VISITOR_REQUESTS_PER_HOUR = 5

/**
 * Hourly cap shared by every visitor without a wallet: the safety net over the per-visitor cap. Calls that name no
 * visitor share another of the same size. When either is full, wallets still send under their own. Exported for tests.
 */
export const MAX_ANONYMOUS_REQUESTS_PER_HOUR = 100

/**
 * Hourly cap shared by every signed-in wallet: past it, each wallet's first request of the hour is stored without an
 * email and its others are refused; one email an hour tells the team. Exported for tests.
 */
export const MAX_SIGNED_IN_REQUESTS_PER_HOUR = 200

const hourly = (rate: number) => ({ kind: "fixed window" as const, rate, period: HOUR_MS })
const caps = new RateLimiter(components.rateLimiter, {
  supportWallet: hourly(MAX_REQUESTS_PER_HOUR),
  supportSignedIn: hourly(MAX_SIGNED_IN_REQUESTS_PER_HOUR),
  supportCrowdedEmail: hourly(1),
  supportVisitor: hourly(MAX_VISITOR_REQUESTS_PER_HOUR),
  supportVisitors: hourly(MAX_ANONYMOUS_REQUESTS_PER_HOUR),
  supportUnnamed: hourly(MAX_ANONYMOUS_REQUESTS_PER_HOUR),
})
type Cap = "supportWallet" | "supportSignedIn" | "supportCrowdedEmail" | "supportVisitor" | "supportVisitors" | "supportUnnamed"
const under = async (ctx: MutationCtx, cap: Cap, key?: string) => (await caps.limit(ctx, cap, key ? { key } : {})).ok
const refused = (cap: number) => codedError(`RATE_LIMITED: more than ${cap} support requests in the last hour.`)

const CROWDED_NOTE = `[More than ${MAX_SIGNED_IN_REQUESTS_PER_HOUR} signed-in requests came in this hour. The rest of the hour's are stored without an email.]`

function clamp(value: string, max: number) {
  return value.trim().slice(0, max)
}

/** The salted hash a visitor's requests are counted under, never the IP. Refuses a caller without the server's secret. */
async function visitorHashOf({ ip, secret }: { ip: string; secret: string }): Promise<string> {
  const required = process.env.CONVEX_RATE_LIMIT_SECRET
  if (!required || !sameText(secret, required)) throw codedError("UNAUTHORIZED: support visitor secret required.")
  return (await hmacHex(required, `support-visitor:${(ip || "unknown").slice(0, 100)}`)).slice(0, 32)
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
    /** The visitor /api/support sends for: their IP, with the secret that shows the app's own server is calling. */
    visitor: v.optional(v.object({ ip: v.string(), secret: v.string() })),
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

    const now = Date.now()
    const visitorHash = !wallet && args.visitor ? await visitorHashOf(args.visitor) : undefined
    let crowded = false
    if (wallet) {
      if (!(await under(ctx, "supportWallet", wallet))) throw refused(MAX_REQUESTS_PER_HOUR)
      crowded = !(await under(ctx, "supportSignedIn"))
      // A script's wallets can fill the shared cap, so a wallet's first request of the hour is still kept.
      const earlier =
        crowded &&
        (await ctx.db
          .query("supportRequests")
          .withIndex("by_wallet_created", (q) => q.eq("wallet", wallet).gte("createdAt", now - HOUR_MS))
          .first())
      if (earlier) throw refused(MAX_SIGNED_IN_REQUESTS_PER_HOUR)
    } else {
      if (visitorHash && !(await under(ctx, "supportVisitor", visitorHash))) throw refused(MAX_VISITOR_REQUESTS_PER_HOUR)
      if (!(await under(ctx, visitorHash ? "supportVisitors" : "supportUnnamed"))) throw refused(MAX_ANONYMOUS_REQUESTS_PER_HOUR)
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
    const id = await ctx.db.insert("supportRequests", { ...fields, ...(visitorHash ? { visitorHash } : {}), status: "new" })

    // One action per request, and none at all when email is not set up. It runs after this mutation commits, so a
    // failed send never loses the stored request.
    const mailed = !crowded || (await under(ctx, "supportCrowdedEmail"))
    if (!mailed) {
      console.warn("[support] request stored; no email: the hour's shared cap is full")
    } else if (emailSettings()) {
      const message = crowded ? `${fields.message}\n\n${CROWDED_NOTE}` : fields.message
      await ctx.scheduler.runAfter(0, internal.support.notifySupportRequest, { ...fields, message })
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
