// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// One-off: moves the icons (`visuals`) of each `marketContent` row into `marketVisuals`, so the content rows the list
// queries read stay small. Run once after the deploy: `npx convex run migrations/marketVisuals:move`, again until it
// answers `done: true`. Rows stored after the deploy are already split (listing/store.ts).

import { v } from "convex/values";
import { internalMutation } from "../_generated/server";

export const move = internalMutation({
  args: { batch: v.optional(v.number()) },
  handler: async (ctx, { batch }) => {
    let moved = 0;
    for (const c of await ctx.db.query("marketContent").collect()) {
      if (c.visuals === undefined) continue;
      if (moved >= (batch ?? 50)) return { moved, done: false };
      const row = { scope: c.scope, chainId: c.chainId, key: c.key, visuals: c.visuals };
      const old = await ctx.db.query("marketVisuals").withIndex("by_key", (q) => q.eq("scope", c.scope).eq("chainId", c.chainId).eq("key", c.key)).unique();
      if (old) await ctx.db.replace(old._id, row);
      else await ctx.db.insert("marketVisuals", row);
      const { _id, _creationTime, visuals: _v, ...rest } = c;
      await ctx.db.replace(_id, rest);
      moved++;
    }
    return { moved, done: true };
  },
});
