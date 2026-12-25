// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// One row per pool (`poolHours`): its hourly buckets since `from`, both sources combined, with only the metrics the
// market lists read, so a list reads one row per pool and not its last day of series rows. Every write to a pool's
// hourly series refreshes the row in the same transaction; a query falls back to the series while a row is missing or
// starts after the window it needs (model.ts `recentPoolHours`).

import type { MutationCtx } from "../_generated/server";
import { combineSources, type StoredPoint, type Values } from "./charts.ts";
import { scopePoints, seriesNow } from "../model.ts";

export const POOL_HOUR_METRICS = ["volume0", "volume1", "fees0", "fees1", "liquidity", "sqrtPriceX96", "donations0", "donations1"] as const;
const HOUR = 3_600;
/** Two hours more than the 24 the lists read. */
const KEEP_HOURS = 26;

export function poolHourValues(v: Values): Values {
  const out: Record<string, string> = {};
  for (const k of POOL_HOUR_METRICS) if (v[k] !== undefined) out[k] = v[k]!;
  return out;
}

interface Touched {
  readonly chainId: number;
  readonly scopeKind: string;
  readonly scopeKey: string;
  readonly resolution: string;
  readonly bucketStart: number;
}

/** Refreshes the rows of the pools whose hourly series `written` changed. */
export async function notePoolHours(ctx: MutationCtx, written: Iterable<Touched>): Promise<void> {
  const pools = new Map<string, { chainId: number; starts: Set<number> }>();
  for (const r of written) {
    if (r.scopeKind !== "pool" || r.resolution !== "hour") continue;
    const entry = pools.get(r.scopeKey) ?? { chainId: r.chainId, starts: new Set<number>() };
    entry.starts.add(r.bucketStart);
    pools.set(r.scopeKey, entry);
  }
  for (const [key, { chainId, starts }] of pools) await refreshPoolHours(ctx, chainId, key, starts);
}

export async function refreshPoolHours(ctx: MutationCtx, chainId: number, key: string, starts: ReadonlySet<number> | "all"): Promise<void> {
  const from = Math.floor((await seriesNow(ctx, chainId)) / HOUR) * HOUR - KEEP_HOURS * HOUR;
  const row = await ctx.db.query("poolHours").withIndex("by_key", (q) => q.eq("scopeKey", key)).unique();
  const buckets = new Map<number, Values>();
  if (!row || row.from > from || starts === "all") {
    for (const [t, v] of combineSources("pool", await scopePoints(ctx, "pool", key, "hour", from))) buckets.set(t, poolHourValues(v));
  } else {
    for (const b of row.buckets) if (b.t >= from) buckets.set(b.t, b.values);
    for (const t of starts) {
      if (t < from) continue;
      const at = await ctx.db
        .query("series")
        .withIndex("by_scope", (q) => q.eq("scopeKind", "pool").eq("scopeKey", key).eq("resolution", "hour").eq("bucketStart", t))
        .collect();
      const v = combineSources("pool", at as StoredPoint[]).get(t);
      if (v) buckets.set(t, poolHourValues(v));
      else buckets.delete(t);
    }
  }
  const next = { chainId, scopeKey: key, from, buckets: [...buckets.entries()].sort((a, b) => a[0] - b[0]).map(([t, values]) => ({ t, values })) };
  if (!row) await ctx.db.insert("poolHours", next);
  else if (row.from !== next.from || JSON.stringify(row.buckets) !== JSON.stringify(next.buckets)) await ctx.db.replace(row._id, next);
}
