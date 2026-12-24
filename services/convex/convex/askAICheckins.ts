// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { v } from "convex/values"
import { internal } from "./_generated/api"
import { internalMutation, internalQuery, mutation, query, type QueryCtx } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { chainSnapshot } from "./lib/askAI/chainSnapshot"
import { healthWatchName } from "./lib/askAI/sandboxSnapshot"
import { notify } from "./lib/notifications"
import { getSessionWallet } from "./walletAuth"

/**
 * Ask AI check-ins: read-only watches a wallet sets up in the chat. A cron reads the latest price, the Portfolio's
 * lowest health factor or a market rate and writes an in-app notification when a watch crosses its line. They never
 * sign or send anything.
 */
// No cap on how many check-ins a wallet keeps (Josue, 23 Dec 2026: Ask AI's only limit is 50 messages a day); the cron
// pages through them.
const REFIRE_MS = 6 * 60 * 60 * 1000

const kind = v.union(v.literal("price"), v.literal("health"), v.literal("rate"))
const direction = v.union(v.literal("above"), v.literal("below"))

const position = v.object({ product: v.union(v.literal("loop"), v.literal("borrow")), marketId: v.string(), label: v.string() })

type Checkin = Doc<"askAICheckins">
type WatchedPosition = NonNullable<Checkin["position"]>

export function describeCheckin(c: Pick<Checkin, "kind" | "symbol" | "direction" | "threshold" | "position">): string {
  const what = c.kind === "health" ? healthWatchName(c.position) : c.kind === "price" ? `${(c.symbol ?? "").toUpperCase()} price` : `${(c.symbol ?? "").toUpperCase()} rate`
  const value = c.kind === "price" ? `$${c.threshold}` : c.kind === "rate" ? `${c.threshold}%` : `${c.threshold}`
  return `${what} ${c.direction} ${value}`
}

export function crossed(c: Pick<Checkin, "direction" | "threshold">, value: number): boolean {
  return c.direction === "above" ? value > c.threshold : value < c.threshold
}

/** The Aave market rows a rate check-in compares, read once per run (`run` passes a shared reader). */
type MarketRows = () => Promise<Doc<"askAIMarketSnapshots">[]>

const marketRowsOf = (ctx: Pick<QueryCtx, "db">): MarketRows => {
  let rows: Promise<Doc<"askAIMarketSnapshots">[]> | undefined
  return () => (rows ??= ctx.db.query("askAIMarketSnapshots").withIndex("by_kind_key", (q) => q.eq("kind", "lending_market")).take(2000))
}

async function currentValue(ctx: Pick<QueryCtx, "db">, c: Checkin, markets: MarketRows = marketRowsOf(ctx)): Promise<number | null> {
  if (c.kind === "health" && c.position) {
    // A loop's LP sits in its market's Borrow account, so "<market>--<debt>" and the market's own id read one account.
    const market = c.position.marketId.split("--")[0]!
    const row = (await chainSnapshot(ctx, c.wallet))?.borrow.find((account) => account.venue === market)
    return row?.healthFactor ?? null
  }
  if (c.kind === "health") {
    const day = await ctx.db.query("walletSnapshots").withIndex("by_wallet_day", (q) => q.eq("wallet", c.wallet)).order("desc").first()
    return day?.lowestHealthFactor ?? null
  }
  if (!c.symbol) return null
  if (c.kind === "price") {
    const row = await ctx.db.query("tokenPrices").withIndex("by_symbol", (q) => q.eq("symbol", c.symbol!)).first()
    return row && row.status !== "invalid" ? row.priceUsd : null
  }
  // Aave rows are keyed `version:chainId:reserveId`; the symbol lives in the payload. Watch the best supply APY.
  const symbol = c.symbol.toLowerCase()
  const rows = await markets()
  let best: number | null = null
  for (const row of rows) {
    const p = (row.payload ?? {}) as { symbol?: unknown; supplyApyPct?: unknown; apyPct?: unknown }
    if (typeof p.symbol !== "string" || p.symbol.toLowerCase() !== symbol) continue
    const apy = typeof p.supplyApyPct === "number" ? p.supplyApyPct : typeof p.apyPct === "number" ? p.apyPct : null
    if (apy !== null && (best === null || apy > best)) best = apy
  }
  return best
}

/** Creates a check-in for a wallet; the Ask AI turn passes its stamped wallet. */
export async function createCheckin(
  ctx: Parameters<typeof notify>[0],
  wallet: string,
  input: { kind: Checkin["kind"]; symbol?: string; direction: Checkin["direction"]; threshold: number; threadId?: string; position?: WatchedPosition },
) {
  const owner = wallet.toLowerCase()
  if (!Number.isFinite(input.threshold)) return { ok: false as const, message: "That threshold is not a number." }
  if (input.kind !== "health" && !input.symbol) return { ok: false as const, message: "Name the token to watch." }
  const doc = {
    wallet: owner,
    kind: input.kind,
    ...(input.symbol ? { symbol: input.symbol.toLowerCase().slice(0, 16) } : {}),
    direction: input.direction,
    threshold: input.threshold,
    paused: false,
    createdAt: Date.now(),
    ...(input.threadId ? { threadId: input.threadId } : {}),
    ...(input.kind === "health" && input.position ? { position: input.position } : {}),
  }
  const id = await ctx.db.insert("askAICheckins", doc)
  return { ok: true as const, id, description: describeCheckin(doc) }
}

