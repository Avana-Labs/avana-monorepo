// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The signed-in wallet's notifications (written by lib/notifications.ts): `list` newest first with an optional category
// and text search, `unreadCount`, `markRead`, `markAllRead` and `clearAll`. Every function is gated on the wallet's own
// session.

import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { internalMutation, mutation, query } from "../_generated/server";
import { codedError } from "../codedError";
import { consumeWriteBudget } from "../writeRateLimit";
import { requireWalletSession } from "../walletAuth";
import { type Digest, type DigestItem, DIGEST_PERIOD_MS, STUCK_TX_MS, checkinItems, finishDigest, positionItems, rateMoveOf, supplyBrief } from "../lib/digest.ts";
import { txReceiptHref } from "../lib/notifications.ts";
import { alertSettingsFor, positionAlertBelow } from "../lib/preferences.ts";
import { healthPositionKey } from "../alerts.ts";
import { sharesToAddedAssets, usdOf } from "../lib/holders.ts";
import { rayToApyPct } from "@avana/services-common/views";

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
/** Ids one `markRead` call takes: the app sends one notification, or the few behind one For you card. */
export const MARK_READ_MAX_IDS = 100;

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

/**
 * Marks the given notifications read: a For you card dismissed, or a notification opened from the panel. Ids that are
 * not the wallet's own notifications, or are already read or gone, are skipped. Returns how many changed.
 */
