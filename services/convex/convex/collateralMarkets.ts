// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Collateral markets by scope key, with the debt each backs per debt reserve.

import { v } from "convex/values";
import { type QueryCtx, query } from "./_generated/server";
import { once } from "./lib/shareReads.ts";
import { allDeployments } from "./model.ts";

async function listMarkets(ctx: QueryCtx, chainId: number | undefined, spoke: string | undefined) {
    const markets = chainId === undefined
      ? await once(ctx, "markets", () => ctx.db.query("markets").collect())
      : await ctx.db.query("markets").withIndex("by_key", (q) => q.eq("chainId", chainId)).collect();
    const deployments = await allDeployments(ctx);
    const integrations = new Map(deployments.flatMap((d) => (d.integrations ?? []).map((i) => [`${d.chainId}:${i.integrationId}`, i] as const)));
    return markets.filter((m) => spoke === undefined || m.spoke === spoke.toLowerCase()).map((market) => {
      const ref = integrations.get(`${market.chainId}:${market.integrationId}`);
      return ref ? { ...market, lpVault: ref.lpVault, riskModule: ref.riskModule, integrationKind: ref.kind } : market;
    });
}

export const list = query({
  args: { chainId: v.optional(v.number()), spoke: v.optional(v.string()) },
  handler: async (ctx, { chainId, spoke }) => listMarkets(ctx, chainId, spoke),
});

/**
 * `list` with only the fields the live web subscribers read (wallet balances, the Wallet tab, the v2 wrapper). It
 * leaves out the read time (`updatedAt`, `blockNumber`) and the borrow and liquidation blocks, so the sampler's
 * unchanged rewrites leave the result equal and Convex sends subscribers nothing; the payload is about half of `list`.
 */
export const listLite = query({
  args: { chainId: v.optional(v.number()), spoke: v.optional(v.string()) },
  handler: async (ctx, { chainId, spoke }) => (await listMarkets(ctx, chainId, spoke)).map(liteMarket),
});

type ListedMarket = Awaited<ReturnType<typeof listMarkets>>[number];

function liteMarket(m: ListedMarket) {
      const x = m as typeof m & { lpVault?: string; riskModule?: string; integrationKind?: string };
      return {
        chainId: x.chainId, integrationId: x.integrationId, marketId: x.marketId, slug: x.slug, name: x.name, symbol: x.symbol,
        kind: x.kind, active: x.active, paused: x.paused, frozen: x.frozen, spoke: x.spoke, pool: x.pool, tokens: x.tokens,
        tokenDecimals: x.tokenDecimals, tickLower: x.tickLower, tickUpper: x.tickUpper, bandLower: x.bandLower, bandUpper: x.bandUpper,
        ammProtocol: x.ammProtocol, vaultToken: x.vaultToken, vaultDecimals: x.vaultDecimals, acceptedPrice: x.acceptedPrice,
        suppliedUsd8: x.suppliedUsd8, ltvBps: x.ltvBps, collateralFactorBps: x.collateralFactorBps, maxLiquidationBonusBps: x.maxLiquidationBonusBps,
        lpVault: x.lpVault, riskModule: x.riskModule, integrationKind: x.integrationKind,
      };
}

/**
 * Only what the wallet balance reader needs (webapp `BalanceMarket`): every connected page loads this list, so it
 * carries half of `listLite`'s bytes and arrives sooner.
 */
export const listForWallet = query({
  args: { chainId: v.number() },
  handler: async (ctx, { chainId }) => (await listMarkets(ctx, chainId, undefined)).map(walletMarket),
});

function walletMarket(m: ListedMarket) {
      const x = m as typeof m & { lpVault?: string; riskModule?: string; integrationKind?: string };
      return {
        marketId: x.marketId, slug: x.slug, name: x.name, symbol: x.symbol, tokens: x.tokens, tickLower: x.tickLower, tickUpper: x.tickUpper,
        ammProtocol: x.ammProtocol, integrationId: x.integrationId, vaultToken: x.vaultToken, vaultDecimals: x.vaultDecimals,
        acceptedPrice: x.acceptedPrice, collateralFactorBps: x.collateralFactorBps, lpVault: x.lpVault, riskModule: x.riskModule,
        integrationKind: x.integrationKind, pool: x.pool,
        // A frozen band (the old wide bands after the 21 Dec relist) takes no new pledge or borrow; the action pages block them.
        frozen: x.frozen,
      };
}

/** `listLite` of every chain and `listForWallet` of one, from one read of the table. */
export async function readMarketLists(ctx: QueryCtx, chainId: number) {
  const all = await listMarkets(ctx, undefined, undefined);
  return { lite: all.map(liteMarket), wallet: all.filter((m) => m.chainId === chainId).map(walletMarket) };
}

/**
 * One market by `integrationId` and `marketId` (each integration's RiskModule numbers its own markets from 1). Without
 * `integrationId` the market ID must be listed by one integration only on the chain; an ID two integrations list is
 * refused rather than answered with either.
 */
export const get = query({
  args: { chainId: v.number(), integrationId: v.optional(v.number()), marketId: v.string() },
  handler: async (ctx, k) => {
    const candidates =
      k.integrationId === undefined
        ? (await ctx.db.query("markets").withIndex("by_key", (q) => q.eq("chainId", k.chainId)).collect()).filter((m) => m.marketId === k.marketId)
        : await ctx.db.query("markets").withIndex("by_key", (q) => q.eq("chainId", k.chainId).eq("integrationId", k.integrationId!).eq("marketId", k.marketId)).collect();
    if (candidates.length > 1) throw new Error(`market ${k.marketId} on chain ${k.chainId} is listed by integrations ${candidates.map((m) => m.integrationId).join(", ")}: pass integrationId`);
    const market = candidates[0];
    if (!market) return null;
    const debts = await ctx.db
      .query("marketReserveDebt")
      .withIndex("by_market", (q) => q.eq("chainId", k.chainId).eq("integrationId", market.integrationId).eq("marketId", k.marketId))
      .collect();
    return { market, debts };
  },
});
