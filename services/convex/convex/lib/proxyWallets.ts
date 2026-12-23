// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The wallet behind an account proxy, as the activity feeds and the top-holder lists show it. A CDP Spoke's events name
// the position's proxy; its wallet is the stored `accounts` row's. A proxy whose account was never stored (the 22 Dec
// relisted bands: `AaveAdapter.AccountCreated` imported before its market was known) takes the wallet the same
// transaction's adapter events name: the `AccountCreated` that names this proxy, else the one wallet the transaction's
// `AaveAdapter.*` events name. One rule for both pages (23 Dec: one borrow read 0xcf3d…f548 in Top Borrowers and
// 0x5a35…d951 in Activity).

import type { QueryCtx } from "../_generated/server";

/** A stored account's wallet for `proxy` on the chain, else null. */
export async function storedWalletOfProxy(ctx: QueryCtx, chainId: number, proxy: string): Promise<string | null> {
  const account = await ctx.db.query("accounts").withIndex("by_proxy", (q) => q.eq("chainId", chainId).eq("proxy", proxy.toLowerCase())).first();
  return account?.wallet ?? null;
}

/**
 * The wallet a transaction's adapter events name for `proxy`: its `AaveAdapter.AccountCreated` for that proxy, else the
 * one wallet of its `AaveAdapter.*` events; null when it names none or several.
 */
export async function txWalletOfProxy(ctx: QueryCtx, chainId: number, txHash: string, proxy: string | null): Promise<string | null> {
  const tx = `${chainId}:${txHash}`;
  const siblings = await ctx.db.query("ingestedLogs").withIndex("by_key", (q) => q.gte("key", `${tx}:`).lt("key", `${tx};`)).take(64);
  const adapter = siblings.filter((l) => l.wallet && l.kind.startsWith("AaveAdapter."));
  const lower = proxy?.toLowerCase();
  const created = lower ? adapter.find((l) => l.kind === "AaveAdapter.AccountCreated" && String((l.args as { account?: unknown })?.account ?? "").toLowerCase() === lower) : undefined;
  if (created) return created.wallet!;
  const named = new Set(adapter.map((l) => l.wallet!));
  return named.size === 1 ? [...named][0]! : null;
}

/**
 * Display wallets of top-holder addresses on a CDP Spoke's reserves: an address that is a known wallet (it owns a stored
 * account) stays; a proxy maps to its stored account's wallet, else to the wallet of its first share-moving transaction.
 * An address none of these name stays as it is.
 */
export async function holderWallets(
  ctx: QueryCtx,
  chainId: number,
  reserves: readonly { readonly spoke: string; readonly reserveId: string; readonly side: "supply" | "debt" }[],
  addresses: readonly string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const address of new Set(addresses)) {
    if (await ctx.db.query("accounts").withIndex("by_wallet", (q) => q.eq("wallet", address)).first()) continue;
    const stored = await storedWalletOfProxy(ctx, chainId, address);
    if (stored) {
      out.set(address, stored);
      continue;
    }
    for (const r of reserves) {
      const first = await ctx.db
        .query("shareEvents")
        .withIndex("by_holder", (q) => q.eq("chainId", chainId).eq("spoke", r.spoke).eq("reserveId", r.reserveId).eq("side", r.side).eq("user", address))
        .first();
      if (!first) continue;
      const wallet = await txWalletOfProxy(ctx, chainId, first.txHash, address);
      if (wallet && wallet !== address) out.set(address, wallet);
      break;
    }
  }
  return out;
}
