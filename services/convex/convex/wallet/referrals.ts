// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The signed-in wallet's referrals: `myCode` gives its invite code (created on first use), `attribute` records that it
// arrived with someone's code (once, only while it is new), and `summary` counts the wallets it invited. Credit for the
// owner is awarded in lib/referrals.ts. `leaderboard` ranks owners by active invited wallets, then invited wallets.

import { v } from "convex/values";
import { getAddress } from "viem";
import { internal } from "../_generated/api";
import { internalMutation, mutation, query, type QueryCtx } from "../_generated/server";
import { codedError } from "../codedError";
import { shortWallet } from "../lib/format.ts";
import { attribute as attributeWallet, codeOf, isReferralCode, recountReferralTotals, type AttributionResult } from "../lib/referrals.ts";
import { consumeWriteBudget } from "../writeRateLimit";
import { getSessionWallet, requireWalletSession } from "../walletAuth";

export const myCode = mutation({
  args: { wallet: v.string() },
  handler: async (ctx, { wallet }): Promise<{ code: string }> => {
    const w = await requireWalletSession(ctx, wallet);
    await consumeWriteBudget(ctx, `wallet:${w}`);
    return { code: await codeOf(ctx, w) };
  },
});

export const attribute = mutation({
  args: { wallet: v.string(), code: v.string() },
  handler: async (ctx, { wallet, code }): Promise<{ result: AttributionResult }> => {
    const w = await requireWalletSession(ctx, wallet);
    await consumeWriteBudget(ctx, `wallet:${w}`);
    const c = code.toLowerCase();
    if (!isReferralCode(c)) throw codedError("INVALID_REFERRAL: malformed code");
    return { result: await attributeWallet(ctx, w, c, Date.now()) };
  },
});

/** The wallet's code (null until it asks for one) and how many wallets it invited and how many of them are active. */
export const summary = query({
  args: { wallet: v.string() },
  handler: async (ctx, { wallet }): Promise<{ code: string | null; invited: number; active: number }> => {
    const w = await requireWalletSession(ctx, wallet);
    const [code, invited] = await Promise.all([
      ctx.db.query("referralCodes").withIndex("by_wallet", (q) => q.eq("wallet", w)).unique(),
      ctx.db.query("referralAttributions").withIndex("by_owner", (q) => q.eq("owner", w)).take(1000),
    ]);
    return { code: code?.code ?? null, invited: invited.length, active: invited.filter((r) => r.activatedAt !== undefined).length };
  },
});

/** Rows the leaderboard shows. */
const LEADERBOARD_SIZE = 50;
/** Owners counted ahead of a wallet at most; a rank beyond it is not given. */
const RANK_SCAN_LIMIT = 10_000;

export interface LeaderboardRow {
  readonly rank: number;
  readonly owner: string;
  readonly invited: number;
  readonly active: number;
}

/** The session wallet, or null for no session or an ended one: the leaderboard itself is public. */
async function sessionWalletOrNull(ctx: QueryCtx): Promise<string | null> {
  try {
    return await getSessionWallet(ctx);
  } catch {
    return null;
  }
}

/**
 * The top 50 invite-code owners, by active invited wallets and then invited wallets; ties share a rank. `me` is the
 * signed-in wallet's own place, given only when `wallet` is the session's wallet and it has invited someone. Owners
 * leave shortened (`0x1234…abcd`): the board is public, and full addresses made it a list of our users.
 */
export const leaderboard = query({
  args: { wallet: v.optional(v.string()) },
  handler: async (ctx, { wallet }): Promise<{ rows: LeaderboardRow[]; me: { rank: number; invited: number; active: number } | null }> => {
    const top = await ctx.db.query("referralTotals").withIndex("by_active").order("desc").take(LEADERBOARD_SIZE * 2);
    const ranked = top.filter((r) => r.invited > 0).slice(0, LEADERBOARD_SIZE);
    const rows = ranked.map((r) => {
      const first = ranked.findIndex((x) => x.active === r.active && x.invited === r.invited);
      return { rank: first + 1, owner: r.owner, invited: r.invited, active: r.active };
    });
    const session = wallet ? await sessionWalletOrNull(ctx) : null;
    const shown = rows.map((r) => ({ ...r, owner: shortWallet(getAddress(r.owner)) }));
    if (!wallet || !session || session !== wallet.toLowerCase()) return { rows: shown, me: null };
    const mine = await ctx.db.query("referralTotals").withIndex("by_owner", (q) => q.eq("owner", session)).unique();
    if (!mine || mine.invited === 0) return { rows: shown, me: null };
    const listed = rows.find((r) => r.owner === session);
    if (listed) return { rows: shown, me: { rank: listed.rank, invited: mine.invited, active: mine.active } };
    const [moreActive, sameActiveMoreInvited] = await Promise.all([
      ctx.db.query("referralTotals").withIndex("by_active", (q) => q.gt("active", mine.active)).take(RANK_SCAN_LIMIT),
      ctx.db.query("referralTotals").withIndex("by_active", (q) => q.eq("active", mine.active).gt("invited", mine.invited)).take(RANK_SCAN_LIMIT),
    ]);
    return { rows: shown, me: { rank: moreActive.length + sameActiveMoreInvited.length + 1, invited: mine.invited, active: mine.active } };
  },
});

/**
 * One-off: rebuilds `referralTotals` from the attributions, a page of owners at a time (run once after the table was
 * added; later attributions keep it in step).
 */
export const backfillTotals = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { cursor }): Promise<{ owners: number; done: boolean }> => {
    const page = await ctx.db.query("referralCodes").paginate({ numItems: 100, cursor: cursor ?? null });
    const now = Date.now();
    for (const code of page.page) await recountReferralTotals(ctx, code.wallet, now);
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.wallet.referrals.backfillTotals, { cursor: page.continueCursor });
    return { owners: page.page.length, done: page.isDone };
  },
});
