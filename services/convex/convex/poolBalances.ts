// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Token balances of the Uniswap v3 and Aerodrome Slipstream pools the markets list, for the Borrow pool page's TVL
// (lib/poolKeyStats.ts). Each such pool is its own contract holding its two tokens, so its TVL is `balanceOf(pool)` of
// each, read by the sampler at its block (this counts the pool's whole history, before Avana listed it too). A Uniswap
// v4 pool's tokens sit in the shared PoolManager; its balances are the indexer's running amounts (pool series `tvl0`,
// `tvl1`).

import { v } from "convex/values";
import { type PublicClient, parseAbi } from "viem";
import { MULTICALL3_ADDRESS } from "@avana/services-common/chains";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { type ActionCtx, internalMutation, type QueryCtx } from "./_generated/server";
import { poolSeriesKey } from "./lib/format.ts";
import { needsWrite } from "./ingest/apply.ts";

const erc20Abi = parseAbi(["function balanceOf(address) view returns (uint256)"]);

/** Integration kinds whose pool is a contract holding its own tokens. */
export const POOL_CONTRACT_KINDS: ReadonlySet<string> = new Set(["uniswap-v3", "slipstream"]);

/** A v3 or Slipstream pool's address from its bytes32 key (the address left-padded). */
export const poolAddressOfKey = (pool: string): string => `0x${pool.toLowerCase().slice(-40)}`;

/** The distinct pools (and their tokens) of the deployment's markets on Uniswap v3 and Slipstream. */
export function contractPools(dep: Doc<"deployments">): { pool: string; tokens: [string, string] }[] {
  const kinds = new Map((dep.integrations ?? []).map((i) => [i.integrationId, i.kind]));
  const out = new Map<string, [string, string]>();
  for (const m of dep.markets ?? []) {
    if (!POOL_CONTRACT_KINDS.has(kinds.get(m.integrationId) ?? "") || m.tokens.length !== 2) continue;
    out.set(poolAddressOfKey(m.pool), [m.tokens[0]!, m.tokens[1]!]);
  }
  return [...out.entries()].map(([pool, tokens]) => ({ pool, tokens }));
}

/**
 * The token amounts `m`'s pool holds, base units: a v3 or Slipstream pool's `balanceOf` from the sampler, a v4 pool's
 * running amounts from its newest live hourly bucket that has them. Null for a v2 pair (its reserves come from its
 * series' L and price) or without data.
 */
export async function poolHeldAmounts(ctx: QueryCtx, m: Pick<Doc<"markets">, "chainId" | "integrationId" | "pool">): Promise<readonly [string, string] | null> {
  const dep = await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", m.chainId)).unique();
  const kind = dep?.integrations?.find((i) => i.integrationId === m.integrationId)?.kind;
  if (kind && POOL_CONTRACT_KINDS.has(kind)) {
    const row = await ctx.db.query("poolBalances").withIndex("by_pool", (q) => q.eq("chainId", m.chainId).eq("pool", poolAddressOfKey(m.pool))).unique();
    return row ? [row.balance0, row.balance1] : null;
  }
  if (kind !== "uniswap-v4") return null;
  const live = await ctx.db.query("series").withIndex("by_scope", (q) => q.eq("scopeKind", "pool").eq("scopeKey", poolSeriesKey(m)).eq("resolution", "hour")).order("desc").take(1_000);
  const last = live.find((p) => p.source === "live" && p.values.tvl0 !== undefined && p.values.tvl1 !== undefined);
  return last ? [last.values.tvl0!, last.values.tvl1!] : null;
}

/** USD value of held token amounts at the pool tokens' prices (`model.ts poolPricing`); null without either. */
export function heldTvlUsd(amounts: readonly [string, string] | null, pricing: { readonly decimals: readonly [number, number]; readonly priceUsd: readonly [number, number] } | null): number | null {
  if (!amounts || !pricing) return null;
  return (Number(BigInt(amounts[0])) / 10 ** pricing.decimals[0]) * pricing.priceUsd[0] + (Number(BigInt(amounts[1])) / 10 ** pricing.decimals[1]) * pricing.priceUsd[1];
}

export async function refreshPoolBalances(ctx: ActionCtx, client: PublicClient, dep: Doc<"deployments">, blockNumber: bigint): Promise<void> {
  const pools = contractPools(dep);
  if (pools.length === 0) return;
  const reads = (await client.multicall({
    contracts: pools.flatMap((p) => p.tokens.map((t) => ({ address: t as `0x${string}`, abi: erc20Abi, functionName: "balanceOf" as const, args: [p.pool as `0x${string}`] }))),
    allowFailure: true,
    blockNumber,
    multicallAddress: MULTICALL3_ADDRESS,
  })) as { status: string; result?: bigint }[];
  const rows = pools.flatMap((p, i) => {
    const [a, b] = [reads[i * 2], reads[i * 2 + 1]];
    return a?.status === "success" && b?.status === "success" ? [{ pool: p.pool, balance0: a.result!.toString(10), balance1: b.result!.toString(10) }] : [];
  });
  if (rows.length > 0) await ctx.runMutation(internal.poolBalances.store, { chainId: dep.chainId, blockNumber: blockNumber.toString(10), rows });
}

export const store = internalMutation({
  args: { chainId: v.number(), blockNumber: v.string(), rows: v.array(v.object({ pool: v.string(), balance0: v.string(), balance1: v.string() })) },
  handler: async (ctx, { chainId, blockNumber, rows }) => {
    const updatedAt = Date.now();
    for (const r of rows) {
      const row = { chainId, ...r, blockNumber, updatedAt };
      const existing = await ctx.db.query("poolBalances").withIndex("by_pool", (q) => q.eq("chainId", chainId).eq("pool", r.pool)).unique();
      if (!existing) await ctx.db.insert("poolBalances", row);
      else if (needsWrite(existing, row, Infinity)) await ctx.db.replace(existing._id, row);
    }
  },
});
