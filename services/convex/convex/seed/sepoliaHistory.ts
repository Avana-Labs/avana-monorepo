// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Made-up chart history on Ethereum Sepolia, whose real samples cover only hours (lib/seedHistory.ts builds it). `kinds` limits a run to some scopes.

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { internalAction, internalMutation, type MutationCtx } from "../_generated/server";
import { type StoredPoint, type Values, combineSources } from "../lib/charts.ts";
import { chainMarketKey, poolSeriesKey } from "../lib/format.ts";
import { hubAssetKey } from "../lib/pages.ts";
import { refreshPoolHours } from "../lib/poolHours.ts";
import { type SeedBucket, type SeedKind, SEED_CHAIN_IDS, activeFrom, poolJoin, seedHubAsset, seedMarket, seedPool, seedRefusal, seedSlice, seedWindow } from "../lib/seedHistory.ts";
import { poolAddressOfKey } from "../poolBalances.ts";

const DAY = 86_400;
/** Writes per call: whole scopes of at most 331 writes each (90 daily and 240 hourly buckets, and the scope's mark). */
const MAX_WRITES = 2_000;
const MAX_BATCHES = 500;
const CHAIN_MARK = "chain";
const KINDS: readonly SeedKind[] = ["hubAsset", "hubAssetSpoke", "market", "pool"];
const kindArg = v.union(v.literal("hubAsset"), v.literal("hubAssetSpoke"), v.literal("market"), v.literal("pool"));

type Target =
  | { readonly kind: "hubAsset"; readonly scopeKey: string; readonly asset: Doc<"hubAssets"> }
  | { readonly kind: "hubAssetSpoke"; readonly scopeKey: string; readonly asset: Doc<"hubAssets">; readonly slice: Doc<"hubAssetSpokes"> }
  | { readonly kind: "market"; readonly scopeKey: string; readonly market: Doc<"markets">; readonly debt: { readonly usd8: bigint; readonly borrowers: number } }
  | { readonly kind: "pool"; readonly scopeKey: string; readonly market: Doc<"markets">; readonly integration: string | undefined };

const markOf = (t: { readonly kind: SeedKind; readonly scopeKey: string }) => `${t.kind}:${t.scopeKey}`;

/** The debt a market backs now, 8-decimal USD, each reserve at its Hub asset's price, as the indexer sums it. */
function marketDebt(m: Doc<"markets">, debts: readonly Doc<"marketReserveDebt">[], reserves: readonly Doc<"spokeReserves">[], assets: ReadonlyMap<string, Doc<"hubAssets">>) {
  let usd8 = 0n;
  let borrowers = 0;
  for (const d of debts) {
    if (d.integrationId !== m.integrationId || d.marketId !== m.marketId) continue;
    const r = reserves.find((x) => x.spoke === d.spoke && x.reserveId === d.reserveId);
    const a = r ? assets.get(hubAssetKey(r)) : undefined;
    if (a) usd8 += (BigInt(d.debt) * BigInt(a.priceUsd8)) / 10n ** BigInt(a.decimals);
    borrowers = Math.max(borrowers, d.borrowers);
  }
  return { usd8, borrowers };
}

async function targets(ctx: MutationCtx, chainId: number, deployment: Doc<"deployments">): Promise<Target[]> {
  const [assets, slices, reserves, markets, debts] = await Promise.all([
    ctx.db.query("hubAssets").withIndex("by_hub", (q) => q.eq("chainId", chainId)).collect(),
    ctx.db.query("hubAssetSpokes").withIndex("by_asset", (q) => q.eq("chainId", chainId)).collect(),
    ctx.db.query("spokeReserves").withIndex("by_spoke", (q) => q.eq("chainId", chainId)).collect(),
    ctx.db.query("markets").withIndex("by_key", (q) => q.eq("chainId", chainId)).collect(),
    ctx.db.query("marketReserveDebt").withIndex("by_market", (q) => q.eq("chainId", chainId)).collect(),
  ]);
  const byKey = new Map(assets.map((a) => [hubAssetKey(a), a]));
  const integrations = new Map((deployment.integrations ?? []).map((i) => [i.integrationId, i.kind]));
  const out = new Map<string, Target>();
  const add = (t: Target) => {
    if (!out.has(markOf(t))) out.set(markOf(t), t);
  };
  for (const asset of assets) add({ kind: "hubAsset", scopeKey: hubAssetKey(asset), asset });
  for (const r of reserves) {
    const asset = byKey.get(hubAssetKey(r));
    const slice = slices.find((s) => s.hub === r.hub && s.assetId === r.assetId && s.spoke === r.spoke);
    if (asset && slice) add({ kind: "hubAssetSpoke", scopeKey: `${hubAssetKey(r)}:${r.spoke}`, asset, slice });
  }
  for (const m of markets) {
    add({ kind: "market", scopeKey: chainMarketKey(m), market: m, debt: marketDebt(m, debts, reserves, byKey) });
    add({ kind: "pool", scopeKey: poolSeriesKey(m), market: m, integration: integrations.get(m.integrationId) });
  }
  const rank = (t: Target) => KINDS.indexOf(t.kind);
  return [...out.values()].sort((a, b) => rank(a) - rank(b) || (a.scopeKey < b.scopeKey ? -1 : a.scopeKey > b.scopeKey ? 1 : 0));
}