const listFor = async (ctx: Pick<QueryCtx, "db">, wallet: string) =>
  (await ctx.db.query("askAICheckins").withIndex("by_wallet", (q) => q.eq("wallet", wallet.toLowerCase())).collect()).map((c) => ({
    id: c._id,
    kind: c.kind,
    symbol: c.symbol,
    direction: c.direction,
    threshold: c.threshold,
    paused: c.paused,
    description: describeCheckin(c),
  }))

export const listForWallet = internalQuery({ args: { wallet: v.string() }, handler: (ctx, { wallet }) => listFor(ctx, wallet) })

export const mine = query({
  args: {},
  handler: async (ctx) => {
    const wallet = await getSessionWallet(ctx)
    return wallet ? listFor(ctx, wallet) : []
  },
})

async function ownCheckin(ctx: Parameters<typeof notify>[0], wallet: string, id: Id<"askAICheckins">) {
  const row = await ctx.db.get(id)
  return row && row.wallet === wallet.toLowerCase() ? row : null
}

export async function updateCheckin(ctx: Parameters<typeof notify>[0], wallet: string, id: Id<"askAICheckins">, change: "pause" | "resume" | "delete") {
  const row = await ownCheckin(ctx, wallet, id)
  if (!row) return { ok: false as const, message: "That check-in was not found." }
  if (change === "delete") await ctx.db.delete(id)
  else await ctx.db.patch(id, { paused: change === "pause" })
  return { ok: true as const, change, description: describeCheckin(row) }
}

export const create = mutation({
  args: { kind, symbol: v.optional(v.string()), direction, threshold: v.number() },
  handler: async (ctx, args) => {
    const wallet = await getSessionWallet(ctx)
    if (!wallet) throw new Error("Connect a wallet first")
    return createCheckin(ctx, wallet, args)
  },
})

export const update = mutation({
  args: { id: v.id("askAICheckins"), change: v.union(v.literal("pause"), v.literal("resume"), v.literal("delete")) },
  handler: async (ctx, { id, change }) => {
    const wallet = await getSessionWallet(ctx)
    if (!wallet) throw new Error("Connect a wallet first")
    return updateCheckin(ctx, wallet, id, change)
  },
})

export const createForWallet = internalMutation({
  args: {
    wallet: v.string(),
    kind,
    symbol: v.optional(v.string()),
    direction,
    threshold: v.number(),
    position: v.optional(position),
    // The Ask AI turn that sets it: the check-in keeps its chat, which its notification opens.
    turnId: v.optional(v.id("askAITurns")),
  },
  handler: async (ctx, { wallet, turnId, ...input }) => {
    const threadId = turnId ? (await ctx.db.get(turnId))?.threadId : undefined
    return createCheckin(ctx, wallet, threadId ? { ...input, threadId } : input)
  },
})

/** Where a check-in's notification goes: the chat that set it, or Ask AI's new chat for one set before chats kept. */
export const checkinHref = (c: Pick<Checkin, "threadId">) => (c.threadId ? `/ask?chat=${encodeURIComponent(c.threadId)}` : "/ask")

export const updateForWallet = internalMutation({
  args: { wallet: v.string(), id: v.string(), change: v.union(v.literal("pause"), v.literal("resume"), v.literal("delete")) },
  handler: async (ctx, { wallet, id, change }) => {
    const checkinId = ctx.db.normalizeId("askAICheckins", id)
    if (!checkinId) return { ok: false as const, message: "That check-in was not found." }
    return updateCheckin(ctx, wallet, checkinId, change)
  },
})

/** Active check-ins one run step reads; a full page schedules the next, so every active check-in is checked. */
export const CHECKIN_PAGE = 200

/** The cron: every active check-in, a page at a time; a crossing notifies at most once per refire window. */
export const run = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { cursor }) => {
    const now = Date.now()
    const page = await ctx.db.query("askAICheckins").withIndex("by_paused", (q) => q.eq("paused", false)).paginate({ cursor: cursor ?? null, numItems: CHECKIN_PAGE })
    const active = page.page
    const markets = marketRowsOf(ctx)
    let fired = 0
    for (const c of active) {
      if (c.lastFiredAt && now - c.lastFiredAt < REFIRE_MS) continue
      const value = await currentValue(ctx, c, markets)
      if (value === null || !crossed(c, value)) continue
      await notify(ctx, {
        wallet: c.wallet,
        category: "positions",
        kind: "ask-checkin",
        title: describeCheckin(c),
        body: `Now ${c.kind === "price" ? `$${value.toFixed(2)}` : value.toFixed(2)}.`,
        href: checkinHref(c),
        dedupeKey: `ask-checkin:${c._id}:${now}`,
        at: now,
      })
      await ctx.db.patch(c._id, { lastFiredAt: now })
      fired++
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.askAICheckins.run, { cursor: page.continueCursor })
    return { checked: active.length, fired }
  },
})
