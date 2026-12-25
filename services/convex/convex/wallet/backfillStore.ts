// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

import { v } from "convex/values";
import { internalMutation, internalQuery } from "../_generated/server";
import { noteFirstSeen } from "../lib/membership.ts";
import { CLIENT_QUEST_POINTS } from "../lib/clientQuests.ts";
import { QUEST_POINTS, awardPoints, raiseSupplyVolume } from "../lib/rewards.ts";

export const QUEST_RULES_SINCE_MS = Date.UTC(2026, 11, 16, 12);
const current = (b: { doneAt: number }) => b.doneAt >= QUEST_RULES_SINCE_MS;

export const plan = internalQuery({
  args: { wallet: v.string() },
  handler: async (ctx, { wallet }) => {
    const w = wallet.toLowerCase();
    const [deployments, done, assets] = await Promise.all([
      ctx.db.query("deployments").collect(),
      ctx.db.query("historyBackfills").withIndex("by_wallet", (q) => q.eq("wallet", w)).collect(),
      ctx.db.query("hubAssets").collect(),
    ]);
    return deployments.map((d) => ({
      chainId: d.chainId,
      done: done.some((b) => b.chainId === d.chainId && current(b)),
      reserves: assets
        .filter((a) => a.chainId === d.chainId)
        .flatMap((a) => a.lendReserves.map((r) => ({ spoke: r.spoke.toLowerCase(), reserveId: r.reserveId, decimals: a.decimals, priceUsd8: a.priceUsd8 }))),
    }));
  },
});

/** Records what a wallet's older history on one chain showed, once per wallet and chain. The first interaction is noted only when the whole history was read (`truncated` false): a partial walk would date it too late. */
export const finish = internalMutation({
  args: {
    wallet: v.string(),
    chainId: v.number(),
    truncated: v.boolean(),
    firstAtMs: v.union(v.null(), v.number()),
    quests: v.array(v.object({ questId: v.string(), atMs: v.number() })),
    supplyUsd: v.number(),
  },
  handler: async (ctx, a) => {
    const w = a.wallet.toLowerCase();
    const prior = await ctx.db.query("historyBackfills").withIndex("by_wallet", (q) => q.eq("wallet", w)).filter((q) => q.eq(q.field("chainId"), a.chainId)).first();
    if (prior && current(prior)) return false;
    if (prior) await ctx.db.patch(prior._id, { doneAt: Date.now(), truncated: a.truncated });
    else await ctx.db.insert("historyBackfills", { wallet: w, chainId: a.chainId, doneAt: Date.now(), truncated: a.truncated });
    if (!a.truncated && a.firstAtMs !== null) await noteFirstSeen(ctx, w, a.firstAtMs, "onchain");
    const firstQuestAt = Math.min(...a.quests.map((q) => q.atMs));
    if (a.quests.length > 0) await awardPoints(ctx, { wallet: w, kind: "quest", key: "quest:connect-wallet", points: CLIENT_QUEST_POINTS["connect-wallet"]!, at: firstQuestAt, questId: "connect-wallet" });
    for (const q of a.quests) {
      const points = QUEST_POINTS[q.questId];
      if (points) await awardPoints(ctx, { wallet: w, kind: "quest", key: `quest:${q.questId}`, points, at: q.atMs, questId: q.questId });
    }
    await raiseSupplyVolume(ctx, w, a.supplyUsd, Date.now());
    return true;
  },
});