function hubAssetValues(a: Doc<"hubAssets">): Values {
  return {
    priceUsd8: a.priceUsd8,
    added: a.added,
    addedShares: a.addedShares,
    drawn: a.drawn,
    premium: a.premium,
    owed: a.owed,
    liquidity: a.liquidity,
    deficit: a.deficit,
    accruedFees: a.accruedFees,
    drawnIndexRay: a.drawnIndexRay,
    drawnRateRay: a.drawnRateRay,
    supplyRateRay: a.supplyRateRay,
    utilizationBps: String(a.utilizationBps),
  };
}

interface First {
  readonly bucketStart: number;
  readonly values: Values;
}

async function firstReal(ctx: MutationCtx, kind: SeedKind, scopeKey: string, resolution: "hour" | "day"): Promise<First | null> {
  let first: number | undefined;
  const rows: StoredPoint[] = [];
  const query = ctx.db.query("series").withIndex("by_scope", (q) => q.eq("scopeKind", kind).eq("scopeKey", scopeKey).eq("resolution", resolution));
  for await (const row of query) {
    if (row.seeded === true) continue;
    if (first !== undefined && row.bucketStart !== first) break;
    first = row.bucketStart;
    rows.push(row);
  }
  return first === undefined ? null : { bucketStart: first, values: combineSources(kind, rows).get(first) ?? {} };
}

interface Join {
  readonly hour: First | null;
  readonly day: First | null;
  readonly covers: boolean;
}

async function joinOf(ctx: MutationCtx, kind: SeedKind, scopeKey: string, metric: string, current: bigint, now: number): Promise<Join> {
  const [hour, day] = await Promise.all([firstReal(ctx, kind, scopeKey, "hour"), firstReal(ctx, kind, scopeKey, "day")]);
  const start = hour?.values ?? day?.values;
  if (start === undefined || BigInt(start[metric] ?? "0") * 2n >= current) return { hour, day, covers: false };
  const from = async (resolution: "hour" | "day"): Promise<First> => {
    const rows = await ctx.db.query("series").withIndex("by_scope", (q) => q.eq("scopeKind", kind).eq("scopeKey", scopeKey).eq("resolution", resolution)).collect();
    const real = [...combineSources(kind, rows.filter((r) => r.seeded !== true) as StoredPoint[])].map(([bucketStart, values]) => ({ bucketStart, values }));
    const under = resolution === "hour" ? 3_600 : DAY;
    return activeFrom(real, metric, current) ?? { bucketStart: Math.floor(now / under) * under, values: {} };
  };
  const [h, d] = await Promise.all([from("hour"), from("day")]);
  return { hour: h, day: d, covers: true };
}

const joinValues = (j: Join): Values | undefined => [j.hour?.values, j.day?.values].find((v) => v !== undefined && Object.keys(v).length > 0);

const hubJoinOf = (ctx: MutationCtx, a: Doc<"hubAssets">, now: number) =>
  BigInt(a.owed) > 0n ? joinOf(ctx, "hubAsset", hubAssetKey(a), "owed", BigInt(a.owed), now) : joinOf(ctx, "hubAsset", hubAssetKey(a), "added", BigInt(a.added), now);