export const markRead = mutation({
  args: { wallet: v.string(), ids: v.array(v.string()) },
  handler: async (ctx, { wallet, ids }): Promise<{ updated: number }> => {
    const w = await requireWalletSession(ctx, wallet);
    if (ids.length > MARK_READ_MAX_IDS) throw codedError(`TOO_MANY_IDS: at most ${MARK_READ_MAX_IDS} notifications per call.`);
    await consumeWriteBudget(ctx, `wallet:${w}`);
    const now = Date.now();
    let updated = 0;
    for (const raw of new Set(ids)) {
      const id = ctx.db.normalizeId("notifications", raw);
      const row = id ? await ctx.db.get(id) : null;
      if (!row || row.wallet !== w || row.readAt !== undefined) continue;
      await ctx.db.patch(row._id, { readAt: now });
      updated++;
    }
    return { updated };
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

const USD8 = 100_000_000;
const usd8 = (s: string) => (/^\d{1,40}$/.test(s) ? Number(BigInt(s)) / USD8 : 0);
/** Reads per table a digest makes at most: it is computed on every read, so it stays small. */
const DIGEST_READS = 50;

/**
 * The notifications drawer's digest for the wallet (lib/digest.ts), from what the backend already holds: the keeper's
 * health reports and the indexed positions (Borrow accounts and their alert levels), the rewards alert state, the
 * wallet's own intents (stuck and failed transactions), the rate-change notifications of the last day and the
 * portfolio snapshots (value and its 24-hour change) and the Lend supplies (a day of interest, the best performer). Confirmed transactions are left to Activity.
 */
export const digest = query({
  args: { wallet: v.string() },
  handler: async (ctx, { wallet }): Promise<Digest> => {
    const w = await requireWalletSession(ctx, wallet);
    const now = Date.now();
    const since = now - DIGEST_PERIOD_MS;
    const [profile, watched, positions, rewards, intents, recent, snapshots, shares] = await Promise.all([
      ctx.db.query("walletProfiles").withIndex("by_wallet", (q) => q.eq("wallet", w)).unique(),
      ctx.db.query("healthWatch").withIndex("by_wallet", (q) => q.eq("wallet", w)).take(DIGEST_READS),
      ctx.db.query("positions").withIndex("by_wallet", (q) => q.eq("wallet", w)).take(DIGEST_READS),
      ctx.db.query("rewardAlerts").withIndex("by_wallet", (q) => q.eq("wallet", w)).unique(),
      ctx.db.query("intents").withIndex("by_wallet", (q) => q.eq("wallet", w)).order("desc").take(DIGEST_READS),
      ctx.db.query("notifications").withIndex("by_wallet_created", (q) => q.eq("wallet", w).gt("createdAt", since)).order("desc").take(DIGEST_READS * 2),
      ctx.db.query("walletSnapshots").withIndex("by_wallet_day", (q) => q.eq("wallet", w).gt("day", since - DIGEST_PERIOD_MS)).order("desc").take(DIGEST_READS * 4),
      // The wallet's Lend supplies, as the indexer folds them (shareBalances): the brief's earned figure and best performer.
      ctx.db.query("shareBalances").withIndex("by_holder", (q) => q.eq("holder", w)).take(DIGEST_READS),
    ]);
    const alerts = alertSettingsFor(profile);

    // Borrow accounts: the keeper reports those below 2; one it does not report is healthier than that.
    const hfByKey = new Map(watched.map((r) => [healthPositionKey(r.chainId, r.spoke, r.proxy), { hf: r.healthFactor, at: r.updatedAt }]));
    const accounts = [];
    for (const p of positions) {
      if (usd8(p.debtUsd8) <= 0) continue;
      const key = healthPositionKey(p.chainId, p.spoke, p.proxy);
      const market = await ctx.db.query("markets").withIndex("by_key", (q) => q.eq("chainId", p.chainId).eq("integrationId", p.integrationId).eq("marketId", p.marketId)).unique();
      const seen = hfByKey.get(key);
      accounts.push({
        key,
        subject: market?.symbol ?? "Borrow",
        href: market ? `/borrow/collateral/${market.slug}` : "/borrow",
        healthFactor: seen?.hf ?? null,
        alertBelow: positionAlertBelow(alerts, key),
        at: seen?.at ?? p.updatedAt ?? now,
      });
    }
    const { needs, watch } = positionItems(accounts);

    if (rewards?.notified) needs.push({ id: "rewards-ready", kind: "rewards-ready", urgency: 35, subject: "", href: "/rewards", at: rewards.updatedAt });
    for (const i of intents) {
      const href = txReceiptHref(i.txHash);
      if (i.open && i.status === "pending" && now - i.submittedAt > STUCK_TX_MS) {
        needs.push({ id: `tx-pending:${i.txHash}`, kind: "tx-pending", urgency: 70, subject: "", action: i.kind, href, at: i.submittedAt });
      } else if ((i.status === "failed" || i.status === "dropped") && i.updatedAt > since) {
        needs.push({ id: `tx-failed:${i.txHash}`, kind: "tx-failed", urgency: 50, subject: "", action: i.kind, href, at: i.updatedAt });
      }
    }

    // Rate moves: the newest per asset side, a move that cost the wallet first.
    const moves = new Map<string, DigestItem>();
    for (const n of recent) {
      if (n.kind !== "rate-change") continue;
      const m = rateMoveOf(n);
      if (m && !moves.has(m.id)) moves.set(m.id, m);
    }
    const rateMoves = [...moves.values()].sort((a, b) => b.urgency - a.urgency || b.at - a.at);

    const supplies = [];
    for (const b of shares) {
      if (b.side !== "supply" || b.shares === "0") continue;
      const reserve = await ctx.db.query("spokeReserves").withIndex("by_key", (q) => q.eq("chainId", b.chainId).eq("spoke", b.spoke).eq("reserveId", b.reserveId)).unique();
      if (!reserve) continue;
      const asset = await ctx.db.query("hubAssets").withIndex("by_key", (q) => q.eq("chainId", reserve.chainId).eq("hub", reserve.hub).eq("assetId", reserve.assetId)).unique();
      if (!asset) continue;
      const units = sharesToAddedAssets(BigInt(b.shares), asset.added, asset.addedShares);
      supplies.push({
        subject: reserve.slug.split("-").pop()!.toUpperCase(),
        href: `/earn/assets/${asset.slug}`,
        valueUsd: usdOf(units, reserve.decimals, reserve.debtPrice),
        apyPct: rayToApyPct(asset.supplyRateRay),
      });
    }
    const { earnedUsd, best } = supplyBrief(supplies);
    // Ask AI check-ins that fired and are still unread.
    needs.push(
      ...checkinItems(
        recent.filter((n) => n.kind === "ask-checkin").map((n) => ({ id: String(n._id), title: n.title, body: n.body, at: n.createdAt, read: n.readAt !== undefined, href: n.href })),
        since,
      ),
    );

    const latest = snapshots[0];
    const dayAgo = snapshots.find((s) => s.day <= since);
    const name = profile?.preferences?.name ?? null;
    return finishDigest({
      name,
      brief: {
        periodMs: DIGEST_PERIOD_MS,
        netValueUsd: latest ? latest.netValueUsd : null,
        changeUsd: latest && dayAgo ? latest.netValueUsd - dayAgo.netValueUsd : null,
        earnedUsd,
        best,
        rateMoves: rateMoves.slice(0, 2),
      },
      needs,
      watch,
    });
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
