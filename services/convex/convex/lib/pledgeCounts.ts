// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Pledged NFTs per market, kept as the import writes LPVault logs (lib/loopIngest.ts), so the pool page's bands
// (lib/poolBands.ts) read one count per market instead of every pledge and every log of each NFT. `nftPledges` holds
// each NFT's market (that of its latest pledge, none once released, by `heldPerMarket`'s rule); `marketPledges` counts
// them per market.

import type { MutationCtx } from "../_generated/server";
import { heldPerMarket } from "./poolBands.ts";

type Nft = { readonly chainId: number; readonly lpVault: string; readonly positionKey: string };

async function moveCount(ctx: MutationCtx, chainId: number, market: string, by: 1 | -1): Promise<void> {
  const [integration, marketId] = market.split(":") as [string, string];
  const integrationId = Number(integration);
  const row = await ctx.db
    .query("marketPledges")
    .withIndex("by_market", (q) => q.eq("chainId", chainId).eq("integrationId", integrationId).eq("marketId", marketId))
    .unique();
  if (row) await ctx.db.patch(row._id, { held: Math.max(0, row.held + by) });
  else if (by > 0) await ctx.db.insert("marketPledges", { chainId, integrationId, marketId, held: 1 });
}

/**
 * Folds one NFT's logs into where it is held now and moves the counts from where it was. Read again from its logs each
 * time, so a rerun changes nothing; an NFT without a row (written before the counts were kept) is counted once here.
 */
export async function refreshNftPledge(ctx: MutationCtx, nft: Nft): Promise<void> {
  const events = await ctx.db
    .query("positionEvents")
    .withIndex("by_position", (q) => q.eq("chainId", nft.chainId).eq("lpVault", nft.lpVault).eq("positionKey", nft.positionKey))
    .collect();
  const market = [...heldPerMarket(events).keys()][0];
  const row = await ctx.db
    .query("nftPledges")
    .withIndex("by_position", (q) => q.eq("chainId", nft.chainId).eq("lpVault", nft.lpVault).eq("positionKey", nft.positionKey))
    .unique();
  const before = row?.integrationId !== undefined && row.marketId !== undefined ? `${row.integrationId}:${row.marketId}` : undefined;
  if (before !== market) {
    if (before) await moveCount(ctx, nft.chainId, before, -1);
    if (market) await moveCount(ctx, nft.chainId, market, 1);
  }
  if (events.length === 0) {
    if (row) await ctx.db.delete(row._id);
    return;
  }
  const [integration, marketId] = market ? (market.split(":") as [string, string]) : [];
  const next = { chainId: nft.chainId, lpVault: nft.lpVault, positionKey: nft.positionKey, ...(market ? { integrationId: Number(integration), marketId: marketId! } : {}) };
  if (!row) await ctx.db.insert("nftPledges", next);
  else if (before !== market) await ctx.db.replace(row._id, next);
}