async function chainCutoff(ctx: MutationCtx, chainId: number, all: readonly Target[], now: number): Promise<number> {
  const hubs = all.filter((t) => t.kind === "hubAsset");
  for (const resolution of ["hour", "day"] as const) {
    const firsts = (await Promise.all(hubs.map((t) => firstReal(ctx, t.kind, t.scopeKey, resolution)))).flatMap((f) => (f ? [f.bucketStart] : []));
    if (firsts.length > 0) return Math.min(now, ...firsts);
  }
  const checkpoint = await ctx.db.query("ingestCheckpoints").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique();
  return checkpoint && checkpoint.seriesThroughTime >= 0 ? Math.min(now, checkpoint.seriesThroughTime) : now;
}

async function poolHistoryImported(ctx: MutationCtx, t: Extract<Target, { kind: "pool" }>): Promise<boolean> {
  const keys = [...new Set([poolAddressOfKey(t.market.pool), t.market.pool.toLowerCase()])];
  const rows = (
    await Promise.all(keys.map((pool) => ctx.db.query("poolBackfills").withIndex("by_pool", (q) => q.eq("chainId", t.market.chainId).eq("pool", pool)).unique()))
  ).filter((r) => r !== null);
  if (rows.some((r) => BigInt(r.throughBlock) + 1n < BigInt(r.listedBlock))) return false;
  return rows.length > 0 || t.integration === "uniswap-v4";
}

async function planScope(ctx: MutationCtx, t: Target, plan: { readonly cutoff: number; readonly now: number }): Promise<{ readonly buckets: SeedBucket[]; readonly covers: boolean }> {
  const windowOf = (j: Pick<Join, "hour" | "day">) => seedWindow({ hour: j.hour?.bucketStart ?? null, day: j.day?.bucketStart ?? null }, plan.cutoff, plan.now);
  switch (t.kind) {
    case "hubAsset": {
      const j = await hubJoinOf(ctx, t.asset, plan.now);
      return {
        buckets: seedHubAsset({ scopeKey: t.scopeKey, join: joinValues(j) ?? hubAssetValues(t.asset), rateCurve: t.asset.rateCurve, liquidityFeeBps: t.asset.liquidityFeeBps, window: windowOf(j) }),
        covers: j.covers,
      };
    }
    case "hubAssetSpoke": {
      const hubKey = hubAssetKey(t.asset);
      const hub = await hubJoinOf(ctx, t.asset, plan.now);
      const s = t.slice;
      const current = { added: s.added, addedShares: s.addedShares, owed: s.owed, drawnShares: s.drawnShares, premiumShares: s.premiumShares, deficit: s.deficit, addCap: s.addCap, drawCap: s.drawCap };
      const own = await joinOf(ctx, t.kind, t.scopeKey, "owed", BigInt(s.owed), plan.now);
      return { buckets: seedSlice({ hubKey, hubJoin: joinValues(hub) ?? hubAssetValues(t.asset), join: joinValues(own) ?? current, window: windowOf(own) }), covers: own.covers };
    }
    case "market": {
      const m = t.market;
      const current = { suppliedUnits: m.suppliedUnits, acceptedPrice: m.acceptedPrice, suppliedUsd8: m.suppliedUsd8, debtUsd8: t.debt.usd8.toString(10), borrowers: String(t.debt.borrowers) };
      const j = await joinOf(ctx, t.kind, t.scopeKey, "suppliedUsd8", BigInt(m.suppliedUsd8), plan.now);
      return { buckets: seedMarket({ scopeKey: t.scopeKey, join: joinValues(j) ?? current, collateralFactorBps: m.collateralFactorBps, window: windowOf(j) }), covers: j.covers };
    }
    case "pool": {
      const [hour, day] = await Promise.all([firstReal(ctx, "pool", t.scopeKey, "hour"), firstReal(ctx, "pool", t.scopeKey, "day")]);
      if (!hour || !(await poolHistoryImported(ctx, t))) return { buckets: [], covers: false };
      const firstDay = await ctx.db
        .query("series")
        .withIndex("by_scope", (q) => q.eq("scopeKind", "pool").eq("scopeKey", t.scopeKey).eq("resolution", "hour").gte("bucketStart", hour.bucketStart).lt("bucketStart", hour.bucketStart + DAY))
        .collect();
      const j = poolJoin(combineSources("pool", firstDay.filter((r) => r.seeded !== true)), plan.now);
      return { buckets: j ? seedPool({ scopeKey: t.scopeKey, join: j, window: windowOf({ hour, day }) }) : [], covers: false };
    }
  }
}

