// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { codedError } from "../codedError"
import { v } from "convex/values"
import { internalMutation, mutation, query } from "../_generated/server"
import { getAuthSubject, getSessionWallet } from "../walletAuth"
import { noteFirstSeen } from "../lib/membership.ts"
import { type StoredPreferences, savedPreferenceFields, sanitizeStoredPreferences } from "../lib/preferences.ts"
import { normalizeWallet } from "../lib/wallet.ts"
import { consumeWriteBudget } from "../writeRateLimit"

export { alertSettingsFor, askAiSettingsFor, slippageBpsFor } from "../lib/preferences.ts"

const preferencesValidator = v.object({
  theme: v.optional(v.union(v.literal("light"), v.literal("dark"), v.literal("system"))),
  language: v.optional(v.string()),
  currency: v.optional(v.string()),
  showDollarAmounts: v.optional(v.boolean()),
  name: v.optional(v.string()),
  dexSources: v.optional(v.array(v.string())),
  ...savedPreferenceFields,
})

type Preferences = StoredPreferences & {
  theme?: "light" | "dark" | "system"
  language?: string
  currency?: string
  showDollarAmounts?: boolean
  name?: string
  dexSources?: string[]
}

function sanitizePreferences(preferences: Preferences): Preferences {
  const sanitized = sanitizeStoredPreferences({ ...preferences })

  if (typeof sanitized.name === "string") {
    // An empty name is kept so the merge replaces the saved one; `withoutClearedFields` then drops it.
    sanitized.name = sanitized.name.trim().slice(0, 10)
  }
  if (typeof sanitized.language === "string") {
    const language = sanitized.language.trim().slice(0, 12)
    if (language) sanitized.language = language
    else delete sanitized.language
  }
  if (typeof sanitized.currency === "string") {
    const currency = sanitized.currency.trim().slice(0, 12)
    if (currency) sanitized.currency = currency
    else delete sanitized.currency
  }
  if (sanitized.dexSources) {
    sanitized.dexSources = sanitized.dexSources
      .map((source) => source.trim().slice(0, 40))
      .filter(Boolean)
      .slice(0, 24)
  }

  return sanitized
}

/**
 * Slippage 0 is Auto, and an empty last-open thread or name is none: the stored preferences leave them out, the same as
 * never set.
 */
function withoutClearedFields<T extends { slippageBps?: number; askAiLastThreadId?: string; name?: string }>(p: T): T {
  const out = { ...p }
  if (out.slippageBps !== undefined && out.slippageBps <= 0) delete out.slippageBps
  if (out.askAiLastThreadId !== undefined && !out.askAiLastThreadId) delete out.askAiLastThreadId
  if (out.name !== undefined && !out.name) delete out.name
  return out
}

/** Deep equality for plain JSON values; object key order does not matter. */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ak = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined)
  const bk = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined)
  if (ak.length !== bk.length) return false
  return ak.every((k) => sameJson((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
}

/** The newer of the stored and the incoming client time; a missing, non-finite or negative incoming time changes nothing. */
function newerClientTime(existing: number | undefined, incoming: number | undefined): number | undefined {
  if (incoming === undefined || !Number.isFinite(incoming) || incoming < 0) return existing
  return existing === undefined ? Math.floor(incoming) : Math.max(existing, Math.floor(incoming))
}

/**
 * The signed-in wallet's profile, or null before its first save. `preferencesUpdatedAt` is the newest `clientUpdatedAt`
 * a save carried: a client that saved later than it ignores this echo.
 */
export const getMine = query({
  args: {},
  handler: async (ctx) => {
    const wallet = await getSessionWallet(ctx)
    if (!wallet) throw codedError("UNAUTHENTICATED: connect a wallet and sign in to read your profile.")
    return ctx.db
      .query("walletProfiles")
      .withIndex("by_wallet", (q) => q.eq("wallet", wallet))
      .unique()
  },
})

/**
 * Merges the given fields into the signed-in wallet's preferences (fields left out keep their value). `clientUpdatedAt`
 * is the client's time of the change, in ms; the profile keeps the largest one seen as `preferencesUpdatedAt` and
 * returns it.
 */
export const savePreferences = mutation({
  args: { preferences: preferencesValidator, clientUpdatedAt: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ status: "created" | "updated"; preferencesUpdatedAt: number | null }> => {
    const session = await getSessionWallet(ctx)
    if (!session) throw codedError("UNAUTHENTICATED: connect a wallet and sign in to update your profile.")
    const wallet = normalizeWallet(session)

    const [existing, authSubject] = await Promise.all([
      ctx.db
        .query("walletProfiles")
        .withIndex("by_wallet", (q) => q.eq("wallet", wallet))
        .unique(),
      getAuthSubject(ctx),
    ])
    const now = Date.now()
    const incoming = sanitizePreferences(args.preferences)

    const preferencesUpdatedAt = newerClientTime(existing?.preferencesUpdatedAt, args.clientUpdatedAt)

    if (existing) {
      const merged = withoutClearedFields({ ...existing.preferences, ...incoming })
      // An unchanged save writes nothing, so it does not rerun every open getMine subscription.
      if (sameJson(merged, existing.preferences ?? {}) && (existing.authSubject || !authSubject)) {
        return { status: "updated" as const, preferencesUpdatedAt: existing.preferencesUpdatedAt ?? null }
      }
      await consumeWriteBudget(ctx, `wallet:${wallet}`)
      await ctx.db.patch(existing._id, {
        authSubject: existing.authSubject ?? authSubject ?? undefined,
        preferences: merged,
        ...(preferencesUpdatedAt === undefined ? {} : { preferencesUpdatedAt }),
        updatedAt: now,
      })
      return { status: "updated" as const, preferencesUpdatedAt: preferencesUpdatedAt ?? null }
    }

    await consumeWriteBudget(ctx, `wallet:${wallet}`)
    await ctx.db.insert("walletProfiles", {
      wallet,
      authSubject: authSubject ?? undefined,
      preferences: withoutClearedFields(incoming),
      ...(preferencesUpdatedAt === undefined ? {} : { preferencesUpdatedAt }),
      createdAt: now,
      updatedAt: now,
    })
    await noteFirstSeen(ctx, wallet, now, "profile")
    return { status: "created" as const, preferencesUpdatedAt: preferencesUpdatedAt ?? null }
  },
})
