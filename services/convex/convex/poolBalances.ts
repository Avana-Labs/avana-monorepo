// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Token balances of the concentrated-liquidity pools the markets list, for the Borrow pool page's TVL
// (lib/poolKeyStats.ts) and the risk score's pool depth (lib/riskInputs.ts). A Uniswap v3 or Aerodrome Slipstream pool
// is its own contract holding its two tokens, so its TVL is `balanceOf(pool)` of each, read by the sampler at its block
// (this counts the pool's whole history, before Avana listed it too). A Uniswap v4 pool's tokens sit in the shared
// PoolManager; its balances are the indexer's running amounts (pool series `tvl0`, `tvl1`), which exist only when the
// indexer saw every liquidity change. For a pool without them the sampler reads what its liquidity holds from the
// PoolManager's storage (lib/v4PoolAmounts.ts), stored here by pool id.

import { v } from "convex/values";
import { type PublicClient, parseAbi } from "viem";
import { MULTICALL3_ADDRESS } from "@avana/services-common/chains";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { type ActionCtx, internalMutation, internalQuery, type QueryCtx } from "./_generated/server";
import { poolSeriesKey } from "./lib/format.ts";
import { type V4PoolRef, readV4PoolAmounts } from "./lib/v4PoolAmounts.ts";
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

/** A Uniswap v4 pool's `poolBalances` key: its pool id in lower case. */
export const v4PoolKey = (pool: string): string => pool.toLowerCase();

/** The distinct Uniswap v4 pools of the deployment's markets, each with the LPVault that registered it. */
export function v4Pools(dep: Doc<"deployments">): V4PoolRef[] {
  const vaults = new Map((dep.integrations ?? []).filter((i) => i.kind === "uniswap-v4").map((i) => [i.integrationId, i.lpVault]));
  const out = new Map<string, V4PoolRef>();
  for (const m of dep.markets ?? []) {
    const lpVault = vaults.get(m.integrationId);
    if (lpVault && !out.has(v4PoolKey(m.pool))) out.set(v4PoolKey(m.pool), { poolId: v4PoolKey(m.pool), lpVault });
  }
  return [...out.values()];
}

/** Newest hourly buckets searched for a v4 pool's indexed amounts by the risk score (lib/riskInputs.ts) and the sampler. */
export const V4_SERIES_BUCKETS = 48;

/** The indexed amounts of the newest live bucket that has them, among a pool's hourly buckets newest first. */
export function seriesHeldAmounts(buckets: readonly Pick<Doc<"series">, "source" | "values">[]): readonly [string, string] | null {
  const last = buckets.find((p) => p.source === "live" && p.values.tvl0 !== undefined && p.values.tvl1 !== undefined);
  return last ? [last.values.tvl0!, last.values.tvl1!] : null;
}

/** The sampler's amounts for a pool, by its `poolBalances` key. */
export async function sampledHeldAmounts(ctx: QueryCtx, chainId: number, key: string): Promise<readonly [string, string] | null> {
  const row = await ctx.db.query("poolBalances").withIndex("by_pool", (q) => q.eq("chainId", chainId).eq("pool", key)).unique();
  return row ? [row.balance0, row.balance1] : null;
}

/**
 * The token amounts `m`'s pool holds, base units: a v3 or Slipstream pool's `balanceOf` from the sampler; a v4 pool's
 * running amounts from its newest live hourly bucket that has them, else the sampler's reading of its liquidity. Null
 * for a v2 pair (its reserves come from its series' L and price) or without data.
 */
export async function poolHeldAmounts(ctx: QueryCtx, m: Pick<Doc<"markets">, "chainId" | "integrationId" | "pool">): Promise<readonly [string, string] | null> {
  const dep = await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", m.chainId)).unique();
  const kind = dep?.integrations?.find((i) => i.integrationId === m.integrationId)?.kind;
  if (kind && POOL_CONTRACT_KINDS.has(kind)) return sampledHeldAmounts(ctx, m.chainId, poolAddressOfKey(m.pool));
  if (kind !== "uniswap-v4") return null;
  const live = await ctx.db.query("series").withIndex("by_scope", (q) => q.eq("scopeKind", "pool").eq("scopeKey", poolSeriesKey(m)).eq("resolution", "hour")).order("desc").take(V4_SERIES_BUCKETS);
  return seriesHeldAmounts(live) ?? (await sampledHeldAmounts(ctx, m.chainId, v4PoolKey(m.pool)));
}

