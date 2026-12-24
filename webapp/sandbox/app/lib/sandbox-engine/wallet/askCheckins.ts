/**
 * Ask AI check-ins in the Sandbox. On a chain the backend keeps a wallet's check-ins (services/convex askAICheckins.ts)
 * and its cron writes the alert; the Sandbox has no wallet there, so Ask AI hands the check-in to this tab, which keeps
 * it here and checks it each time prices refresh. A crossing shows in the Sandbox bell (wallet/notifications.ts).
 * Read-only watches: they never trade.
 */

import { v } from "../values"
import { mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server"
import type { Doc } from "../_generated/dataModel"
import { requireSandboxWallet } from "../sandbox/auth"
import { validatedTokenPriceUsd } from "../sandbox/oraclePrice"
import { liveLoopHealth, liveLoopHealthFactors, withLiveBorrowHealth } from "./notifications"

type Ctx = QueryCtx | MutationCtx
type Checkin = Doc<"askCheckins">
type Kind = "price" | "health" | "rate"
type Direction = "above" | "below"

const kind = v.union(v.literal("price"), v.literal("health"), v.literal("rate"))
const direction = v.union(v.literal("above"), v.literal("below"))
const position = v.object({ product: v.union(v.literal("loop"), v.literal("borrow")), marketId: v.string(), label: v.string() })

/** The backend's wording (askAICheckins.ts describeCheckin), so a check-in reads the same on every network. */
export function describeCheckin(c: { kind: Kind; symbol?: string; position?: { label: string }; direction: Direction; threshold: number }): string {
  const symbol = (c.symbol ?? "").toUpperCase()
  const what = c.kind === "health" ? (c.position ? `${c.position.label} health factor` : "Lowest health factor of all positions") : c.kind === "price" ? `${symbol} price` : `${symbol} rate`
  const value = c.kind === "price" ? `$${c.threshold}` : c.kind === "rate" ? `${c.threshold}%` : `${c.threshold}`
  return `${what} ${c.direction} ${value}`
}

export function crossed(c: { direction: Direction; threshold: number }, value: number): boolean {
  return c.direction === "above" ? value > c.threshold : value < c.threshold
}

/** "Now $3,412.50" for a price, "Now 1.42" for a health factor, "Now 4.10%" for a rate. */
export function nowLine(k: Kind, value: number): string {
  if (k === "price") return `Now $${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.`
  return k === "rate" ? `Now ${value.toFixed(2)}%.` : `Now ${value.toFixed(2)}.`
}

/**
 * The wallet's lowest health factor, as the Portfolio and Ask AI's panel give it: its Borrow markets and its open loops,
 * both at today's prices (the stored risk snapshot read 1.36 beside Portfolio's 1.41). Loops were left out, so a Sandbox
 * wallet whose lowest health factor is a loop's (1.81) never fired "Health factor below 1.9" (#73, 23 Dec).
 */
async function lowestHealth(ctx: Ctx, wallet: string): Promise<number | null> {
  const borrow = (await borrowHealth(ctx, wallet)).map((row) => row.health)
  const values = [...borrow, ...(await liveLoopHealthFactors(ctx, wallet))].filter(Number.isFinite)
  return values.length ? Math.min(...values) : null
}

/** One loop's or loan's health factor at today's prices; null once it is closed or owes nothing. */
async function positionHealth(ctx: Ctx, wallet: string, watched: { product: "loop" | "borrow"; marketId: string }): Promise<number | null> {
  const rows = watched.product === "loop" ? await liveLoopHealth(ctx, wallet) : await borrowHealth(ctx, wallet)
  return rows.find((row) => row.market === watched.marketId)?.health ?? null
}

/** Each Borrow market with debt and its health factor at today's prices. */
async function borrowHealth(ctx: Ctx, wallet: string): Promise<Array<{ market: string; health: number }>> {
  const latest = await ctx.db
    .query("riskSnapshots")
    .withIndex("by_wallet_at", (q) => q.eq("wallet", wallet))
    .order("desc")
    .first()
  const [live] = latest ? await withLiveBorrowHealth(ctx, wallet, [latest]) : []
  const rows: Array<{ market: string; wad: string | null }> = live?.markets
    ? live.markets.map((row: { marketSlug: string; healthFactorWad: string | null }) => ({ market: row.marketSlug, wad: row.healthFactorWad }))
    : (live?.spokes ?? []).map((row: { spokeId: string; healthFactorWad: string | null }) => ({ market: row.spokeId, wad: row.healthFactorWad }))
  return rows.flatMap(({ market, wad }) => (wad === null ? [] : [{ market, health: Number(wad) / 1e18 }]))
}

async function bestLendRate(ctx: Ctx, symbol: string): Promise<number | null> {
  let best: number | null = null
  for (const market of await ctx.db.query("lendMarkets").collect()) {
    if (market.symbol.toLowerCase() !== symbol) continue
    const day = await ctx.db
      .query("lendDailyStats")
      .withIndex("by_slug_day", (q) => q.eq("slug", market.slug))
      .order("desc")
      .first()
    if (day && (best === null || day.supplyApyPct > best)) best = day.supplyApyPct
  }
  return best
}

/** The value a check-in watches, as the Sandbox has it now; null when it has none. */
export async function checkinValue(ctx: Ctx, c: Pick<Checkin, "wallet" | "kind" | "symbol" | "position">): Promise<number | null> {
  if (c.kind === "health") return c.position ? positionHealth(ctx, c.wallet, c.position) : lowestHealth(ctx, c.wallet)
  if (!c.symbol) return null
  return c.kind === "price" ? validatedTokenPriceUsd(ctx, c.symbol) : bestLendRate(ctx, c.symbol)
}

/** A check-in fires again only after this long (the backend's refire window). */
const REFIRE_MS = 6 * 60 * 60 * 1000

/** Stamps every active check-in that has crossed its line; runs when one is set and each time prices refresh. */
export async function evaluateCheckins(ctx: MutationCtx, wallet?: string): Promise<number> {
  const rows = wallet
    ? await ctx.db.query("askCheckins").withIndex("by_wallet", (q) => q.eq("wallet", wallet)).collect()
    : await ctx.db.query("askCheckins").collect()
  const now = Date.now()
  let fired = 0
  for (const c of rows) {
    if (c.paused || (c.firedAt !== undefined && now - c.firedAt < REFIRE_MS)) continue
    const value = await checkinValue(ctx, c)
    if (value === null || !crossed(c, value)) continue
    await ctx.db.patch(c._id, { firedAt: now, fires: [...(c.fires ?? []), { at: now, value }].slice(-20) })
    fired++
  }
  return fired
}

const rowOf = (c: Checkin) => ({
  id: String(c._id),
  kind: c.kind,
  symbol: c.symbol,
  direction: c.direction,
  threshold: c.threshold,
  paused: c.paused,
  description: describeCheckin(c),
})

/** The Sandbox wallet's check-ins, oldest first, in the backend's `askAICheckins:mine` shape. */
export const mine = query({
  args: { wallet: v.string() },
  handler: async (ctx, args) => {
    const wallet = await requireSandboxWallet(ctx, args.wallet)
    const rows = await ctx.db.query("askCheckins").withIndex("by_wallet", (q) => q.eq("wallet", wallet)).collect()
    return rows.sort((a, b) => a.createdAt - b.createdAt).map(rowOf)
  },
})

/**
 * Sets a check-in Ask AI handed to the tab. `key` is the Ask AI tool call it came from: the same answer read again
 * (a reload, a second tab) sets nothing new.
 */
export const create = mutation({
  args: { wallet: v.string(), key: v.string(), kind, symbol: v.optional(v.string()), direction, threshold: v.number(), position: v.optional(position), threadId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const wallet = await requireSandboxWallet(ctx, args.wallet)
    const key = args.key.slice(0, 200)
    const existing = await ctx.db.query("askCheckins").withIndex("by_key", (q) => q.eq("key", key)).first()
    if (existing) return { ok: true as const, id: String(existing._id), description: describeCheckin(existing), created: false }
    if (!Number.isFinite(args.threshold)) return { ok: false as const, message: "That threshold is not a number." }
    if (args.kind !== "health" && !args.symbol) return { ok: false as const, message: "Name the token to watch." }
    const doc = {
      wallet,
      key,
      kind: args.kind,
      ...(args.symbol ? { symbol: args.symbol.toLowerCase().slice(0, 16) } : {}),
      direction: args.direction,
      threshold: args.threshold,
      ...(args.kind === "health" && args.position ? { position: args.position } : {}),
      paused: false,
      createdAt: Date.now(),
      ...(args.threadId ? { threadId: args.threadId.slice(0, 64) } : {}),
    }
    const id = await ctx.db.insert("askCheckins", doc)
    await evaluateCheckins(ctx, wallet)
    return { ok: true as const, id: String(id), description: describeCheckin(doc), created: true }
  },
})

/** Pauses, resumes or deletes one of the Sandbox wallet's check-ins (the Check-ins pop-up, or Ask AI). */
export const update = mutation({
  args: { wallet: v.string(), id: v.string(), change: v.union(v.literal("pause"), v.literal("resume"), v.literal("delete")) },
  handler: async (ctx, args) => {
    const wallet = await requireSandboxWallet(ctx, args.wallet)
    const row = (await ctx.db.query("askCheckins").withIndex("by_wallet", (q) => q.eq("wallet", wallet)).collect()).find(
      (c) => String(c._id) === args.id,
    )
    if (!row) return { ok: false as const, message: "That check-in was not found." }
    if (args.change === "delete") await ctx.db.delete(row._id)
    else await ctx.db.patch(row._id, { paused: args.change === "pause" })
    if (args.change === "resume") await evaluateCheckins(ctx, wallet)
    return { ok: true as const, change: args.change, description: describeCheckin(row) }
  },
})

/** Every crossing of the wallet's check-ins, for the bell's feed. */
export async function readCheckinFires(ctx: Ctx, wallet: string) {
  const rows = await ctx.db.query("askCheckins").withIndex("by_wallet", (q) => q.eq("wallet", wallet)).collect()
  return rows.flatMap((c) =>
    (c.fires ?? []).map((fire: { at: number; value: number }) => ({
      id: `ask-checkin:${String(c._id)}:${fire.at}`,
      title: describeCheckin(c),
      kind: c.kind,
      ...fire,
      ...(c.threadId ? { threadId: c.threadId } : {}),
    })),
  )
}