async function write(ctx: MutationCtx, chainId: number, t: Target, buckets: readonly SeedBucket[], covers: boolean): Promise<{ readonly written: number; readonly until: number }> {
  let written = 0;
  let until = 0;
  for (const resolution of ["hour", "day"] as const) {
    const list = buckets.filter((b) => b.resolution === resolution);
    if (list.length === 0) continue;
    const from = Math.min(...list.map((b) => b.bucketStart));
    const to = Math.max(...list.map((b) => b.bucketStart)) + 1;
    const stored = await ctx.db
      .query("series")
      .withIndex("by_scope", (q) => q.eq("scopeKind", t.kind).eq("scopeKey", t.scopeKey).eq("resolution", resolution).gte("bucketStart", from).lt("bucketStart", to))
      .collect();
    const taken = new Set(stored.map((r) => r.bucketStart));
    const live = new Map(stored.filter((r) => r.source === "live" && r.seeded !== true).map((r) => [r.bucketStart, r]));
    for (const b of list) {
      const own = live.get(b.bucketStart);
      if (own && covers) await ctx.db.patch(own._id, { blockNumber: "0", values: b.values, seeded: true, real: { blockNumber: own.blockNumber, values: own.values } });
      else if (taken.has(b.bucketStart)) continue;
      else await ctx.db.insert("series", { chainId, scopeKind: t.kind, scopeKey: t.scopeKey, resolution, bucketStart: b.bucketStart, source: "live", blockNumber: "0", values: b.values, seeded: true });
      written++;
      until = Math.max(until, b.bucketStart + 1);
    }
  }
  if (t.kind === "pool" && written > 0) await refreshPoolHours(ctx, chainId, t.scopeKey, "all");
  return { written, until };
}

interface BatchResult {
  readonly done: boolean;
  readonly alreadyDone: boolean;
  readonly seeded: number;
  readonly skipped: number;
  readonly rows: number;
  readonly pending: number;
}

export const seedBatch = internalMutation({
  args: { chainId: v.number(), kinds: v.optional(v.array(kindArg)), nowSeconds: v.optional(v.number()) },
  handler: async (ctx, { chainId, kinds, nowSeconds }): Promise<BatchResult> => {
    const deployment = await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique();
    const refused = seedRefusal(chainId, deployment);
    if (refused !== null || !deployment) throw new Error(`seed/sepoliaHistory refused: ${refused ?? `chain ${chainId} has no deployments row`}`);
    const marks = await ctx.db.query("seededHistory").withIndex("by_key", (q) => q.eq("chainId", chainId)).collect();
    let chain = marks.find((m) => m.key === CHAIN_MARK);
    if (chain?.status === "done") return { done: true, alreadyDone: true, seeded: 0, skipped: 0, rows: 0, pending: 0 };
    const all = await targets(ctx, chainId, deployment);
    if (!chain) {
      const now = Math.floor(nowSeconds ?? Date.now() / 1000);
      const cutoff = await chainCutoff(ctx, chainId, all, now);
      chain = (await ctx.db.get(await ctx.db.insert("seededHistory", { chainId, key: CHAIN_MARK, status: "running", cutoff, now, rows: 0, updatedAt: Date.now() })))!;
    }
    const { cutoff, now } = chain;
    if (cutoff === undefined || now === undefined) throw new Error("seed/sepoliaHistory: the chain's mark has no cutoff");
    const marked = new Set(marks.map((m) => m.key));
    const wanted = new Set<SeedKind>(kinds ?? KINDS);
    let writes = 0;
    let rows = 0;
    let seeded = 0;
    let skipped = 0;
    for (const t of all) {
      if (marked.has(markOf(t)) || !wanted.has(t.kind)) continue;
      const { buckets, covers } = await planScope(ctx, t, { cutoff, now });
      if (writes > 0 && writes + buckets.length + 1 > MAX_WRITES) break;
      const { written, until } = await write(ctx, chainId, t, buckets, covers);
      await ctx.db.insert("seededHistory", { chainId, key: markOf(t), status: written > 0 ? "seeded" : "skipped", rows: written, ...(written > 0 ? { until } : {}), updatedAt: Date.now() });
      marked.add(markOf(t));
      writes += written + 1;
      rows += written;
      if (written > 0) seeded++;
      else skipped++;
    }
    const pending = all.filter((t) => !marked.has(markOf(t))).length;
    await ctx.db.patch(chain._id, { rows: chain.rows + rows, updatedAt: Date.now(), ...(pending === 0 ? { status: "done" as const } : {}) });
    return { done: pending === 0, alreadyDone: false, seeded, skipped, rows, pending };
  },
});

