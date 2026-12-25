// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Reward points: earned from the wallet's first deposit, borrow, repay and pledge (quests), from the fee it pays (1 point per $1, verified on chain) and from tenure (100 points per 30 full days of membership).

import type { MutationCtx } from "../_generated/server";
import { CLIENT_QUEST_POINTS } from "./clientQuests.ts";
import { checkRewardsReady } from "./redemption.ts";

export const QUEST_POINTS: Readonly<Record<string, number>> = {
  "first-lend-deposit": 40,
  "first-borrow": 50,
  "first-repay": 30,
  "supply-500-lend": 100,
  "pledge-uniswap-v3-position": 60,
  // Swap, Loop and Umbrella: with these every quest a wallet can do alone adds up to the 1,000 points the largest redemption costs (`DEFAULT_REDEMPTION`), so a new wallet can reach it without inviting anyone.
  "first-swap": 125,
  "stake-umbrella": 200,
  "first-loop": 300,
};

/** The quest a recorded on-chain log completes: a Lend supply, a borrow, a repay or a pledge by the wallet. */
export const QUEST_OF_LOG: Readonly<Record<string, string>> = {
  "AaveSpoke.Supply": "first-lend-deposit",
  "AaveAdapter.Borrowed": "first-borrow",
  "AaveAdapter.Repaid": "first-repay",
  "AaveAdapter.RepaidWithCollateral": "first-repay",
  "AaveAdapter.Pledged": "pledge-uniswap-v3-position",
  "FlashloanRepay.RepaidWithCollateral": "first-repay",
  "AaveAdapter.CollateralAdded": "pledge-uniswap-v3-position",
  "AaveSpoke.Borrow": "first-borrow",
  "AaveSpoke.Repay": "first-repay",
};

export const QUEST_OF_INTENT_KIND: Readonly<Record<string, string>> = {
  supply: "first-lend-deposit",
  borrow: "first-borrow",
  repay: "first-repay",
  repayWithCollateral: "first-repay",
  pledge: "pledge-uniswap-v3-position",
  addCollateral: "pledge-uniswap-v3-position",
  swap: "first-swap",
  loop: "first-loop",
  stake: "stake-umbrella",
};

export const ALSO_QUESTS_OF_INTENT_KIND: Readonly<Record<string, readonly string[]>> = { loop: ["first-borrow"] };

/** Lend supply that completes the volume quest, in USD. */
export const SUPPLY_QUEST_USD = 500;
export const SUPPLY_QUEST_ID = "supply-500-lend";

export const TENURE_POINTS_PER_PERIOD = 100;
export const TENURE_PERIOD_DAYS = 30;
const DAY_MS = 86_400_000;

export function tenurePoints(sinceMs: number, nowMs: number): number {
  const periods = Math.floor((nowMs - sinceMs) / (TENURE_PERIOD_DAYS * DAY_MS));
  return periods > 0 ? periods * TENURE_POINTS_PER_PERIOD : 0;
}

export async function awardPoints(
  ctx: Pick<MutationCtx, "db">,
  a: { wallet: string; kind: "quest" | "fee"; key: string; points: number; at: number; questId?: string },
): Promise<boolean> {
  if (!Number.isFinite(a.points) || a.points <= 0) return false;
  const wallet = a.wallet.toLowerCase();
  const seen = await ctx.db.query("rewardEvents").withIndex("by_wallet_key", (q) => q.eq("wallet", wallet).eq("key", a.key)).unique();
  if (seen) return false;
  await ctx.db.insert("rewardEvents", { wallet, kind: a.kind, key: a.key, points: a.points, at: a.at });
  const totals = await ctx.db.query("rewardTotals").withIndex("by_wallet", (q) => q.eq("wallet", wallet)).unique();
  const questIds = a.questId ? [...(totals?.questIds ?? []), a.questId] : (totals?.questIds ?? []);
  const next = {
    questPoints: (totals?.questPoints ?? 0) + (a.kind === "quest" ? a.points : 0),
    feePoints: (totals?.feePoints ?? 0) + (a.kind === "fee" ? a.points : 0),
    questIds,
    updatedAt: Date.now(),
  };
  Object.assign(next, { points: next.questPoints + next.feePoints });
  if (totals) await ctx.db.patch(totals._id, next);
  else await ctx.db.insert("rewardTotals", { wallet, ...next });
  await checkRewardsReady(ctx, wallet, Date.now());
  return true;
}

