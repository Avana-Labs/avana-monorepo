// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// A concentrated pool's series holds only its active liquidity, not its balances: null there. - feeApr24hPct: the swap fees of the pool's hourly buckets over the last 24 h per unit of active liquidity, over the value of one unit of liquidity spread across the full range (lib/windows.ts): the fee APR of a full-range position, which for a v2 pair is fees ÷ TVL.

import { type HubAssetSpokeRow, MAX_SPOKE_CAP, usd } from "@avana/services-common/views";
import type { QueryCtx } from "../_generated/server";
import { type MarketDoc, type World, asRows, lastPoolState, poolPricing, seriesNow } from "../model.ts";
import { combineSources, type StoredPoint, type Values } from "./charts.ts";
import { heldTvlUsd, poolHeldAmounts } from "../poolBalances.ts";
import { poolSeriesKey } from "./format.ts";
import { hubAssetKey, marketDebtUsd } from "./pages.ts";
import { type PoolPricing, lpFeeAprPct, valuePerLiquidityUsd } from "./windows.ts";

/** Uniswap's full-range tick bounds. */
export const MIN_TICK = -887_272;
export const MAX_TICK = 887_272;

export interface PoolKeyStats {
  readonly poolTvlUsd: number | null;
  /** Fee APR of a full-range position over the last 24 h, percent; null without data. */
  readonly feeApr24hPct: number | null;
  readonly pledgedUsd: number;
  readonly borrowedUsd: number;
  /** Pledged over the add caps, percent; null when uncapped or not measurable. */
  readonly capacityUsedPct: number | null;
  readonly uncapped: boolean;
}

type PoolState = { readonly sqrtPriceX96: string; readonly liquidity: string } | null;

export function poolTvlUsd(state: PoolState, pricing: PoolPricing | null, isV2: boolean): number | null {
  if (!isV2 || !state || !pricing || state.sqrtPriceX96 === "0") return null;
  const liquidity = Number(state.liquidity);
  if (!(liquidity >= 0)) return null;
  return liquidity * valuePerLiquidityUsd(state.sqrtPriceX96, MIN_TICK, MAX_TICK, pricing);
}

/** Full-range fee APR over one day of buckets, percent; null without prices (or fees without a recorded price). */
export function feeApr24hPct(buckets: Iterable<Values>, state: PoolState, pricing: PoolPricing | null): number | null {
  if (!pricing) return null;
  if (!state || state.sqrtPriceX96 === "0") return [...buckets].some((v) => BigInt(v.fees0 ?? "0") > 0n || BigInt(v.fees1 ?? "0") > 0n) ? null : 0;
  return lpFeeAprPct(buckets, 1, { sqrtPriceX96: state.sqrtPriceX96, tickLower: MIN_TICK, tickUpper: MAX_TICK }, pricing);
}

export interface BandCapacity {
  readonly slice: Pick<HubAssetSpokeRow, "added" | "addCap"> | undefined;
  readonly decimals: number;
  /** The vault token's accepted price, USD with 8 decimals. */
  readonly priceUsd8: string;
}

/** Collateral added over the add caps of the bands, percent. */
export function capacityUsed(bands: readonly BandCapacity[]): { capacityUsedPct: number | null; uncapped: boolean } {
  if (bands.length === 0 || bands.some((b) => !b.slice)) return { capacityUsedPct: null, uncapped: false };
  if (bands.some((b) => BigInt(b.slice!.addCap) === MAX_SPOKE_CAP)) return { capacityUsedPct: null, uncapped: true };
  let addedUsd = 0;
  let capUsd = 0;
  for (const b of bands) {
    addedUsd += usd(b.slice!.added, b.decimals, b.priceUsd8);
    capUsd += usd(BigInt(b.slice!.addCap) * 10n ** BigInt(b.decimals), b.decimals, b.priceUsd8);
  }
  return { capacityUsedPct: capUsd > 0 ? (addedUsd / capUsd) * 100 : null, uncapped: false };
}

type PairFields = { readonly pool: string; readonly spoke: string; readonly tokens: readonly string[] };

const tokenPair = (x: PairFields) => x.tokens.map((t) => t.toLowerCase()).sort().join("/");

