// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Writes every listed pool's `poolHours` row from its stored series, 50 markets a batch, each batch scheduling the
// next. Safe to run again: each row is rebuilt whole.

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalMutation } from "../_generated/server";
import { poolSeriesKey } from "../lib/format.ts";
import { refreshPoolHours } from "../lib/poolHours.ts";

export const backfill = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { cursor }): Promise<{ pools: number; done: boolean }> => {
    const page = await ctx.db.query("markets").paginate({ numItems: 50, cursor: cursor ?? null });
    const pools = new Map(page.page.map((m) => [poolSeriesKey(m), m.chainId]));
    for (const [key, chainId] of pools) await refreshPoolHours(ctx, chainId, key, "all");
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.migrations.poolHours.backfill, { cursor: page.continueCursor });
    return { pools: pools.size, done: page.isDone };
  },
});
