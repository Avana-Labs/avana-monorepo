// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Redeeming reward points for a temporary fee discount: `pointsPerStep` points buy `bpsPerStep` bps off every fee for
// `days` days, and the discounts a wallet holds at once never exceed `maxBps`. The numbers live in `feeConfig.redemption`
// (one place to change them) and default to the values below. A redemption is a lower fee, never a payment: nothing is
// paid out and nothing moves on chain. Points are spent for good: a redemption cannot be undone.

import type { MutationCtx, QueryCtx } from "../_generated/server";
import { firstSeenOf } from "../wallet/membership.ts";
import { roundBps, TENURE_DISCOUNT_TIERS, tenureDiscountBps } from "./fees.ts";
import { tenurePoints } from "./rewards.ts";
import { DEFAULT_REDEMPTION, redeemableSteps, type RedemptionRules } from "./redemptionRules.ts";
import { notify } from "./notifications.ts";

export { DEFAULT_REDEMPTION, type RedemptionRules };

const DAY_MS = 86_400_000;
const isPositiveInt = (n: number) => Number.isInteger(n) && n > 0;
const isPositiveTenths = (n: number) => n > 0 && Number.isFinite(n) && Math.abs(roundBps(n) - n) < 1e-9;
/** The redeemed discounts a wallet holds together, in bps. */
const heldBps = (active: readonly { bps: number }[]) => roundBps(active.reduce((sum, r) => sum + r.bps, 0));

/** The most bps the tenure tiers ever take off. */
const MAX_TENURE_BPS = Math.max(...TENURE_DISCOUNT_TIERS.map((t) => t.bps));

/**
 * Throws when the points or days are not positive whole numbers, the bps not positive tenths, or when the tenure discount plus `maxBps` would leave no
 * fee: together they must stay below the base fee (`baseBps`, the default rate), so a fee is always left to pay.
 */
export function checkRedemptionRules(r: RedemptionRules, baseBps: number): void {
  for (const name of ["pointsPerStep", "days"] as const) if (!isPositiveInt(r[name])) throw new Error(`redemption ${name} must be a positive whole number`);
  for (const name of ["bpsPerStep", "maxBps"] as const) if (!isPositiveTenths(r[name])) throw new Error(`redemption ${name} must be a positive number of tenths of a bps`);
  if (MAX_TENURE_BPS + r.maxBps >= baseBps) throw new Error(`redemption maxBps ${r.maxBps} with the ${MAX_TENURE_BPS} bps tenure discount must stay below the ${baseBps} bps base fee`);
}

export async function redemptionRules(ctx: Pick<QueryCtx, "db">): Promise<RedemptionRules> {
  const row = await ctx.db.query("feeConfig").withIndex("by_key", (q) => q.eq("key", "default")).unique();
  return row?.redemption ?? DEFAULT_REDEMPTION;
}

/** The wallet's redemptions that have not ended at `now`. */
export async function activeRedemptions(ctx: Pick<QueryCtx, "db">, wallet: string, now: number) {
  return ctx.db.query("rewardRedemptions").withIndex("by_wallet_ends", (q) => q.eq("wallet", wallet.toLowerCase()).gt("endsAt", now)).collect();
}

/** The bps off a wallet's fees now: its tenure discount and its active redemptions; 0 for a wallet with no membership. */
export async function discountBpsOf(ctx: Pick<QueryCtx, "db">, wallet: string, now: number): Promise<number> {
  const member = await firstSeenOf(ctx, wallet);
  if (!member) return 0;
  return roundBps(tenureDiscountBps(member.sinceMs, now) + heldBps(await activeRedemptions(ctx, wallet, now)));
}