/** The v4 pools among `pools` whose newest hourly buckets carry no indexed amounts: the ones the sampler reads. */
export const v4PoolsWithoutSeries = internalQuery({
  args: { chainId: v.number(), pools: v.array(v.string()) },
  handler: async (ctx, { chainId, pools }): Promise<string[]> => {
    const out: string[] = [];
    for (const pool of pools) {
      const buckets = await ctx.db
        .query("series")
        .withIndex("by_scope", (q) => q.eq("scopeKind", "pool").eq("scopeKey", poolSeriesKey({ chainId, pool })).eq("resolution", "hour"))
        .order("desc")
        .take(V4_SERIES_BUCKETS);
      if (!seriesHeldAmounts(buckets)) out.push(pool);
    }
    return out;
  },
});

/** USD value of held token amounts at the pool tokens' prices (`model.ts poolPricing`); null without either. */
export function heldTvlUsd(amounts: readonly [string, string] | null, pricing: { readonly decimals: readonly [number, number]; readonly priceUsd: readonly [number, number] } | null): number | null {
  if (!amounts || !pricing) return null;
  return (Number(BigInt(amounts[0])) / 10 ** pricing.decimals[0]) * pricing.priceUsd[0] + (Number(BigInt(amounts[1])) / 10 ** pricing.decimals[1]) * pricing.priceUsd[1];
}

type BalanceRow = { pool: string; balance0: string; balance1: string };

async function contractPoolRows(client: PublicClient, dep: Doc<"deployments">, blockNumber: bigint): Promise<BalanceRow[]> {
  const pools = contractPools(dep);
  if (pools.length === 0) return [];
  const reads = (await client.multicall({
    contracts: pools.flatMap((p) => p.tokens.map((t) => ({ address: t as `0x${string}`, abi: erc20Abi, functionName: "balanceOf" as const, args: [p.pool as `0x${string}`] }))),
    allowFailure: true,
    blockNumber,
    multicallAddress: MULTICALL3_ADDRESS,
  })) as { status: string; result?: bigint }[];
  return pools.flatMap((p, i) => {
    const [a, b] = [reads[i * 2], reads[i * 2 + 1]];
    return a?.status === "success" && b?.status === "success" ? [{ pool: p.pool, balance0: a.result!.toString(10), balance1: b.result!.toString(10) }] : [];
  });
}

/** What the liquidity of each v4 pool without indexed amounts holds, read from the PoolManager. */
async function v4PoolRows(ctx: ActionCtx, client: PublicClient, dep: Doc<"deployments">, blockNumber: bigint): Promise<BalanceRow[]> {
  const pools = v4Pools(dep);
  if (pools.length === 0) return [];
  const missing = new Set(await ctx.runQuery(internal.poolBalances.v4PoolsWithoutSeries, { chainId: dep.chainId, pools: pools.map((p) => p.poolId) }));
  const amounts = await readV4PoolAmounts(client, blockNumber, pools.filter((p) => missing.has(p.poolId)));
  return [...amounts].map(([pool, [a0, a1]]) => ({ pool, balance0: a0.toString(10), balance1: a1.toString(10) }));
}

export async function refreshPoolBalances(ctx: ActionCtx, client: PublicClient, dep: Doc<"deployments">, blockNumber: bigint): Promise<void> {
  // Each kind's failure leaves the other's rows to store.
  const [held, v4] = await Promise.all([
    contractPoolRows(client, dep, blockNumber).catch((e) => {
      console.error("v3 pool balances not read", e);
      return [];
    }),
    v4PoolRows(ctx, client, dep, blockNumber).catch((e) => {
      console.error("v4 pool amounts not read", e);
      return [];
    }),
  ]);
  const rows = [...held, ...v4];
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
