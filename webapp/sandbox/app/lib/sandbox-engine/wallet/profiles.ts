import { codedError } from "../codedError"
import { v } from "../values"
import { mutation, query } from "../_generated/server"
import { getAuthedWallet, getAuthSubject } from "../sandbox/auth"

const preferencesValidator = v.object({
  theme: v.optional(v.union(v.literal("light"), v.literal("dark"), v.literal("system"))),
  language: v.optional(v.string()),
  currency: v.optional(v.string()),
  showDollarAmounts: v.optional(v.boolean()),
  name: v.optional(v.string()),
  dexSources: v.optional(v.array(v.string())),
})

type Preferences = {
  theme?: "light" | "dark" | "system"
  language?: string
  currency?: string
  showDollarAmounts?: boolean
  name?: string
  dexSources?: string[]
}

function sanitizePreferences(preferences: Preferences): Preferences {
  const sanitized = { ...preferences }

  if (typeof sanitized.name === "string") {
    // An empty name is kept here so the merge below replaces the saved one; `withoutEmptyName` then drops it.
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

/** A cleared name leaves the profile without one, the same as never set. */
function withoutEmptyName(preferences: Preferences): Preferences {
  const out = { ...preferences }
  if (out.name === "") delete out.name
  return out
}

export const getMine = query({
  args: {},
  handler: async (ctx) => {
    const wallet = await getAuthedWallet(ctx)
    if (!wallet) throw codedError("UNAUTHENTICATED: connect a wallet and sign in to read your profile.")
    return ctx.db
      .query("walletProfiles")
      .withIndex("by_wallet", (q) => q.eq("wallet", wallet))
      .unique()
  },
})

export const savePreferences = mutation({
  // `clientUpdatedAt` is accepted for the live app's signature (the app sends it); one browser needs no echo time.
  args: { preferences: preferencesValidator, clientUpdatedAt: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const wallet = await getAuthedWallet(ctx)
    if (!wallet) throw codedError("UNAUTHENTICATED: connect a wallet and sign in to update your profile.")

    const [existing, authSubject] = await Promise.all([
      ctx.db
        .query("walletProfiles")
        .withIndex("by_wallet", (q) => q.eq("wallet", wallet))
        .unique(),
      getAuthSubject(ctx),
    ])
    const now = Date.now()
    const incoming = sanitizePreferences(args.preferences)

    if (existing) {
      await ctx.db.patch(existing._id, {
        authSubject: existing.authSubject ?? authSubject ?? undefined,
        preferences: withoutEmptyName({ ...existing.preferences, ...incoming }),
        updatedAt: now,
      })
      return "updated" as const
    }

    await ctx.db.insert("walletProfiles", {
      wallet,
      authSubject: authSubject ?? undefined,
      preferences: withoutEmptyName(incoming),
      createdAt: now,
      updatedAt: now,
    })
    return "created" as const
  },
})