/** Points earned in total (tenure, quests, fees) and spent so far. */
export async function pointBalance(ctx: Pick<QueryCtx, "db">, wallet: string, now: number) {
  const w = wallet.toLowerCase();
  const [totals, member] = await Promise.all([
    ctx.db.query("rewardTotals").withIndex("by_wallet", (q) => q.eq("wallet", w)).unique(),
    firstSeenOf(ctx, w),
  ]);
  const tenure = member ? tenurePoints(member.sinceMs, now) : 0;
  const questPoints = totals?.questPoints ?? 0;
  const feePoints = totals?.feePoints ?? 0;
  const earned = tenure + questPoints + feePoints;
  const redeemed = totals?.redeemedPoints ?? 0;
  return { tenure, questPoints, feePoints, earned, redeemed, available: Math.max(0, earned - redeemed), member, totals };
}

export type RedeemResult = { points: number; bps: number; endsAt: number };

/** Spends `steps` steps of points for a discount, within the wallet's balance and the cap on redeemed discount. */
export async function redeemSteps(ctx: Pick<MutationCtx, "db">, wallet: string, steps: number, now: number): Promise<RedeemResult> {
  const w = wallet.toLowerCase();
  if (!Number.isInteger(steps) || steps < 1 || steps > 100) throw new Error("INVALID_REDEMPTION: steps");
  const [rules, balance, active] = await Promise.all([redemptionRules(ctx), pointBalance(ctx, w, now), activeRedemptions(ctx, w, now)]);
  if (!balance.member) throw new Error("NO_MEMBERSHIP: a first action is needed before points can be redeemed");
  const points = steps * rules.pointsPerStep;
  const bps = roundBps(steps * rules.bpsPerStep);
  if (points > balance.available) throw new Error("INSUFFICIENT_POINTS: not enough points");
  if (roundBps(heldBps(active) + bps) > rules.maxBps) throw new Error("REDEMPTION_CAP: the discount limit is reached");
  const endsAt = now + rules.days * DAY_MS;
  await ctx.db.insert("rewardRedemptions", { wallet: w, points, bps, startsAt: now, endsAt });
  if (balance.totals) await ctx.db.patch(balance.totals._id, { redeemedPoints: balance.redeemed + points, updatedAt: now });
  else await ctx.db.insert("rewardTotals", { wallet: w, questPoints: 0, feePoints: 0, questIds: [], redeemedPoints: points, updatedAt: now });
  await checkRewardsReady(ctx, w, now);
  return { points, bps, endsAt };
}

/** A whole number with thousands separators. */
const grouped = (n: number) => String(Math.floor(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/**
 * Tells the wallet once when it can redeem: its available points reach one step and its discount is under the cap. The
 * alert is re-armed once it cannot (points spent, or the cap filled), so each crossing notifies once. Called after every award, after
 * a redemption and by the daily sweep (tenure points grow with time alone).
 */
export async function checkRewardsReady(ctx: Pick<MutationCtx, "db">, wallet: string, now: number): Promise<boolean> {
  const w = wallet.toLowerCase();
  const [rules, balance, active, row] = await Promise.all([
    redemptionRules(ctx),
    pointBalance(ctx, w, now),
    activeRedemptions(ctx, w, now),
    ctx.db.query("rewardAlerts").withIndex("by_wallet", (q) => q.eq("wallet", w)).unique(),
  ]);
  const ready = balance.member !== null && redeemableSteps(balance.available, heldBps(active), rules) > 0;
  if (!ready) {
    if (row?.notified) await ctx.db.patch(row._id, { notified: false, updatedAt: now });
    return false;
  }
  if (row?.notified) return false;
  if (row) await ctx.db.patch(row._id, { notified: true, updatedAt: now });
  else await ctx.db.insert("rewardAlerts", { wallet: w, notified: true, updatedAt: now });
  const written = await notify(ctx, {
    wallet: w,
    category: "rewards",
    kind: "rewards-ready",
    title: "Rewards ready to redeem",
    body: `You have ${grouped(balance.available)} AVA. Each ${grouped(rules.pointsPerStep)} AVA takes ${rules.bpsPerStep} bps off your fees for ${rules.days} days.`,
    href: "/rewards",
    dedupeKey: `rewards-ready:${now}`,
    at: now,
  });
  return written !== null;
}
