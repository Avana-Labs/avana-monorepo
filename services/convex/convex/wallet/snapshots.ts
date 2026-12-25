// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The signed-in wallet's Portfolio figures (`wallet.snapshots.record`): net value, supplied, borrowed, pledged, staked and the lowest health factor as the app showed them, a point after every change and once an hour (the 1D chart moves the same day).

import { v } from "convex/values";
import { mutation, query, type MutationCtx } from "../_generated/server";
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

export const INTRADAY_KEEP_MS = 7 * DAY_MS;
/** Two points closer than this replace each other (a double send of the same figures). */
const MIN_POINT_GAP_MS = 10_000;
const MAX_LIST_ROWS = MAX_SNAPSHOT_DAYS + 2_000;

export function utcDayStart(ms: number): number {
  return Math.floor(ms / DAY_MS) * DAY_MS;
}

function checkUsd(value: number, field: string, allowNegative = false) {
  if (!Number.isFinite(value) || value > MAX_USD || value < (allowNegative ? -MAX_USD : 0)) {
    throw codedError(`INVALID_SNAPSHOT: ${field}`);
  }
}

export const record = mutation({
  args: {
    wallet: v.string(),
    netValueUsd: v.number(),
    suppliedUsd: v.number(),
    borrowedUsd: v.number(),
    lowestHealthFactor: v.union(v.number(), v.null()),
    pledgedUsd: v.optional(v.number()),
    stakedUsd: v.optional(v.number()),
  },
  handler: async (
    ctx,
    { wallet, netValueUsd, suppliedUsd, borrowedUsd, lowestHealthFactor, pledgedUsd, stakedUsd },
  ): Promise<{ day: number }> => {
    const w = await requireWalletSession(ctx, wallet);
    await consumeWriteBudget(ctx, `wallet:${w}`);
    checkUsd(netValueUsd, "net value", true);
    checkUsd(suppliedUsd, "supplied");
    checkUsd(borrowedUsd, "borrowed");
    if (pledgedUsd !== undefined) checkUsd(pledgedUsd, "pledged");
    if (stakedUsd !== undefined) checkUsd(stakedUsd, "staked");
    if (lowestHealthFactor !== null && !(Number.isFinite(lowestHealthFactor) && lowestHealthFactor > 0 && lowestHealthFactor <= MAX_HEALTH_FACTOR)) {
      throw codedError("INVALID_SNAPSHOT: health factor");
    }
    const now = Date.now();
    const row = {
      wallet: w,
      day: now,
      netValueUsd,
      suppliedUsd,
      borrowedUsd,
      lowestHealthFactor,
      ...(pledgedUsd !== undefined ? { pledgedUsd } : {}),
      ...(stakedUsd !== undefined ? { stakedUsd } : {}),
      recordedAt: now,
    };
    const last = await ctx.db
      .query("walletSnapshots")
      .withIndex("by_wallet_day", (q) => q.eq("wallet", w))
      .order("desc")
      .first();
    if (last && now - last.day < MIN_POINT_GAP_MS) await ctx.db.replace(last._id, row);
    else await ctx.db.insert("walletSnapshots", row);
    await foldOldDays(ctx, w, now);
    return { day: now };
  },
});

async function foldOldDays(ctx: MutationCtx, wallet: string, now: number) {
  const end = utcDayStart(now - INTRADAY_KEEP_MS);
  const rows = await ctx.db
    .query("walletSnapshots")
    .withIndex("by_wallet_day", (q) => q.eq("wallet", wallet).gte("day", end - 2 * DAY_MS).lt("day", end))
    .take(500);
  const lastOfDay = new Map<number, (typeof rows)[number]>();
  for (const row of rows) {
    const day = utcDayStart(row.day);
    const kept = lastOfDay.get(day);
    if (!kept || row.day >= kept.day) lastOfDay.set(day, row);
  }
  for (const row of rows) {
    if (lastOfDay.get(utcDayStart(row.day))?._id !== row._id) await ctx.db.delete(row._id);
  }
}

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
      .take(MAX_LIST_ROWS);
    return rows.map((r) => ({
      day: r.day,
      netValueUsd: r.netValueUsd,
      suppliedUsd: r.suppliedUsd,
      borrowedUsd: r.borrowedUsd,
      lowestHealthFactor: r.lowestHealthFactor,
      ...(r.pledgedUsd !== undefined ? { pledgedUsd: r.pledgedUsd } : {}),
      ...(r.stakedUsd !== undefined ? { stakedUsd: r.stakedUsd } : {}),
    }));
  },
});
