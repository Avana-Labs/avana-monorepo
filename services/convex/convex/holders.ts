// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Top holders of a detail page, from the Spoke share ledger (lib/holders.ts) valued at the sampler's current rows.
//
//   holders.top({ chainId, scope, slug, limit? = 10, offset? = 0 }) → TopHolders | null  (null: no such page)
//     lend         Lend Spoke suppliers of the Hub asset, by supplied assets (shares × Hub added / added shares).
//     borrowAsset  borrowers of the CDP debt reserve, by drawn debt (shares × drawn index; risk premium excluded).
//     borrowPool   wallets by pledged collateral: vault-token units supplied to the market's reserve, valued at the
//                  LPOracle's accepted price.
//     loop         every band market of the slug's pool (Full range and Custom range): each account's pledged
//                  collateral and its debt on the market's Spoke in USD, grouped by wallet, with its leverage. The bands'
//                  vault tokens differ, so `amount` and `totalAmount` are the collateral value in USD (2 decimals).
//   Accounts are shown by wallet (one proxy per wallet and market). `lastActivityAt` is the latest share-moving log of
//   the address in the scope, ms.
//
//   holders.rebuildFromLogs({ chainId, cursor? })  internal: replays the stored logs (30 days) into the ledger, for a
//                                                  deployment that adds it; each log is applied once.

import { v } from "convex/values";
import { RAY } from "@avana/services-common/views";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, query, type QueryCtx } from "./_generated/server";
import { type HolderInput, type LoopHolderInput, type TopHolders, rankHolders, rankLoopers, recordShareLog, sharesToAddedAssets, sharesToDrawn, usdOf } from "./lib/holders.ts";

export type { HolderRow, TopHolders } from "./lib/holders.ts";

export const HOLDER_SCOPES = ["lend", "borrowAsset", "borrowPool", "loop"] as const;
export type HolderScope = (typeof HOLDER_SCOPES)[number];
const MAX_LIMIT = 100;

const balances = (ctx: QueryCtx, chainId: number, spoke: string, reserveId: string, side: "supply" | "debt") =>
  ctx.db.query("shareBalances").withIndex("by_reserve", (q) => q.eq("chainId", chainId).eq("spoke", spoke).eq("reserveId", reserveId).eq("side", side)).collect();

/** The drawn index of a debt reserve: its Hub asset's, else the Spoke slice's owed per drawn share, else 1. */
async function drawnIndexOf(ctx: QueryCtx, r: Doc<"spokeReserves">): Promise<bigint> {
  const asset = await ctx.db.query("hubAssets").withIndex("by_key", (q) => q.eq("chainId", r.chainId).eq("hub", r.hub).eq("assetId", r.assetId)).unique();
  if (asset) return BigInt(asset.drawnIndexRay);
  const slice = await ctx.db.query("hubAssetSpokes").withIndex("by_key", (q) => q.eq("chainId", r.chainId).eq("hub", r.hub).eq("assetId", r.assetId).eq("spoke", r.spoke)).unique();
  return slice && BigInt(slice.drawnShares) > 0n ? (BigInt(slice.owed) * RAY) / BigInt(slice.drawnShares) : RAY;
}

/** Pledged vault-token units per balance: the market's supplied units shared pro rata by supplied shares. */
function collateralUnits(rows: readonly Doc<"shareBalances">[], m: Doc<"markets">): (row: Doc<"shareBalances">) => bigint {
  const total = rows.reduce((s, r) => s + (BigInt(r.shares) > 0n ? BigInt(r.shares) : 0n), 0n);
  return (row) => (total > 0n && BigInt(row.shares) > 0n ? (BigInt(row.shares) * BigInt(m.suppliedUnits)) / total : 0n);
}

/** USD value of one account's drawn debt on its market's Spoke, every debt reserve at its oracle price. */
async function accountDebtUsd(ctx: QueryCtx, chainId: number, spoke: string, proxy: string): Promise<number> {
  let usd = 0;
  for (const b of await ctx.db.query("shareBalances").withIndex("by_user", (q) => q.eq("chainId", chainId).eq("spoke", spoke).eq("side", "debt").eq("user", proxy)).collect()) {
    const shares = BigInt(b.shares);
    if (shares <= 0n) continue;
    const r = await ctx.db.query("spokeReserves").withIndex("by_key", (q) => q.eq("chainId", chainId).eq("spoke", spoke).eq("reserveId", b.reserveId)).unique();
    if (r) usd += usdOf(sharesToDrawn(shares, await drawnIndexOf(ctx, r)), r.decimals, r.debtPrice);
  }
  return usd;
}

