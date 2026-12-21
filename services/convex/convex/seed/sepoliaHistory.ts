// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Made-up chart history on Ethereum Sepolia, whose real samples cover only hours (lib/seedHistory.ts builds it). Run
// once, after the deployment's rows are sampled:
//   npx convex run seed/sepoliaHistory:run '{"chainId":11155111}'
// Each charted scope gets daily buckets back 90 days and hourly buckets back 10 days, strictly before the real sample it
// joins in each resolution, as `live` rows marked `seeded: true` (block 0). It joins its first real sample, or, when its
// supply or debt was still under half of today's then, the sample from which it no longer was: the real samples before
// that one are covered, each kept whole on its row (`real`). No other stored row is touched, and the samples imported
// later continue after them; an import of the same bucket would replace the row with the real one.
// Scopes: each Hub asset (the Lend charts; the Borrow asset page's supplied and utilization), the Spoke slice of each
// CDP debt reserve (the Borrow asset page's borrowed), each market (the Borrow pool and Loop heroes) and each pool whose
// first real day has swap fees and whose pre-listing history is imported (the Fee APR figures and the Loop rate
// history). Nothing else: no position, account, holder, share, activity or event rows.
// A scope with no stored real sample joins its current row; its buckets stop where the chain's real samples start (the
// Hub assets' first real sample), else where the series import stands, else now. `kinds` limits a run to some scopes.
// `seedBatch` writes whole scopes, at most `MAX_WRITES` writes a call, and marks each one (`seededHistory`), so a
// stopped run resumes where it stopped; the chain's mark turns done once every scope is marked, and later runs change
// nothing. Any chain but 11155111, and a deployments row that is not Sepolia's, is refused.
//   npx convex run seed/sepoliaHistory:remove '{"chainId":11155111}'
// puts the covered real samples back, and deletes the other rows still marked seeded (an import that replaced one made
// it real) and the marks. The Convex variable MARKET_FIXTURES=off refuses every later `run`; `remove` works either way.

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { internalAction, internalMutation, type MutationCtx } from "../_generated/server";
import { type StoredPoint, type Values, combineSources } from "../lib/charts.ts";
import { chainMarketKey, poolSeriesKey } from "../lib/format.ts";
import { hubAssetKey } from "../lib/pages.ts";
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

/** A scope's mark key, `scopeKind:scopeKey`. */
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

/** The charted scopes of a chain, each once: Hub assets, debt reserve slices, markets, pools, each by scope key. */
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

/** A Hub asset's current row under the indexer's metric names. */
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

/** The scope's first stored bucket of a resolution that is not made up, both sources merged; null without one. */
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
  /** True when the scope joins later than its first real sample: the real rows before the join are covered. */
  readonly covers: boolean;
}

/** Where a scope joins its real samples (see the file comment). `current` is `metric` on the scope's row now. */
async function joinOf(ctx: MutationCtx, kind: SeedKind, scopeKey: string, metric: string, current: bigint, now: number): Promise<Join> {
  const [hour, day] = await Promise.all([firstReal(ctx, kind, scopeKey, "hour"), firstReal(ctx, kind, scopeKey, "day")]);
  const start = hour?.values ?? day?.values;
  if (start === undefined || BigInt(start[metric] ?? "0") * 2n >= current) return { hour, day, covers: false };
  const from = async (resolution: "hour" | "day"): Promise<First> => {
    const rows = await ctx.db.query("series").withIndex("by_scope", (q) => q.eq("scopeKind", kind).eq("scopeKey", scopeKey).eq("resolution", resolution)).collect();
    const real = [...combineSources(kind, rows.filter((r) => r.seeded !== true) as StoredPoint[])].map(([bucketStart, values]) => ({ bucketStart, values }));
    // Without a sample at today's level yet, it joins its row now, at the bucket under way.
    const under = resolution === "hour" ? 3_600 : DAY;
    return activeFrom(real, metric, current) ?? { bucketStart: Math.floor(now / under) * under, values: {} };
  };
  const [h, d] = await Promise.all([from("hour"), from("day")]);
  return { hour: h, day: d, covers: true };
}

