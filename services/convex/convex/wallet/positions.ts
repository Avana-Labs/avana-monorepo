// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// A wallet's accounts (one per market) with their last daily sample, for the dashboard's position list and the
// "Your position" chart history. Current values are read live by the app; these rows only say which accounts exist
// and what they held at the last sample.

import { v } from "convex/values";
import { query, type QueryCtx } from "../_generated/server";
import { type World, allDeployments, loadValues, priceAsset, symbolOf } from "../model.ts";
import { getSessionWallet } from "../walletAuth";

export const listForWallet = query({
  args: { wallet: v.string() },
  handler: async (ctx, { wallet }) => {
    const w = wallet.toLowerCase();
    const accounts = await ctx.db.query("accounts").withIndex("by_wallet", (q) => q.eq("wallet", w)).collect();
    return Promise.all(
      accounts.map(async (a) => ({
        account: a,
        lastSample: await ctx.db.query("positions").withIndex("by_key", (q) => q.eq("chainId", a.chainId).eq("spoke", a.spoke).eq("proxy", a.proxy)).unique(),
      })),
    );
  },
});

/**
 * What the app needs to read a wallet's Borrow accounts from the chain and act on them: each account's market (with
 * the Borrow list's pool slug), every listed market with its Spoke (a first pledge opens an account), each chain's
 * adapters and LP vaults (`accountOf`, `positionsOf`, `feesOf`), and the debt reserves of the markets' Spokes (with the Borrow list's asset slug,
 * decimals and USD price) to value each debt and pay the fee.
 */
export const borrowAccounts = query({
  args: { wallet: v.string() },
  handler: async (ctx, { wallet }) => {
    const owner = wallet.toLowerCase();
    const rows = await ctx.db.query("accounts").withIndex("by_wallet", (q) => q.eq("wallet", owner)).collect();
    return borrowContext(ctx, rows);
  },
});

export const borrowCatalog = query({
  args: {},
  handler: (ctx) => readBorrowCatalog(ctx),
});

export async function readBorrowCatalog(ctx: QueryCtx) {
  const { accounts: _accounts, ...catalog } = await borrowContext(ctx, []);
  return catalog;
}

export const borrowAccountPointers = query({
  args: { wallet: v.string() },
  handler: async (ctx, { wallet }): Promise<AccountRow[]> => {
    const rows = await ctx.db.query("accounts").withIndex("by_wallet", (q) => q.eq("wallet", wallet.toLowerCase())).collect();
    return rows.map(({ chainId, integrationId, marketId, spoke, proxy }) => ({ chainId, integrationId, marketId, spoke, proxy }));
  },
});

export const borrowPrincipal = query({
  args: { wallet: v.string() },
  handler: async (ctx, { wallet }) => {
    const owner = wallet.toLowerCase();
    if (await getSessionWallet(ctx) !== owner) return [];
    const logs = await ctx.db.query("ingestedLogs").withIndex("by_wallet", (q) => q.eq("wallet", owner)).order("desc").take(501);
    if (logs.length > 500) return [];
    const basis = new Map<string, { key: string; principal: bigint; shares: bigint; openedAt: number }>();
    const unknown = new Set<string>();
    logs.sort((a, b) => a.chainId - b.chainId || (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : BigInt(a.blockNumber) < BigInt(b.blockNumber) ? -1 : 1));
    for (const log of logs) {
      if (!["AaveSpoke.Borrow", "AaveSpoke.Repay", "AaveSpoke.LiquidationCall", "AaveSpoke.ReportDeficit"].includes(log.kind)) continue;
      const args = log.args;
      const reserve = log.kind === "AaveSpoke.LiquidationCall" ? args.debtReserveId : args.reserveId;
      const key = `${log.chainId}:${log.address.toLowerCase()}:${String(args.user).toLowerCase()}:${String(reserve)}`;
      if (unknown.has(key)) continue;
      const current = basis.get(key);
      const shareValue = String(log.kind === "AaveSpoke.LiquidationCall" ? args.drawnSharesLiquidated : args.drawnShares);
      const amountValue = String(args.drawnAmount);
      if (!/^\d+$/.test(shareValue) || (log.kind === "AaveSpoke.Borrow" && !/^\d+$/.test(amountValue))) {
        basis.delete(key);
        unknown.add(key);
        continue;
      }
      const shares = BigInt(shareValue);
      if (log.kind === "AaveSpoke.Borrow") {
        const principal = BigInt(amountValue);
        basis.set(key, { key, shares: (current?.shares ?? 0n) + shares, principal: (current?.principal ?? 0n) + principal, openedAt: current?.openedAt ?? log.at });
      } else if (current?.shares) {
        if (shares >= current.shares) basis.delete(key);
        else {
          current.principal = current.principal * (current.shares - shares) / current.shares;
          current.shares -= shares;
        }
      }
    }
    return [...basis.values()].map(({ key, shares, principal, openedAt }) => ({ key, shares: shares.toString(), principal: principal.toString(), openedAt }));
  },
});

