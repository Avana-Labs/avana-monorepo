// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The signed-in wallet's Portfolio figures once a day (`wallet.snapshots.record`): net value, supplied, borrowed and the
// lowest health factor as the app showed them, one row per UTC day (the day's last write kept), and `list` for
// Portfolio 2's chart. Only the wallet's own session writes or reads its rows.

import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import { codedError } from "../codedError";
import { consumeWriteBudget } from "../writeRateLimit";
import { getSessionWallet, requireWalletSession } from "../walletAuth";

export const DAY_MS = 86_400_000;
/** The longest history the chart asks for ("All"): two years of days. */
export const MAX_SNAPSHOT_DAYS = 730;
/** No figure is larger than this, in USD; a larger one is refused rather than drawn. */
const MAX_USD = 1e12;
/** A health factor above this is a debt too small to matter; the chart caps far below it. */
const MAX_HEALTH_FACTOR = 1e6;

export function utcDayStart(ms: number): number {
  return Math.floor(ms / DAY_MS) * DAY_MS;
}

function checkUsd(value: number, field: string, allowNegative = false) {
  if (!Number.isFinite(value) || value > MAX_USD || value < (allowNegative ? -MAX_USD : 0)) {
    throw codedError(`INVALID_SNAPSHOT: ${field}`);
  }
}

/** Records today's figures for the signed-in wallet; a second write the same UTC day replaces the first. */
export const record = mutation({
  args: {
    wallet: v.string(),
    netValueUsd: v.number(),
    suppliedUsd: v.number(),
    borrowedUsd: v.number(),
    lowestHealthFactor: v.union(v.number(), v.null()),
  },
  handler: async (ctx, { wallet, netValueUsd, suppliedUsd, borrowedUsd, lowestHealthFactor }): Promise<{ day: number }> => {
    const w = await requireWalletSession(ctx, wallet);
    await consumeWriteBudget(ctx, `wallet:${w}`);
    // Net value can be below zero (debt above everything held); supplied and borrowed cannot.
    checkUsd(netValueUsd, "net value", true);
    checkUsd(suppliedUsd, "supplied");
    checkUsd(borrowedUsd, "borrowed");
    if (lowestHealthFactor !== null && !(Number.isFinite(lowestHealthFactor) && lowestHealthFactor > 0 && lowestHealthFactor <= MAX_HEALTH_FACTOR)) {
      throw codedError("INVALID_SNAPSHOT: health factor");
    }
    const now = Date.now();
    const day = utcDayStart(now);
    const row = { wallet: w, day, netValueUsd, suppliedUsd, borrowedUsd, lowestHealthFactor, recordedAt: now };
    const existing = await ctx.db
      .query("walletSnapshots")
      .withIndex("by_wallet_day", (q) => q.eq("wallet", w).eq("day", day))
      .unique();
    if (existing) await ctx.db.replace(existing._id, row);
    else await ctx.db.insert("walletSnapshots", row);
    return { day };
  },
});

/**
 * The wallet's daily figures over the last `days` days (365 by default), oldest first. Empty for any caller but the
 * wallet's own session, an ended session included: a chart without history shows its note instead of failing.
 */
export const list = query({
  args: { wallet: v.string(), days: v.optional(v.number()) },
  handler: async (ctx, { wallet, days }) => {
    let session: string | null = null;
    try {
      session = await getSessionWallet(ctx);
    } catch {
      return [];
    }
    const w = wallet.toLowerCase();
    if (!session || session !== w) return [];
    const span = Math.min(Math.max(1, Math.floor(days ?? 365)), MAX_SNAPSHOT_DAYS);
    const from = utcDayStart(Date.now()) - span * DAY_MS;
    const rows = await ctx.db
      .query("walletSnapshots")
      .withIndex("by_wallet_day", (q) => q.eq("wallet", w).gte("day", from))
      .take(MAX_SNAPSHOT_DAYS + 1);
    return rows.map((r) => ({
      day: r.day,
      netValueUsd: r.netValueUsd,
      suppliedUsd: r.suppliedUsd,
      borrowedUsd: r.borrowedUsd,
      lowestHealthFactor: r.lowestHealthFactor,
    }));
  },
});