/** A wallet that acted on chain has connected: the "Connect your wallet" quest is credited even without a sign-in. */
async function awardConnect(ctx: Pick<MutationCtx, "db">, wallet: string, at: number): Promise<void> {
  await awardPoints(ctx, { wallet, kind: "quest", key: "quest:connect-wallet", points: CLIENT_QUEST_POINTS["connect-wallet"]!, at, questId: "connect-wallet" });
}

export async function awardQuestForLog(ctx: Pick<MutationCtx, "db">, wallet: string, kind: string, at: number): Promise<void> {
  const questId = QUEST_OF_LOG[kind];
  if (!questId || !Number.isFinite(at) || at <= 0) return;
  await awardConnect(ctx, wallet, at);
  await awardPoints(ctx, { wallet, kind: "quest", key: `quest:${questId}`, points: QUEST_POINTS[questId]!, at, questId });
}

export async function awardQuestForIntent(ctx: Pick<MutationCtx, "db">, wallet: string, kind: string, at: number): Promise<void> {
  const questId = QUEST_OF_INTENT_KIND[kind];
  if (!questId || !Number.isFinite(at) || at <= 0) return;
  await awardConnect(ctx, wallet, at);
  for (const id of [questId, ...(ALSO_QUESTS_OF_INTENT_KIND[kind] ?? [])]) {
    await awardPoints(ctx, { wallet, kind: "quest", key: `quest:${id}`, points: QUEST_POINTS[id]!, at, questId: id });
  }
}

export async function supplyUsdOfLog(ctx: Pick<MutationCtx, "db">, log: { kind: string; hubAssetKey?: string; args: unknown }): Promise<number> {
  if (log.kind !== "AaveSpoke.Supply" || !log.hubAssetKey) return 0;
  const [chain, hub, assetId] = log.hubAssetKey.split(":");
  const raw = (log.args as { suppliedAmount?: unknown } | null)?.suppliedAmount;
  if (!chain || !hub || assetId === undefined || raw === undefined || !/^\d+$/.test(String(raw))) return 0;
  const asset = await ctx.db.query("hubAssets").withIndex("by_key", (q) => q.eq("chainId", Number(chain)).eq("hub", hub).eq("assetId", assetId)).unique();
  if (!asset || !/^\d+$/.test(asset.priceUsd8)) return 0;
  return Number((BigInt(String(raw)) * BigInt(asset.priceUsd8)) / 10n ** BigInt(asset.decimals)) / 1e8;
}

export async function addSupplyVolume(ctx: Pick<MutationCtx, "db">, wallet: string, usd: number, at: number): Promise<void> {
  if (!Number.isFinite(usd) || usd <= 0) return;
  const w = wallet.toLowerCase();
  const totals = await ctx.db.query("rewardTotals").withIndex("by_wallet", (q) => q.eq("wallet", w)).unique();
  const supplyUsd = (totals?.supplyUsd ?? 0) + usd;
  if (totals) await ctx.db.patch(totals._id, { supplyUsd, updatedAt: Date.now() });
  else await ctx.db.insert("rewardTotals", { wallet: w, questPoints: 0, feePoints: 0, questIds: [], supplyUsd, updatedAt: Date.now() });
  if (supplyUsd >= SUPPLY_QUEST_USD) await awardPoints(ctx, { wallet: w, kind: "quest", key: `quest:${SUPPLY_QUEST_ID}`, points: QUEST_POINTS[SUPPLY_QUEST_ID]!, at, questId: SUPPLY_QUEST_ID });
}

export async function raiseSupplyVolume(ctx: Pick<MutationCtx, "db">, wallet: string, usd: number, at: number): Promise<void> {
  if (!Number.isFinite(usd) || usd <= 0) return;
  const w = wallet.toLowerCase();
  const totals = await ctx.db.query("rewardTotals").withIndex("by_wallet", (q) => q.eq("wallet", w)).unique();
  const current = totals?.supplyUsd ?? 0;
  if (usd > current) await addSupplyVolume(ctx, w, usd - current, at);
}