async function borrowContext(ctx: QueryCtx, rows: readonly AccountRow[]) {
  const [w, deployments] = await Promise.all([loadValues(ctx), allDeployments(ctx)]);
  const adapters = deployments.flatMap((d) => (d.integrations ?? []).map((x) => ({
    chainId: d.chainId, integrationId: x.integrationId, aaveAdapter: x.aaveAdapter,
    lpVault: x.lpVault, riskModule: x.riskModule,
  })));
  const feeRecipients = deployments.flatMap((d) => d.feeRecipient ? [{ chainId: d.chainId, recipient: d.feeRecipient }] : []);
  return { adapters, feeRecipients, ...borrowAccountRefs(w, rows) };
}

type AccountRow = { readonly chainId: number; readonly integrationId: number; readonly marketId: string; readonly spoke: string; readonly proxy: string };

/**
 * Each account with its market's pool slug, every listed market with its Spoke, and the debt reserves of those
 * Spokes with their slug and USD price.
 */
export function borrowAccountRefs(w: World, rows: readonly AccountRow[]) {
  const accounts = rows.map((a) => ({
    chainId: a.chainId,
    integrationId: a.integrationId,
    marketId: a.marketId,
    spoke: a.spoke,
    proxy: a.proxy,
    poolSlug: w.markets.find((m) => m.chainId === a.chainId && m.integrationId === a.integrationId && m.marketId === a.marketId)?.slug ?? null,
  }));
  const markets = w.markets.map((m) => ({
    chainId: m.chainId,
    integrationId: m.integrationId,
    marketId: m.marketId,
    spoke: m.spoke,
    collateralReserveId: m.reserveId,
    vaultDecimals: m.vaultDecimals,
    poolSlug: m.slug,
    tokens: m.tokens,
    tokenSymbols: m.tokens.map((token) => symbolOf(w, m.chainId, token)),
    tokenDecimals: m.tokenDecimals,
  }));
  // USD prices of the markets' pool tokens, to value the accounts' uncollected LP fees.
  // A token the Hub does not list (WETH, cbBTC) takes the market's own oracle price, as poolPricing does.
  const tokenPrices = [
    ...new Map(
      w.markets.flatMap((m) =>
        m.tokens.map((t, i) => [`${m.chainId}:${t}`, { chainId: m.chainId, token: t, hub: m.hub, fallback: m.tokenPricesUsd8?.[i] ?? null }] as const),
      ),
    ).values(),
  ]
    .map(({ chainId, token, hub, fallback }) => ({ chainId, token, priceUsd8: priceAsset(w, chainId, token, hub)?.priceUsd8 ?? fallback }))
    .filter((p) => p.priceUsd8 !== null);
  const spokes = new Set([...rows, ...markets].map((a) => `${a.chainId}:${a.spoke}`));
  const debtReserves = w.reserves
    .filter((r) => spokes.has(`${r.chainId}:${r.spoke}`))
    .map((r) => ({
      chainId: r.chainId,
      spoke: r.spoke,
      reserveId: r.reserveId,
      asset: r.asset,
      assetSlug: r.slug,
      decimals: r.decimals,
      priceUsd8: priceAsset(w, r.chainId, r.asset, r.hub)?.priceUsd8 ?? null,
    }));
  return { accounts, markets, debtReserves, tokenPrices };
}
