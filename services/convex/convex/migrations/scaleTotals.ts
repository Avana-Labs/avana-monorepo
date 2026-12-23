// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// One-off backfills of the stored totals the detail pages read instead of every row, for rows written before the
// import kept them. Each page recomputes its rows' totals from their source rows, so a rerun, or a page that overlaps
// the import, changes nothing. Pass `chain: true` to schedule the next page until the table is done:
//   npx convex run migrations/scaleTotals:reserveHolders '{"chain":true}'   holders and share totals (holders.top)
//   npx convex run migrations/scaleTotals:nftPledges '{"chain":true}'       pledged NFTs per market (pool bands)
//   npx convex run migrations/scaleTotals:riskTotals                        at-risk sums per market (risk score, liquidation card)
// The hourly risk job also starts the at-risk rebuild of any market without sums.

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalMutation } from "../_generated/server";
import { refreshHolder } from "../lib/holders.ts";
import { refreshNftPledge } from "../lib/pledgeCounts.ts";
import { ensureTotals } from "../lib/riskTotals.ts";

const DEFAULT_PAGE = 200;
const MAX_PAGE = 500;
const pageSize = (n: number | undefined) => Math.min(MAX_PAGE, Math.max(1, Math.floor(n ?? DEFAULT_PAGE)));
const pageArgs = { cursor: v.optional(v.union(v.string(), v.null())), numItems: v.optional(v.number()), chain: v.optional(v.boolean()) };

/** `reserveHolders` and `shareTotals` from the share balances of one page. */
export const reserveHolders = internalMutation({
  args: pageArgs,
  handler: async (ctx, { cursor, numItems, chain }) => {
    const page = await ctx.db.query("shareBalances").paginate({ cursor: cursor ?? null, numItems: pageSize(numItems) });
    const seen = new Set<string>();
    for (const b of page.page) {
      const key = `${b.chainId}|${b.spoke}|${b.reserveId}|${b.side}|${b.holder}`;
      if (seen.has(key)) continue;
      seen.add(key);
      await refreshHolder(ctx, b.chainId, b, b.holder);
    }
    if (chain && !page.isDone) await ctx.scheduler.runAfter(0, internal.migrations.scaleTotals.reserveHolders, { cursor: page.continueCursor, numItems, chain });
    return { updated: seen.size, isDone: page.isDone, continueCursor: page.continueCursor };
  },
});

/** `nftPledges` and `marketPledges` for the NFTs pledged or released in one page of LPVault logs. */
export const nftPledges = internalMutation({
  args: pageArgs,
  handler: async (ctx, { cursor, numItems, chain }) => {
    const page = await ctx.db.query("positionEvents").paginate({ cursor: cursor ?? null, numItems: pageSize(numItems) });
    const seen = new Set<string>();
    for (const e of page.page) {
      const key = `${e.chainId}|${e.lpVault}|${e.positionKey}`;
      if ((e.kind !== "pledged" && e.kind !== "released") || seen.has(key)) continue;
      seen.add(key);
      await refreshNftPledge(ctx, e);
    }
    if (chain && !page.isDone) await ctx.scheduler.runAfter(0, internal.migrations.scaleTotals.nftPledges, { cursor: page.continueCursor, numItems, chain });
    return { updated: seen.size, isDone: page.isDone, continueCursor: page.continueCursor };
  },
});

/** Starts the at-risk rebuild of every market whose sums are missing or out of date. */
export const riskTotals = internalMutation({
  args: {},
  handler: async (ctx) => {
    let started = 0;
    for (const m of await ctx.db.query("markets").collect()) if (!(await ensureTotals(ctx, m))) started++;
    return { started };
  },
});
