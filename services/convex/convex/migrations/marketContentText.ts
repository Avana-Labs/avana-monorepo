// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// One-off: moves the long listing text (longText, stats, history, FAQs) of each `marketContent` row into
// `marketContentText`, so the queries that read every content row stop reading it. Run once after the deploy:
// `npx convex run migrations/marketContentText:move`, again until it answers `done: true`. Rows stored after the deploy
// are already split (listing/store.ts).

import { v } from "convex/values";
import { internalMutation } from "../_generated/server";

export const move = internalMutation({
  args: { batch: v.optional(v.number()) },
  handler: async (ctx, { batch }) => {
    let moved = 0;
    for (const c of await ctx.db.query("marketContent").collect()) {
      if (c.longText === undefined && c.stats === undefined && c.history === undefined && c.faqs === undefined) continue;
      if (moved >= (batch ?? 50)) return { moved, done: false };
      const text = { scope: c.scope, chainId: c.chainId, key: c.key, ...(c.longText ? { longText: c.longText } : {}), stats: c.stats ?? [], history: c.history ?? [], faqs: c.faqs ?? [] };
      const old = await ctx.db.query("marketContentText").withIndex("by_key", (q) => q.eq("scope", c.scope).eq("chainId", c.chainId).eq("key", c.key)).unique();
      if (old) await ctx.db.replace(old._id, text);
      else await ctx.db.insert("marketContentText", text);
      const { _id, _creationTime, longText: _l, stats: _s, history: _h, faqs: _f, ...rest } = c;
      await ctx.db.replace(_id, rest);
      moved++;
    }
    return { moved, done: true };
  },
});
