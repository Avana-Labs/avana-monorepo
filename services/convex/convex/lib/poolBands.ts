// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The "Collateral bands" section of a pool page (Borrow pool detail, Loop market detail): the pool's current price and
// tick, and per market of the pool (Full range and Custom range, each a band [tickLower, tickUpper)) the positions
// pledged in it, its collateral value and whether the current tick is inside its band.
//
// Every figure comes from one source and says so:
// - price and tick: the pool series' latest bucket that carries a price (the last Swap of that bucket, or a v2 pair's
//   last Sync); `asOf` is that bucket's start and block. A v2 pair has no tick in its series: the tick is derived from
//   the price, ⌊log₁.₀₀₀₁(P)⌋. Null before the pool's first swap.
// - positions: the pledged NFTs still held in the market, counted from the LPVault logs the import stores
//   (`positionEvents`: a pledge not followed by a release; an NFT pledged again counts in its latest market only).
// - tvlUsd: the market's collateral value from the sampler (`markets.suppliedUsd8`).
// - inRange: tickLower ≤ tick < tickUpper (the pool's own rule); null without a tick.

import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { Values } from "./charts.ts";
import { poolSeriesKey } from "./format.ts";

export interface PoolBand {
  readonly integrationId: number;
  readonly marketId: string;
  readonly kind: "full-range" | "custom-range";
  readonly tickLower: number;
  readonly tickUpper: number;
  /** Pledged positions held in the market now. */
  readonly positions: number;
  /** The market's collateral value, USD. */
  readonly tvlUsd: number;
  /** Null when the pool has no price yet. */
  readonly inRange: boolean | null;
}

export interface PoolBands {
  readonly pool: string;
  readonly tick: number | null;
  readonly sqrtPriceX96: string | null;
  /** The pool bucket the price and tick come from; null before the first swap. */
  readonly asOf: { readonly bucketStart: number; readonly blockNumber: string } | null;
  readonly bands: readonly PoolBand[];
}

const Q96 = 2 ** 96;

/** ⌊log₁.₀₀₀₁(P)⌋ of a sqrt price, for a series that carries a price but no tick (a v2 pair). */
export function tickOfSqrtPrice(sqrtPriceX96: string): number | null {
  const s = Number(BigInt(sqrtPriceX96)) / Q96;
  if (!(s > 0) || !Number.isFinite(s)) return null;
  return Math.floor((2 * Math.log(s)) / Math.log(1.0001));
}

/** The latest price point of a pool's buckets: tick from the series, else derived from the price. */
export function latestPrice(buckets: readonly { readonly bucketStart: number; readonly blockNumber: string; readonly values: Values }[]): Pick<PoolBands, "tick" | "sqrtPriceX96" | "asOf"> {
  const priced = buckets.filter((b) => b.values.sqrtPriceX96 !== undefined && b.values.sqrtPriceX96 !== "0");
  const last = priced.reduce<(typeof priced)[number] | undefined>((best, b) => (!best || b.bucketStart > best.bucketStart || (b.bucketStart === best.bucketStart && BigInt(b.blockNumber) > BigInt(best.blockNumber)) ? b : best), undefined);
  if (!last) return { tick: null, sqrtPriceX96: null, asOf: null };
  const sqrtPriceX96 = last.values.sqrtPriceX96!;
  const tick = last.values.tick !== undefined ? Number(last.values.tick) : tickOfSqrtPrice(sqrtPriceX96);
  return { tick, sqrtPriceX96, asOf: { bucketStart: last.bucketStart, blockNumber: last.blockNumber } };
}

/** Pledged NFTs held per market from the stored LPVault logs (one entry per NFT: its latest pledge, unless released). */
export function heldPerMarket(events: readonly Pick<Doc<"positionEvents">, "chainId" | "lpVault" | "positionKey" | "kind" | "integrationId" | "marketId" | "blockNumber" | "logIndex">[]): Map<string, number> {
  const ordered = [...events].sort((a, b) => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : BigInt(a.blockNumber) < BigInt(b.blockNumber) ? -1 : 1));
  const state = new Map<string, { market: string; held: boolean }>();
  for (const e of ordered) {
    const nft = `${e.chainId}:${e.lpVault}:${e.positionKey}`;
    if (e.kind === "pledged") state.set(nft, { market: `${e.integrationId}:${e.marketId}`, held: true });
    else if (e.kind === "released") {
      const s = state.get(nft);
      if (s) s.held = false;
    }
  }
  const out = new Map<string, number>();
  for (const s of state.values()) if (s.held) out.set(s.market, (out.get(s.market) ?? 0) + 1);
  return out;
}

const inBand = (tick: number | null, lower: number, upper: number) => (tick === null ? null : tick >= lower && tick < upper);

/** The bands of every market on `m`'s pool, with the pool's latest price. */
export async function readPoolBands(ctx: QueryCtx, m: { readonly chainId: number; readonly pool: string }): Promise<PoolBands> {
  const pool = m.pool.toLowerCase();
  const markets = (await ctx.db.query("markets").withIndex("by_key", (q) => q.eq("chainId", m.chainId)).collect()).filter((x) => x.pool.toLowerCase() === pool);
  const key = poolSeriesKey({ chainId: m.chainId, pool });
  // The latest day bounds the scan: the newest hourly buckets carry the latest price.
  const recent = await ctx.db
    .query("series")
    .withIndex("by_scope", (q) => q.eq("scopeKind", "pool").eq("scopeKey", key).eq("resolution", "hour"))
    .order("desc")
    .take(48);
  const price = latestPrice(recent);
  // Pledges of these markets, then every log of each NFT they name (a later release or a pledge elsewhere).
  const pledges = (
    await Promise.all(
      markets.map((x) =>
        ctx.db.query("positionEvents").withIndex("by_market", (q) => q.eq("chainId", m.chainId).eq("integrationId", x.integrationId).eq("marketId", x.marketId)).collect(),
      ),
    )
  ).flat();
  const nfts = [...new Map(pledges.map((e) => [`${e.lpVault}:${e.positionKey}`, e])).values()];
  const events = (
    await Promise.all(
      nfts.map((e) => ctx.db.query("positionEvents").withIndex("by_position", (q) => q.eq("chainId", m.chainId).eq("lpVault", e.lpVault).eq("positionKey", e.positionKey)).collect()),
    )
  ).flat();
  const held = heldPerMarket(events);
  const bands = markets
    .map((x): PoolBand => ({
      integrationId: x.integrationId,
      marketId: x.marketId,
      kind: x.kind,
      tickLower: x.bandLower,
      tickUpper: x.bandUpper,
      positions: held.get(`${x.integrationId}:${x.marketId}`) ?? 0,
      tvlUsd: Number(BigInt(x.suppliedUsd8)) / 1e8,
      inRange: inBand(price.tick, x.bandLower, x.bandUpper),
    }))
    // Widest band first: Full range, then Custom range.
    .sort((a, b) => b.tickUpper - b.tickLower - (a.tickUpper - a.tickLower));
  return { pool, ...price, bands };
}
