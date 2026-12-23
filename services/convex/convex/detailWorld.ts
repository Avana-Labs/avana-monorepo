// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import type { QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import type { PageScope } from "./lib/uiTypes.ts";
import { hubAssetKey } from "./lib/pages.ts";
import { asRows, checkedRows, withVisuals, type World } from "./model.ts";

/**
 * Detail joins stay within the selected chain and Spoke. Prices retain all Hub candidates on that chain. A slug two
 * chains share opens its oldest row (`.first()`), as the page's other reads do, and never throws.
 */
export async function loadDetailWorld(
  ctx: QueryCtx,
  scope: PageScope,
  slug: string,
): Promise<World> {
  const selected =
    scope === "lend"
      ? await ctx.db
          .query("hubAssets")
          .withIndex("by_slug", (q) => q.eq("slug", slug))
          .first()
      : scope === "asset"
        ? await ctx.db
            .query("spokeReserves")
            .withIndex("by_slug", (q) => q.eq("slug", slug))
            .first()
        : await ctx.db
            .query("markets")
            .withIndex("by_slug", (q) => q.eq("slug", slug))
            .first();
  const empty: World = {
    hubs: [],
    hubAssets: [],
    slices: [],
    reserves: [],
    markets: [],
    debts: [],
    content: [],
    assetsByKey: new Map(),
    hubsByKey: new Map(),
  };
  if (!selected) return empty;
  const chainId = selected.chainId;
  const spoke = "spoke" in selected ? selected.spoke : null;
  const peers =
    scope === "asset" && "assetId" in selected
      ? await ctx.db
          .query("spokeReserves")
          .withIndex("by_asset", (q) =>
            q
              .eq("chainId", chainId)
              .eq("hub", selected.hub)
              .eq("assetId", selected.assetId),
          )
          .collect()
      : [];
  const spokes = [
    ...new Set([...(spoke ? [spoke] : []), ...peers.map((r) => r.spoke)]),
  ];
  const [hubs, hubAssets, slices, reserves, markets, contentRows, visualRows] =
    await Promise.all([
      ctx.db
        .query("hubs")
        .withIndex("by_key", (q) => q.eq("chainId", chainId))
        .collect(),
      ctx.db
        .query("hubAssets")
        .withIndex("by_hub", (q) => q.eq("chainId", chainId))
        .collect(),
      ctx.db
        .query("hubAssetSpokes")
        .withIndex("by_asset", (q) => q.eq("chainId", chainId))
        .collect(),
      Promise.all(
        spokes.map((address) =>
          ctx.db
            .query("spokeReserves")
            .withIndex("by_spoke", (q) =>
              q.eq("chainId", chainId).eq("spoke", address),
            )
            .collect(),
        ),
      ).then((rows) => rows.flat()),
      scope === "pool"
        ? Promise.resolve([selected as Doc<"markets">])
        : Promise.all(
            spokes.map((address) =>
              ctx.db
                .query("markets")
                .withIndex("by_spoke", (q) =>
                  q.eq("chainId", chainId).eq("spoke", address),
                )
                .collect(),
            ),
          ).then((rows) => rows.flat()),
      Promise.all(
        (["hub", "spoke", "token", "pool", "asset", "lend"] as const).map(
          (kind) =>
            ctx.db
              .query("marketContent")
              .withIndex("by_key", (q) =>
                q.eq("scope", kind).eq("chainId", chainId),
              )
              .collect(),
        ),
      ).then((rows) => rows.flat()),
      Promise.all(
        (["hub", "spoke", "token", "pool", "asset", "lend"] as const).map(
          (kind) =>
            ctx.db
              .query("marketVisuals")
              .withIndex("by_key", (q) =>
                q.eq("scope", kind).eq("chainId", chainId),
              )
              .collect(),
        ),
      ).then((rows) => rows.flat()),
    ]);
  const debts = (
    await Promise.all(
      markets.map((market) =>
        ctx.db
          .query("marketReserveDebt")
          .withIndex("by_market", (q) =>
            q
              .eq("chainId", chainId)
              .eq("integrationId", market.integrationId)
              .eq("marketId", market.marketId),
          )
          .collect(),
      ),
    )
  ).flat();
  const samples = await ctx.db.query("chainGas").withIndex("by_chain", (q) => q.eq("chainId", chainId)).collect();
  const assets = checkedRows(asRows.hubAssets(hubAssets), samples);
  const hubRows = asRows.hubs(hubs);
  return {
    hubs: hubRows,
    hubAssets: assets,
    slices: asRows.slices(slices),
    reserves: asRows.reserves(reserves),
    markets: checkedRows(asRows.markets(markets), samples),
    debts: asRows.debts(debts),
    content: withVisuals(contentRows, visualRows),
    assetsByKey: new Map(assets.map((a) => [hubAssetKey(a), a])),
    hubsByKey: new Map(hubRows.map((h) => [`${h.chainId}:${h.hub}`, h])),
  };
}

