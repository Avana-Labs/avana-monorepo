// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// A wallet's reward points for the dashboard (`wallet.rewards.summary`): quest and fee points from the ledger's running
// totals plus tenure points computed from the membership. Public like the membership it reads: every source is chain
// activity or the wallet's own first visit. `wallet.rewards.history` lists the ledger's awards and the redemptions,
// newest first, a page at a time.

import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { query } from "../_generated/server";
import { QUEST_RULES_SINCE_MS } from "./backfillStore.ts";
import { activeRedemptions, pointBalance, redemptionRules, type RedemptionRules } from "../lib/redemption.ts";

export interface RewardsSummary {
  readonly earnedPoints: number;
  readonly tenurePoints: number;
  readonly questPoints: number;
  readonly feePoints: number;
  /** Ids of the completed quests. */
  readonly completedQuests: readonly string[];
  /** Whether the wallet's older history was read on every served chain (`wallet.backfill.run`). */
  readonly historyChecked: boolean;
  /** Points spent on redemptions, and points left to redeem (earned less spent). */
  readonly redeemedPoints: number;
  readonly availablePoints: number;
  /** The redemption rules, and the discounts the wallet holds now. */
  readonly redemption: RedemptionRules;
  readonly activeRedemptions: readonly { readonly bps: number; readonly endsAt: number }[];
}

export const summary = query({
  args: { wallet: v.string() },
  handler: async (ctx, { wallet }): Promise<RewardsSummary> => {
    if (!/^0x[0-9a-fA-F]{40}$/.test(wallet)) throw new Error("wallet is a 20-byte address");
    const w = wallet.toLowerCase();
    const now = Date.now();
    const [balance, deployments, backfills, redemption, active] = await Promise.all([
      pointBalance(ctx, w, now),
      ctx.db.query("deployments").collect(),
      ctx.db.query("historyBackfills").withIndex("by_wallet", (q) => q.eq("wallet", w)).collect(),
      redemptionRules(ctx),
      activeRedemptions(ctx, w, now),
    ]);
    const historyChecked = deployments.every((d) => backfills.some((b) => b.chainId === d.chainId && b.doneAt >= QUEST_RULES_SINCE_MS));
    return {
      earnedPoints: balance.earned,
      tenurePoints: balance.tenure,
      questPoints: balance.questPoints,
      feePoints: balance.feePoints,
      completedQuests: balance.totals?.questIds ?? [],
      historyChecked,
      redeemedPoints: balance.redeemed,
      availablePoints: balance.available,
      redemption,
      activeRedemptions: active.map((r) => ({ bps: r.bps, endsAt: r.endsAt })).sort((a, b) => a.endsAt - b.endsAt),
    };
  },
});

export interface RewardHistoryRow {
  readonly kind: "quest" | "fee" | "redemption";
  /** The ledger key of an award (`quest:<id>`, `fee:<chain>:<tx>`), or the redemption's id. */
  readonly key: string;
  /** Points awarded, or points spent by a redemption. */
  readonly points: number;
  /** When it was awarded or redeemed, ms. */
  readonly at: number;
  /** A redemption's discount and when it ends. */
  readonly bps?: number;
  readonly endsAt?: number;
}

/** Position in the merged history: rows at or after `at` with an id in `skip` were already returned. */
interface HistoryCursor {
  readonly at: number;
  readonly skip: readonly string[];
}

function parseCursor(cursor: string | null): HistoryCursor | null {
  if (!cursor) return null;
  try {
    const c = JSON.parse(cursor) as HistoryCursor;
    if (typeof c.at === "number" && Array.isArray(c.skip) && c.skip.every((s) => typeof s === "string")) return { at: c.at, skip: c.skip.slice(0, 200) };
  } catch {}
  throw new Error("invalid cursor");
}

/**
 * The wallet's reward history newest first: quest and fee awards from the ledger and point redemptions, merged by time.
 * Public like `summary`. The cursor is this query's own (`continueCursor` of the previous page).
 */
export const history = query({
  args: { wallet: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { wallet, paginationOpts }): Promise<{ page: RewardHistoryRow[]; isDone: boolean; continueCursor: string }> => {
    if (!/^0x[0-9a-fA-F]{40}$/.test(wallet)) throw new Error("wallet is a 20-byte address");
    const w = wallet.toLowerCase();
    const n = Math.min(Math.max(Math.floor(paginationOpts.numItems), 1), 100);
    const before = parseCursor(paginationOpts.cursor);
    const skip = new Set(before?.skip ?? []);
    const take = n + skip.size + 1;
    const [events, redemptions] = await Promise.all([
      ctx.db.query("rewardEvents").withIndex("by_wallet_at", (q) => (before ? q.eq("wallet", w).lte("at", before.at) : q.eq("wallet", w))).order("desc").take(take),
      ctx.db.query("rewardRedemptions").withIndex("by_wallet_starts", (q) => (before ? q.eq("wallet", w).lte("startsAt", before.at) : q.eq("wallet", w))).order("desc").take(take),
    ]);
    const merged = [
      ...events.map((e) => ({ id: e._id as string, row: { kind: e.kind, key: e.key, points: e.points, at: e.at } as RewardHistoryRow })),
      ...redemptions.map((r) => ({ id: r._id as string, row: { kind: "redemption", key: r._id, points: r.points, at: r.startsAt, bps: r.bps, endsAt: r.endsAt } as RewardHistoryRow })),
    ]
      .filter((x) => !skip.has(x.id))
      .sort((a, b) => b.row.at - a.row.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const page = merged.slice(0, n);
    const isDone = merged.length <= n;
    const last = page.at(-1);
    const nextAt = last?.row.at ?? before?.at ?? 0;
    const carried = before && before.at === nextAt ? [...skip] : [];
    const continueCursor = JSON.stringify({ at: nextAt, skip: [...carried, ...page.filter((x) => x.row.at === nextAt).map((x) => x.id)] });
    return { page: page.map((x) => x.row), isDone, continueCursor };
  },
});
