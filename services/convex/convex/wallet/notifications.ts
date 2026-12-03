// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The signed-in wallet's notifications (written by lib/notifications.ts): `list` newest first with an optional category
// and text search, `unreadCount`, `markAllRead` and `clearAll`. Every function is gated on the wallet's own session.

import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { internalMutation, mutation, query } from "../_generated/server";
import { consumeWriteBudget } from "../writeRateLimit";
import { requireWalletSession } from "../walletAuth";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
/** Rows a search reads at most; older notifications are not searched. */
const SCAN_LIMIT = 500;
/** The unread count stops here; the app shows more as "99+". */
const UNREAD_CAP = 100;
/** Notifications older than this are deleted by the daily prune. */
export const NOTIFICATION_RETENTION_MS = 90 * 86_400_000;
/** Rows one mark or clear call changes; a larger backlog takes another call. */
const WRITE_BATCH = 500;

const category = v.union(v.literal("earn"), v.literal("borrow"), v.literal("loop"), v.literal("rewards"), v.literal("positions"));

export interface NotificationRow {
  readonly id: string;
  readonly category: Doc<"notifications">["category"];
  readonly kind: string;
  readonly title: string;
  readonly body: string;
  readonly href?: string;
  readonly createdAt: number;
  readonly read: boolean;
}

const rowOf = (n: Doc<"notifications">): NotificationRow => ({
  id: n._id,
  category: n.category,
  kind: n.kind,
  title: n.title,
  body: n.body,
  ...(n.href ? { href: n.href } : {}),
  createdAt: n.createdAt,
  read: n.readAt !== undefined,
});

/** The wallet's notifications, newest first: `limit` defaults to 50 and is at most 100. */
export const list = query({
  args: { wallet: v.string(), category: v.optional(category), search: v.optional(v.string()), limit: v.optional(v.number()) },
  handler: async (ctx, { wallet, category, search, limit }): Promise<NotificationRow[]> => {
    const w = await requireWalletSession(ctx, wallet);
    const n = Math.min(Math.max(Math.floor(limit ?? DEFAULT_LIMIT), 1), MAX_LIMIT);
    const needle = search?.trim().toLowerCase().slice(0, 100) ?? "";
    const q = ctx.db.query("notifications").withIndex("by_wallet_created", (q) => q.eq("wallet", w)).order("desc");
    if (!category && !needle) return (await q.take(n)).map(rowOf);
    const out: NotificationRow[] = [];
    for (const row of await q.take(SCAN_LIMIT)) {
      if (category && row.category !== category) continue;
      if (needle && !row.title.toLowerCase().includes(needle) && !row.body.toLowerCase().includes(needle)) continue;
      out.push(rowOf(row));
      if (out.length >= n) break;
    }
    return out;
  },
});

export const unreadCount = query({
  args: { wallet: v.string() },
  handler: async (ctx, { wallet }): Promise<number> => {
    const w = await requireWalletSession(ctx, wallet);
    return (await ctx.db.query("notifications").withIndex("by_wallet_read", (q) => q.eq("wallet", w).eq("readAt", undefined)).take(UNREAD_CAP)).length;
  },
});

/** Marks every unread notification read; returns how many changed. */
export const markAllRead = mutation({
  args: { wallet: v.string() },
  handler: async (ctx, { wallet }): Promise<{ updated: number }> => {
    const w = await requireWalletSession(ctx, wallet);
    await consumeWriteBudget(ctx, `wallet:${w}`);
    const now = Date.now();
    const unread = await ctx.db.query("notifications").withIndex("by_wallet_read", (q) => q.eq("wallet", w).eq("readAt", undefined)).take(WRITE_BATCH);
    for (const n of unread) await ctx.db.patch(n._id, { readAt: now });
    return { updated: unread.length };
  },
});

/** Deletes the wallet's notifications; returns how many were removed. */
export const clearAll = mutation({
  args: { wallet: v.string() },
  handler: async (ctx, { wallet }): Promise<{ deleted: number }> => {
    const w = await requireWalletSession(ctx, wallet);
    await consumeWriteBudget(ctx, `wallet:${w}`);
    const rows = await ctx.db.query("notifications").withIndex("by_wallet_created", (q) => q.eq("wallet", w)).take(WRITE_BATCH);
    for (const n of rows) await ctx.db.delete(n._id);
    return { deleted: rows.length };
  },
});

/** Daily: deletes notifications older than 90 days, a batch per run, rescheduling itself until none are left. */
export const prune = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ deleted: number }> => {
    const old = await ctx.db.query("notifications").withIndex("by_created", (q) => q.lt("createdAt", Date.now() - NOTIFICATION_RETENTION_MS)).take(WRITE_BATCH);
    for (const n of old) await ctx.db.delete(n._id);
    if (old.length === WRITE_BATCH) await ctx.scheduler.runAfter(0, internal.wallet.notifications.prune, {});
    return { deleted: old.length };
  },
});