export function pairMarkets<T extends PairFields>(all: readonly T[], m: PairFields): T[] {
  const pool = m.pool.toLowerCase();
  if (!m.spoke || m.tokens.length !== 2) return all.filter((x) => x.pool.toLowerCase() === pool);
  const spoke = m.spoke.toLowerCase();
  const pair = tokenPair(m);
  return all.filter((x) => (x.spoke ?? "").toLowerCase() === spoke && x.tokens.length === 2 && tokenPair(x) === pair);
}

export async function readPoolKeyStats(ctx: QueryCtx, w: World, m: MarketDoc): Promise<PoolKeyStats & { readonly poolBorrowedUsd: number }> {
  const pool = m.pool.toLowerCase();
  const bands = pairMarkets(asRows.markets(await ctx.db.query("markets").withIndex("by_key", (q) => q.eq("chainId", m.chainId)).collect()), m);
  const markets = bands.length > 0 ? bands : [m];
  const debts = asRows.debts(
    (await Promise.all(
      markets.map((x) =>
        ctx.db.query("marketReserveDebt").withIndex("by_market", (q) => q.eq("chainId", m.chainId).eq("integrationId", x.integrationId).eq("marketId", x.marketId)).collect(),
      ),
    )).flat(),
  );
  const known = new Set(w.reserves.filter((r) => r.chainId === m.chainId).map((r) => r.spoke));
  const extra = [...new Set(markets.map((x) => x.spoke))].filter((s) => !known.has(s));
  const reserves = [
    ...w.reserves.filter((r) => r.chainId === m.chainId),
    ...asRows.reserves((await Promise.all(extra.map((spoke) => ctx.db.query("spokeReserves").withIndex("by_spoke", (q) => q.eq("chainId", m.chainId).eq("spoke", spoke)).collect()))).flat()),
  ];
  const debtUsd = (x: MarketDoc) =>
    marketDebtUsd(debts.filter((d) => d.integrationId === x.integrationId && d.marketId === x.marketId && d.spoke === x.spoke), reserves.filter((r) => r.spoke === x.spoke), w.assetsByKey);
  const borrowedUsd = markets.reduce((acc, x) => acc + debtUsd(x), 0);
  const poolBorrowedUsd = markets.filter((x) => x.pool.toLowerCase() === pool).reduce((acc, x) => acc + debtUsd(x), 0);
  const pledgedUsd = markets.reduce((acc, x) => acc + Number(BigInt(x.suppliedUsd8)) / 1e8, 0);
  const capacity = capacityUsed(
    markets.map((x) => {
      const key = hubAssetKey({ chainId: x.chainId, hub: x.hub, assetId: x.hubAssetId });
      const asset = w.assetsByKey.get(key);
      const slice = w.slices.find((s) => hubAssetKey(s) === key && s.spoke === x.spoke);
      return {
        slice: slice ?? (x.addCap === undefined ? undefined : { added: x.suppliedUnits, addCap: x.addCap }),
        decimals: asset?.decimals ?? x.vaultDecimals,
        priceUsd8: x.acceptedPrice,
      };
    }),
  );

  const key = poolSeriesKey(m);
  const now = await seriesNow(ctx, m.chainId);
  const from = Math.floor(now / 3_600) * 3_600 - 24 * 3_600;
  const latest = await ctx.db.query("series").withIndex("by_scope", (q) => q.eq("scopeKind", "pool").eq("scopeKey", key).eq("resolution", "hour")).order("desc").take(48);
  const state = lastPoolState(combineSources("pool", latest as StoredPoint[]));
  const window = await ctx.db.query("series").withIndex("by_scope", (q) => q.eq("scopeKind", "pool").eq("scopeKey", key).eq("resolution", "hour").gte("bucketStart", from)).collect();
  const recent = [...combineSources("pool", window as StoredPoint[]).entries()].filter(([t]) => t >= from).map(([, v]) => v);
  const pricing = poolPricing(w, m);
  const deployment = await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", m.chainId)).unique();
  const isV2 = deployment?.integrations?.find((i) => i.integrationId === m.integrationId)?.kind === "uniswap-v2";

  return {
    poolTvlUsd: isV2 ? poolTvlUsd(state, pricing, true) : heldTvlUsd(await poolHeldAmounts(ctx, m), pricing),
    feeApr24hPct: feeApr24hPct(recent, state, pricing),
    pledgedUsd,
    borrowedUsd,
    ...capacity,
    poolBorrowedUsd,
  };
}