/** The values a scope joins at: the joined sample's, or null when there is none or it is still to be stored. */
const joinValues = (j: Join): Values | undefined => [j.hour?.values, j.day?.values].find((v) => v !== undefined && Object.keys(v).length > 0);

/** A Hub asset joins on what it lent out, or on what it holds while nothing is borrowed. */
const hubJoinOf = (ctx: MutationCtx, a: Doc<"hubAssets">, now: number) =>
  BigInt(a.owed) > 0n ? joinOf(ctx, "hubAsset", hubAssetKey(a), "owed", BigInt(a.owed), now) : joinOf(ctx, "hubAsset", hubAssetKey(a), "added", BigInt(a.added), now);

/**
 * Where scopes without a stored real sample stop: the Hub assets' first real hourly sample (every sampled scope is read
 * at the same block, and a Hub asset is listed before anything that uses it), else their first real day, else the
 * series import's cursor, else now.
 */
async function chainCutoff(ctx: MutationCtx, chainId: number, all: readonly Target[], now: number): Promise<number> {
  const hubs = all.filter((t) => t.kind === "hubAsset");
  for (const resolution of ["hour", "day"] as const) {
    const firsts = (await Promise.all(hubs.map((t) => firstReal(ctx, t.kind, t.scopeKey, resolution)))).flatMap((f) => (f ? [f.bucketStart] : []));
    if (firsts.length > 0) return Math.min(now, ...firsts);
  }
  const checkpoint = await ctx.db.query("ingestCheckpoints").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique();
  return checkpoint && checkpoint.seriesThroughTime >= 0 ? Math.min(now, checkpoint.seriesThroughTime) : now;
}

/**
 * Whether a pool's pre-listing history is imported: that import writes `history` rows before the listing, which would
 * merge with made-up rows of the same hours. A Uniswap v4 pool has no such import.
 */
async function poolHistoryImported(ctx: MutationCtx, t: Extract<Target, { kind: "pool" }>): Promise<boolean> {
  const keys = [...new Set([poolAddressOfKey(t.market.pool), t.market.pool.toLowerCase()])];
  const rows = (
    await Promise.all(keys.map((pool) => ctx.db.query("poolBackfills").withIndex("by_pool", (q) => q.eq("chainId", t.market.chainId).eq("pool", pool)).unique()))
  ).filter((r) => r !== null);
  if (rows.some((r) => BigInt(r.throughBlock) + 1n < BigInt(r.listedBlock))) return false;
  return rows.length > 0 || t.integration === "uniswap-v4";
}

/** The buckets one scope gets: none when its real samples already cover the window, or for a pool without real fees. */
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
      // The slice walks with its Hub asset, joined where the Hub asset joins.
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
      // A pool joins its real swaps only: without them its fee APR is 0, and its price would be made up too.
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

/**
 * Inserts the buckets no stored row holds yet and, when `covers`, writes over the scope's own live rows of the others,
 * each keeping its real values; returns how many it wrote and the bound of their starts.
 */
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
  return { written, until };
}

interface BatchResult {
  /** True once every scope of the chain is marked. */
  readonly done: boolean;
  /** True when the chain was already done: nothing was written. */
  readonly alreadyDone: boolean;
  /** Scopes written, and scopes marked with nothing to write. */
  readonly seeded: number;
  readonly skipped: number;
  /** `series` rows written. */
  readonly rows: number;
  /** Scopes of the chain still unmarked. */
  readonly pending: number;
}

/** Seeds whole scopes in order until the next one would pass `MAX_WRITES` writes (see the file comment). */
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
      // The first call fixes the run's clock and the chain's cutoff for every later call.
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

/** Calls `seedBatch` until the chain is done, or until a call seeds nothing more (a `kinds` run leaves the rest). */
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

/** Deletes the made-up rows of whole scopes (or puts the real sample they cover back), at most `MAX_WRITES` a call, and their marks; the chain's mark last. */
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
      deleted += rowsToClear.length;
    }
    const chain = marks.find((m) => m.key === CHAIN_MARK);
    if (chain) await ctx.db.delete(chain._id);
    return { deleted, done: true };
  },
});

/** Calls `removeBatch` until every made-up row and mark of the chain is gone. */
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
