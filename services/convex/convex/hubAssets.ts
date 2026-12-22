// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Hub assets by scope key: one row per (chain, Hub, asset), so the same token on two Hubs is two rows, read by the
// Lend page and by the Hub block of every Borrow asset page. `allocation` returns the asset's Spoke slices with the
// reconciliation of their sums to the Hub totals at the same block.

import { v } from "convex/values";
import { reconcileHubAsset } from "@avana/services-common/views";
import { query, type QueryCtx } from "./_generated/server";
import { spokeAllocation } from "./lib/pages.ts";
import { loopMarketTest, loopSpokeName } from "./loop.ts";
import { asRows, integrationLabel } from "./model.ts";

const key = { chainId: v.number(), hub: v.string(), assetId: v.string() };

export const list = query({
  args: { chainId: v.optional(v.number()), hub: v.optional(v.string()) },
  handler: async (ctx, { chainId, hub }) => {
    if (chainId !== undefined && hub !== undefined) return ctx.db.query("hubAssets").withIndex("by_hub", (q) => q.eq("chainId", chainId).eq("hub", hub.toLowerCase())).collect();
    return (await ctx.db.query("hubAssets").collect()).filter((a) => (chainId === undefined || a.chainId === chainId) && (hub === undefined || a.hub === hub.toLowerCase()));
  },
});

export const get = query({
  args: key,
  handler: async (ctx, k) => ctx.db.query("hubAssets").withIndex("by_key", (q) => q.eq("chainId", k.chainId).eq("hub", k.hub.toLowerCase()).eq("assetId", k.assetId)).unique(),
});

export const allocation = query({
  args: key,
  handler: (ctx, k) => allocationFor(ctx, k),
});

/** The same split for a Lend page by its slug (the page knows its slug, not its Hub and asset id). */
export const allocationBySlug = query({
  args: { slug: v.string() },
  handler: async (ctx, { slug }) => {
    const asset = await ctx.db.query("hubAssets").withIndex("by_slug", (q) => q.eq("slug", slug)).first();
    return asset ? allocationFor(ctx, { chainId: asset.chainId, hub: asset.hub, assetId: asset.assetId }) : null;
  },
});

async function allocationFor(ctx: QueryCtx, k: { chainId: number; hub: string; assetId: string }) {
    const hub = k.hub.toLowerCase();
    const asset = await ctx.db.query("hubAssets").withIndex("by_key", (q) => q.eq("chainId", k.chainId).eq("hub", hub).eq("assetId", k.assetId)).unique();
    if (!asset) return null;
    const slices = await ctx.db.query("hubAssetSpokes").withIndex("by_asset", (q) => q.eq("chainId", k.chainId).eq("hub", hub).eq("assetId", k.assetId)).collect();
    const [a] = asRows.hubAssets([asset]);
    const typed = asRows.slices(slices);
    // The indexer may write a slice at a newer block than its asset: the split is still shown, and only the
    // reconciliation, which needs one block, is left out (it threw, so the query failed and no page could use it).
    let reconciliation = null;
    try {
      const r = reconcileHubAsset(a!, typed);
      reconciliation = {
        hubOwed: r.hubOwed.toString(),
        cdpOwed: r.cdpOwed.toString(),
        owedReconciles: r.owedReconciles,
        hubAdded: r.hubAdded.toString(),
        slicesAdded: r.slicesAdded.toString(),
        addedReconciles: r.addedReconciles,
        onlyCdpDraws: r.onlyCdpDraws,
        balanceHolds: r.balanceHolds,
      };
    } catch {
      reconciliation = null;
    }
    // Each Spoke's own Borrow page for this asset and its listed name, for the Lend page's Spoke distribution table.
    const reserves = await ctx.db.query("spokeReserves").withIndex("by_asset", (q) => q.eq("chainId", k.chainId).eq("hub", hub).eq("assetId", k.assetId)).collect();
    const allocation = spokeAllocation(a!, typed);
    const isLoop = await loopMarketTest(ctx, k.chainId);
    const deployment = await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", k.chainId)).unique();
    const symbols = new Map<string, string>();
    const symbolOf = async (token: string) => {
      const key = token.toLowerCase();
      if (!symbols.has(key)) {
        const c = await ctx.db.query("marketContent").withIndex("by_key", (q) => q.eq("scope", "token").eq("chainId", k.chainId).eq("key", key)).first();
        symbols.set(key, c?.symbol ?? `${token.slice(0, 6)}…`);
      }
      return symbols.get(key)!;
    };
    const rows = await Promise.all(
      allocation.rows.map(async (row) => {
        const reserve = reserves.find((r) => r.spoke === row.spoke);
        const content = await ctx.db
          .query("marketContent")
          .withIndex("by_key", (q) => q.eq("scope", "spoke").eq("chainId", k.chainId).eq("key", row.spoke))
          .first();
        const listed = content?.name?.trim() || undefined;
        // Loop markets borrow through their own Spoke: the Spoke is named for them, with the pairs whose debt is this asset.
        const loops =
          row.kind === "cdp" && reserve
            ? (await ctx.db.query("markets").withIndex("by_spoke", (q) => q.eq("chainId", k.chainId).eq("spoke", row.spoke)).collect()).filter(
                (m) => m.borrow.some((b) => b.reserveId === reserve.reserveId) && isLoop(m),
              )
            : [];
        const loopMarkets = [...new Set(await Promise.all(loops.map(async (m) => `${await symbolOf(m.tokens[0]!)} / ${await symbolOf(m.tokens[1]!)}`)))];
        const venue = loops[0] ? integrationLabel(deployment?.integrations?.find((i) => i.integrationId === loops[0]!.integrationId)?.kind) : undefined;
        const name = listed ?? (loopMarkets[0] ? loopSpokeName(undefined, venue, loopMarkets[0]) : undefined);
        return {
          ...row,
          ...(reserve ? { slug: reserve.slug } : {}),
          ...(name ? { name } : {}),
          ...(loopMarkets.length > 0 ? { loop: true as const, loopMarkets } : {}),
        };
      }),
    );
    return { slices, ...allocation, rows, reconciliation };
}
