// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// A wallet's reward points for the dashboard (`wallet.rewards.summary`): quest and fee points from the ledger's running
// totals plus tenure points computed from the membership. `wallet.rewards.history` lists the ledger's awards and the
// redemptions, newest first, a page at a time. Only the wallet's own session reads either: they name what it did in the
// app (pinned, shared, joined) and when. Anyone else reads the answer of a wallet with no activity.

import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { getAddress } from "viem";
import { isSessionWallet } from "../walletAuth";
import { internal } from "../_generated/api";
import { internalMutation, query } from "../_generated/server";
import { shortWallet } from "../lib/format.ts";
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
    if (!(await isSessionWallet(ctx, w))) {
      return { earnedPoints: 0, tenurePoints: 0, questPoints: 0, feePoints: 0, completedQuests: [], historyChecked: true, redeemedPoints: 0, availablePoints: 0, redemption: await redemptionRules(ctx), activeRedemptions: [] };
    }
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
 * The wallet's own session only, as `summary`. The cursor is this query's own (`continueCursor` of the previous page).
 */
export const history = query({
  args: { wallet: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { wallet, paginationOpts }): Promise<{ page: RewardHistoryRow[]; isDone: boolean; continueCursor: string }> => {
    if (!/^0x[0-9a-fA-F]{40}$/.test(wallet)) throw new Error("wallet is a 20-byte address");
    const w = wallet.toLowerCase();
    const n = Math.min(Math.max(Math.floor(paginationOpts.numItems), 1), 100);
    const before = parseCursor(paginationOpts.cursor);
    if (!(await isSessionWallet(ctx, w))) return { page: [], isDone: true, continueCursor: JSON.stringify({ at: 0, skip: [] }) };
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

/** Rows the points leaderboard lists. */
const BOARD_SIZE = 100;
/** Rows read to place a wallet below the listed ones; past that its rank reads as this many or lower. */
const BOARD_RANK_SCAN = 1_000;

export interface PointsBoardRow {
  readonly rank: number;
  readonly wallet: string;
  /** Quest and fee points together. */
  readonly points: number;
  /** Quests completed. */
  readonly quests: number;
  /** Wallets it invited. */
  readonly invited: number;
}

/**
 * The points leaderboard: every wallet with quest or fee points, the top 100 by those points, ties sharing a rank.
 * `me` is the signed-in wallet's own place, always there when it asks (0 points ranks after every listed wallet), so
 * the board never reads empty to it, and never given for another wallet. Wallets leave shortened (`0x1234…abcd`): full addresses made the board a
 * list of our users.
 */
export const leaderboard = query({
  args: { wallet: v.optional(v.string()) },
  handler: async (ctx, { wallet }): Promise<{ rows: PointsBoardRow[]; me: Omit<PointsBoardRow, "wallet"> | null }> => {
    if (wallet !== undefined && !/^0x[0-9a-fA-F]{40}$/.test(wallet)) throw new Error("wallet is a 20-byte address");
    const pointsOf = (r: { points?: number; questPoints: number; feePoints: number }) => r.points ?? r.questPoints + r.feePoints;
    // Rows from before `points` was kept sort last in the index: read past the listed size and order by the sum.
    const read = await ctx.db.query("rewardTotals").withIndex("by_points").order("desc").take(BOARD_SIZE * 2);
    const top = read.filter((r) => pointsOf(r) > 0).sort((a, b) => pointsOf(b) - pointsOf(a) || (a.wallet < b.wallet ? -1 : 1)).slice(0, BOARD_SIZE);
    const invitedOf = async (owner: string) =>
      (await ctx.db.query("referralTotals").withIndex("by_owner", (q) => q.eq("owner", owner)).unique())?.invited ?? 0;
    const rows = await Promise.all(
      top.map(async (r) => ({
        rank: top.findIndex((x) => pointsOf(x) === pointsOf(r)) + 1,
        wallet: r.wallet,
        points: pointsOf(r),
        quests: r.questIds.length,
        invited: await invitedOf(r.wallet),
      })),
    );
    const shown = rows.map((r) => ({ ...r, wallet: shortWallet(getAddress(r.wallet)) }));
    const w = wallet?.toLowerCase();
    if (!w || !(await isSessionWallet(ctx, w))) return { rows: shown, me: null };
    const listed = rows.find((r) => r.wallet === w);
    if (listed) return { rows: shown, me: { rank: listed.rank, points: listed.points, quests: listed.quests, invited: listed.invited } };
    const mine = await ctx.db.query("rewardTotals").withIndex("by_wallet", (q) => q.eq("wallet", w)).unique();
    const points = mine ? pointsOf(mine) : 0;
    const ahead = await ctx.db.query("rewardTotals").withIndex("by_points", (q) => q.gt("points", points)).take(BOARD_RANK_SCAN);
    return { rows: shown, me: { rank: Math.max(ahead.length, rows.filter((r) => r.points > points).length) + 1, points, quests: mine?.questIds.length ?? 0, invited: await invitedOf(w) } };
  },
});

/**
 * One-off: fills `rewardTotals.points` on the rows from before it was kept, a page at a time (run once after the field
 * was added; every later award keeps it in step).
 */
export const backfillPoints = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { cursor }): Promise<{ rows: number; done: boolean }> => {
    const page = await ctx.db.query("rewardTotals").paginate({ numItems: 200, cursor: cursor ?? null });
    for (const row of page.page) {
      const points = row.questPoints + row.feePoints;
      if (row.points !== points) await ctx.db.patch(row._id, { points });
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.wallet.rewards.backfillPoints, { cursor: page.continueCursor });
    return { rows: page.page.length, done: page.isDone };
  },
});