interface RunResult {
  readonly done: boolean;
  readonly batches: number;
  readonly seeded: number;
  readonly skipped: number;
  readonly rows: number;
  readonly pending: number;
}

export const run = internalAction({
  args: { chainId: v.number(), kinds: v.optional(v.array(kindArg)), nowSeconds: v.optional(v.number()) },
  handler: async (ctx, args): Promise<RunResult> => {
    let total: RunResult = { done: false, batches: 0, seeded: 0, skipped: 0, rows: 0, pending: 0 };
    for (let i = 0; i < MAX_BATCHES; i++) {
      const r: BatchResult = await ctx.runMutation(internal.seed.sepoliaHistory.seedBatch, args);
      total = { done: r.done, batches: total.batches + 1, seeded: total.seeded + r.seeded, skipped: total.skipped + r.skipped, rows: total.rows + r.rows, pending: r.pending };
      if (r.done || r.seeded + r.skipped === 0) break;
    }
    return total;
  },
});

export const removeBatch = internalMutation({
  args: { chainId: v.number() },
  handler: async (ctx, { chainId }): Promise<{ readonly deleted: number; readonly done: boolean }> => {
    if (!SEED_CHAIN_IDS.has(chainId)) throw new Error(`seed/sepoliaHistory refused: chain ${chainId} carries no made-up history; only 11155111 does`);
    const marks = await ctx.db.query("seededHistory").withIndex("by_key", (q) => q.eq("chainId", chainId)).collect();
    let deleted = 0;
    for (const mark of marks) {
      if (mark.key === CHAIN_MARK) continue;
      const split = mark.key.indexOf(":");
      const kind = mark.key.slice(0, split);
      const scopeKey = mark.key.slice(split + 1);
      const until = mark.until;
      const rowsToClear: Doc<"series">[] = [];
      if (until !== undefined) {
        for (const resolution of ["hour", "day"] as const) {
          const rows = await ctx.db
            .query("series")
            .withIndex("by_scope", (q) => q.eq("scopeKind", kind).eq("scopeKey", scopeKey).eq("resolution", resolution).lt("bucketStart", until))
            .collect();
          for (const r of rows) if (r.seeded === true) rowsToClear.push(r);
        }
      }
      if (deleted > 0 && deleted + rowsToClear.length + 1 > MAX_WRITES) return { deleted, done: false };
      for (const r of rowsToClear) {
        if (r.real) await ctx.db.patch(r._id, { blockNumber: r.real.blockNumber, values: r.real.values, seeded: undefined, real: undefined });
        else await ctx.db.delete(r._id);
      }
      await ctx.db.delete(mark._id);
      if (kind === "pool" && rowsToClear.length > 0) await refreshPoolHours(ctx, chainId, scopeKey, "all");
      deleted += rowsToClear.length;
    }
    const chain = marks.find((m) => m.key === CHAIN_MARK);
    if (chain) await ctx.db.delete(chain._id);
    return { deleted, done: true };
  },
});

export const remove = internalAction({
  args: { chainId: v.number() },
  handler: async (ctx, { chainId }): Promise<{ readonly deleted: number; readonly done: boolean; readonly batches: number }> => {
    let deleted = 0;
    for (let i = 1; i <= MAX_BATCHES; i++) {
      const r: { readonly deleted: number; readonly done: boolean } = await ctx.runMutation(internal.seed.sepoliaHistory.removeBatch, { chainId });
      deleted += r.deleted;
      if (r.done) return { deleted, done: true, batches: i };
    }
    return { deleted, done: false, batches: MAX_BATCHES };
  },
});
