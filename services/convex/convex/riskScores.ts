// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The hourly market risk score job (lib/riskScore.ts): one row per market with the score, its level, the points of
// each input and the model that produced it. The pool page's risk card reads it (details.readRiskScored).

import { internalMutation } from "./_generated/server";
import { marketScorer } from "./lib/riskInputs.ts";
import { loadWorld } from "./model.ts";

export const score = internalMutation({
  args: {},
  handler: async (ctx) => {
    const w = await loadWorld(ctx);
    const now = Date.now();
    const scoreOf = marketScorer(ctx, w, now);
    for (const m of w.markets) {
      const result = await scoreOf(m);
      const row = { chainId: m.chainId, integrationId: m.integrationId, marketId: m.marketId, ...result, factors: [...result.factors], computedAt: now };
      const existing = await ctx.db
        .query("riskScores")
        .withIndex("by_market", (q) => q.eq("chainId", m.chainId).eq("integrationId", m.integrationId).eq("marketId", m.marketId))
        .unique();
      if (existing) await ctx.db.replace(existing._id, row);
      else await ctx.db.insert("riskScores", row);
    }
    return { markets: w.markets.length };
  },
});