export async function topHolders(ctx: QueryCtx, a: { chainId: number; scope: HolderScope; slug: string; limit?: number; offset?: number }): Promise<TopHolders | null> {
  const page = { limit: Math.max(0, Math.min(MAX_LIMIT, Math.floor(a.limit ?? 10))), offset: Math.max(0, Math.floor(a.offset ?? 0)) };
  const own = <T extends { chainId: number }>(rows: T[]) => rows.find((r) => r.chainId === a.chainId) ?? null;

  if (a.scope === "lend") {
    const asset = own(await ctx.db.query("hubAssets").withIndex("by_slug", (q) => q.eq("slug", a.slug)).collect());
    if (!asset) return null;
    const inputs: HolderInput[] = [];
    for (const lr of asset.lendReserves) {
      for (const b of await balances(ctx, a.chainId, lr.spoke, lr.reserveId, "supply")) {
        inputs.push({ holder: b.holder, amount: sharesToAddedAssets(BigInt(b.shares), asset.added, asset.addedShares), lastActivityAt: b.lastActivityAt });
      }
    }
    return rankHolders(inputs, { decimals: asset.decimals, priceUsd8: asset.priceUsd8, ...page, leverage: false });
  }

  if (a.scope === "borrowAsset") {
    const reserve = own(await ctx.db.query("spokeReserves").withIndex("by_slug", (q) => q.eq("slug", a.slug)).collect());
    if (!reserve) return null;
    const index = await drawnIndexOf(ctx, reserve);
    const inputs = (await balances(ctx, a.chainId, reserve.spoke, reserve.reserveId, "debt")).map((b) => ({ holder: b.holder, amount: sharesToDrawn(BigInt(b.shares), index), lastActivityAt: b.lastActivityAt }));
    return rankHolders(inputs, { decimals: reserve.decimals, priceUsd8: reserve.debtPrice, ...page, leverage: false });
  }

  const market = own(await ctx.db.query("markets").withIndex("by_slug", (q) => q.eq("slug", a.slug)).collect());
  if (!market) return null;
  if (a.scope === "borrowPool") {
    const rows = await balances(ctx, a.chainId, market.spoke, market.reserveId, "supply");
    const units = collateralUnits(rows, market);
    const inputs = rows.map((b) => ({ holder: b.holder, amount: units(b), lastActivityAt: b.lastActivityAt }));
    return rankHolders(inputs, { decimals: market.vaultDecimals, priceUsd8: market.acceptedPrice, ...page, leverage: false });
  }

  // A Loop page covers its pool's band markets (Full range and Custom range), each with its own vault token: every
  // account is valued in USD at its band's accepted price, then grouped by wallet.
  const pool = market.pool.toLowerCase();
  const bands = (await ctx.db.query("markets").withIndex("by_spoke", (q) => q.eq("chainId", a.chainId).eq("spoke", market.spoke)).collect()).filter(
    (m) => m.pool.toLowerCase() === pool && m.integrationId === market.integrationId,
  );
  const inputs: LoopHolderInput[] = [];
  for (const band of bands.length > 0 ? bands : [market]) {
    const rows = await balances(ctx, a.chainId, band.spoke, band.reserveId, "supply");
    const units = collateralUnits(rows, band);
    for (const b of rows) {
      const amount = units(b);
      if (amount <= 0n) continue;
      const debts = await ctx.db.query("shareBalances").withIndex("by_user", (q) => q.eq("chainId", a.chainId).eq("spoke", band.spoke).eq("side", "debt").eq("user", b.user)).collect();
      inputs.push({
        holder: b.holder,
        collateralUsd: usdOf(amount, band.vaultDecimals, band.acceptedPrice),
        debtUsd: await accountDebtUsd(ctx, a.chainId, band.spoke, b.user),
        lastActivityAt: Math.max(b.lastActivityAt, ...debts.map((d) => d.lastActivityAt)),
      });
    }
  }
  return rankLoopers(inputs, page);
}

export const top = query({
  args: {
    chainId: v.number(),
    scope: v.union(v.literal("lend"), v.literal("borrowAsset"), v.literal("borrowPool"), v.literal("loop")),
    slug: v.string(),
    limit: v.optional(v.number()),
    offset: v.optional(v.number()),
  },
  handler: (ctx, a): Promise<TopHolders | null> => topHolders(ctx, a),
});

/**
 * Replays stored logs into the share ledger, 400 per call in import order; call again with the returned cursor until
 * `done`. A log already in the ledger is skipped, so a run that overlaps the scheduled import changes nothing twice.
 * The import keeps 30 days of logs: an older deployment needs the import rebuild (README, "Rebuild") instead.
 */
export const rebuildFromLogs = internalMutation({
  args: { chainId: v.number(), cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { chainId, cursor }) => {
    const page = await ctx.db.query("ingestedLogs").withIndex("by_at").paginate({ cursor: cursor ?? null, numItems: 400 });
    let applied = 0;
    for (const l of page.page) {
      if (l.chainId !== chainId) continue;
      await recordShareLog(ctx, chainId, { kind: l.kind, address: l.address, args: l.args as Record<string, unknown>, blockNumber: l.blockNumber, logIndex: l.logIndex, txHash: l.txHash }, l.at);
      applied++;
    }
    return { cursor: page.continueCursor, done: page.isDone, scanned: applied };
  },
});
