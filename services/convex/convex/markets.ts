// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

import { loadDetailWorld } from "./detailWorld.ts";
import { v } from "convex/values";
import { bpsToPct, rayToAprPct, rayToApyPct, usd } from "@avana/services-common/views";
import { query, type QueryCtx } from "./_generated/server";
import { type RangeId, type StoredPoint, type Values, combineSources, daySeries, filledBuckets, firstBucket, quickStats, seededJoinDay, valueAt } from "./lib/charts.ts";
import { feedRow, type IngestedLog, type Pricing } from "./lib/activity.ts";
import { explorerLinks } from "./lib/explorer.ts";
import { storedWalletOfProxy, txWalletOfProxy } from "./lib/proxyWallets.ts";
import { chainMarketKey, marketKey as poolKey, poolSeriesKey } from "./lib/format.ts";
import { type HubAssetRow, type HubAssetSpokeRow } from "@avana/services-common/views";
import { drawCapUnits, hubAssetKey, lendSnapshot, assetSnapshot, poolSnapshot } from "./lib/pages.ts";
import type { DaySeries, DetailTxRow, MarketSnapshotRow, PageScope, Visual } from "./lib/uiTypes.ts";
import { lendTotals } from "./lib/hubViews.ts";
import { type World, bySlug, contentOf, pairVisuals, lendKey, chainOfScopeKey, hubLabelOf, loadValues, loadWorld, loadWorldOf, priceAsset, reserveKey, scopePoints, seriesNow, sliceOf, snapshotRows, symbolOf } from "./model.ts";
import type { HubAssetDoc, MarketDoc, SpokeReserveDoc } from "./model.ts";
import { pairBands } from "./holders.ts";

const scopeArg = v.union(v.literal("asset"), v.literal("pool"), v.literal("lend"));
const rangeArg = v.union(v.literal("1D"), v.literal("1W"), v.literal("1M"), v.literal("3M"), v.literal("1Y"), v.literal("ALL"));
const nowSeconds = () => Math.floor(Date.now() / 1000);

/** A list row with its rates at 4 decimals of a percent and its USD totals of $10,000 or more at whole dollars, below what the list pages show. */
export function listRow<T extends object>(row: T): T {
  const out = { ...row } as Record<string, unknown>;
  for (const [k, x] of Object.entries(out)) {
    if (typeof x !== "number" || !Number.isFinite(x)) continue;
    if (k.endsWith("Pct")) out[k] = Math.round(x * 1e4) / 1e4;
    else if (k.endsWith("Usd") && !/price/i.test(k) && Math.abs(x) >= 10_000) out[k] = Math.round(x);
  }
  delete out.visuals;
  return out as T;
}

export function listVisuals(w: World): { slug: string; scope: PageScope; visuals: Visual[] }[] {
  const out: { slug: string; scope: PageScope; visuals: Visual[] }[] = [];
  for (const a of w.hubAssets) {
    const visuals = contentOf(w, "lend", a.chainId, lendKey(a))?.visuals;
    if (visuals) out.push({ slug: a.slug, scope: "lend", visuals: [...visuals] });
  }
  for (const r of w.reserves) {
    const visuals = contentOf(w, "asset", r.chainId, reserveKey(r))?.visuals;
    if (visuals) out.push({ slug: r.slug, scope: "asset", visuals: [...visuals] });
  }
  for (const m of w.markets) {
    const visuals = contentOf(w, "pool", m.chainId, poolKey(m))?.visuals ?? pairVisuals(w, m);
    if (visuals) out.push({ slug: m.slug, scope: "pool", visuals: [...visuals] });
  }
  return out;
}

export const listMarketVisuals = query({ args: {}, handler: async (ctx) => listVisuals(await loadValues(ctx)) });

export const readMarketSnapshots = async (ctx: QueryCtx) => (await snapshotRows(ctx, await loadWorld(ctx, { visuals: false }), nowSeconds())).map(listRow);

export const listMarketSnapshots = query({ args: {}, handler: (ctx) => readMarketSnapshots(ctx) });

export const listBorrowMarketSnapshots = query({
  args: {},
  handler: async (ctx) => (await snapshotRows(ctx, await loadWorld(ctx, { visuals: false }), nowSeconds())).filter((r) => r.scope === "pool" || r.scope === "asset").map(listRow),
});

export const listLendMarketSnapshots = query({ args: {}, handler: async (ctx) => (await snapshotRows(ctx, await loadWorld(ctx, { visuals: false }), nowSeconds(), "lend")).map(listRow) });

export const getLendTotals = query({
  args: { chainId: v.optional(v.number()) },
  handler: async (ctx, { chainId }) => {
    const w = await loadWorldOf(ctx, chainId === undefined ? {} : { chainId });
    const keep = <T extends { chainId: number }>(x: T) => chainId === undefined || x.chainId === chainId;
    return lendTotals(w.hubs.filter(keep), w.hubAssets.filter(keep), (h) => hubLabelOf(w, h.chainId, h.hub), (c, t) => symbolOf(w, c, t));
  },
});

export async function readMarketSnapshot(ctx: QueryCtx, w: World, scope: PageScope, slug: string): Promise<MarketSnapshotRow | null> {
  return (await snapshotRows(ctx, w, nowSeconds(), scope, slug))[0] ?? null;
}

export const getMarketSnapshot = query({
  args: { scope: scopeArg, slug: v.string() },
  handler: async (ctx, { scope, slug }) => readMarketSnapshot(ctx, await loadDetailWorld(ctx, scope, slug), scope, slug),
});

async function days(ctx: QueryCtx, kind: "hubAsset" | "hubAssetSpoke" | "market" | "pool", key: string): Promise<Map<number, Values>> {
  const stored = await scopePoints(ctx, kind, key, "day");
  const byDay = combineSources(kind, stored);
  const join = kind === "pool" ? null : seededJoinDay(stored);
  if (join !== null) {
    const dayHours = (await ctx.db
      .query("series")
      .withIndex("by_scope", (q) => q.eq("scopeKind", kind).eq("scopeKey", key).eq("resolution", "hour").gte("bucketStart", join).lt("bucketStart", join + 86_400))
      .collect()) as StoredPoint[];
    const values = firstBucket(combineSources(kind, dayHours));
    if (values) byDay.set(join, values);
  }
  const filled = filledBuckets(kind, byDay, 0, await seriesNow(ctx, chainOfScopeKey(key)), "day");
  return new Map(filled.map((d) => [d.t, d.values]));
}

const list = (m: Map<number, Values>) => [...m.entries()].map(([t, values]) => ({ t, values }));

async function hourBuckets(ctx: QueryCtx, kind: "hubAsset" | "hubAssetSpoke" | "market" | "pool", key: string, now: number): Promise<{ t: number; values: Values }[]> {
  const from = Math.floor(now / 3600) * 3600 - 23 * 3600;
  const stored = await scopePoints(ctx, kind, key, "hour", from - 48 * 3600);
  return filledBuckets(kind, combineSources(kind, stored), from, now, "hour");
}

export function spokeLineJoin(a: HubAssetRow, slice: { readonly drawCap: string }, hub: ReadonlyMap<number, Values>): (t: number, values: Values) => Values {
  return (t, values) => {
    const h = hub.get(t);
    return { ...values, drawCap: values.drawCap ?? slice.drawCap, priceUsd8: h?.priceUsd8 ?? a.priceUsd8, liquidity: h?.liquidity ?? a.liquidity };
  };
}

/** A Spoke's line metrics on joined buckets: its draw cap in USD, and its owed share of that cap in percent. */
export function spokeLineMetric(metric: "drawCap" | "utilization", decimals: number): (x: Values) => number {
  return (x) => {
    const cap = drawCapUnits(x, x.liquidity, decimals);
    if (metric === "drawCap") return usdOf(cap.toString(), decimals, x.priceUsd8);
    return cap > 0n ? Math.min(100, Number((BigInt(x.owed ?? "0") * 1_000_000n) / cap) / 10_000) : 0;
  };
}

export async function spokeLineSeries(
  ctx: QueryCtx,
  a: HubAssetRow,
  slice: HubAssetSpokeRow,
  metric: "drawCap" | "utilization",
  id: string,
  label: string,
  range: RangeId,
  live: number,
): Promise<DaySeries> {
  const now = await seriesNow(ctx, a.chainId);
  const sliceKey = `${hubAssetKey(a)}:${slice.spoke}`;
  const value = spokeLineMetric(metric, a.decimals);
  if (range === "1D" || range === "ALL") {
    const hubHours = new Map((await hourBuckets(ctx, "hubAsset", hubAssetKey(a), now)).map((d) => [d.t, d.values]));
    const intraday = await intradaySeries(ctx, "hubAssetSpoke", sliceKey, id, label, now, value, live, spokeLineJoin(a, slice, hubHours));
    if (range === "1D") return intraday;
    const daily = await spokeLineDays(ctx, a, slice, id, label, value, range, now, live);
    return { ...daily, intradayPoints: intraday.points };
  }
  return spokeLineDays(ctx, a, slice, id, label, value, range, now, live);
}

async function spokeLineDays(ctx: QueryCtx, a: HubAssetRow, slice: HubAssetSpokeRow, id: string, label: string, value: (x: Values) => number, range: RangeId, now: number, live: number): Promise<DaySeries> {
  const [hub, sliceDays] = await Promise.all([days(ctx, "hubAsset", hubAssetKey(a)), days(ctx, "hubAssetSpoke", `${hubAssetKey(a)}:${slice.spoke}`)]);
  const join = spokeLineJoin(a, slice, hub);
  return daySeries(id, label, list(sliceDays).map(({ t, values }) => ({ t, values: join(t, values) })), value, range, now, live);
}

async function intradaySeries(
  ctx: QueryCtx,
  kind: "hubAsset" | "hubAssetSpoke" | "market" | "pool",
  key: string,
  id: string,
  label: string,
  now: number,
  metric: (values: Values) => number,
  live: number | null,
  join?: (t: number, values: Values) => Values,
): Promise<DaySeries> {
  const points = (await hourBuckets(ctx, kind, key, now))
    .filter(({ t }) => live === null || t < now)
    .map(({ t, values }) => ({ t: new Date(t * 1000).toISOString(), v: metric(join ? join(t, values) : values) }));
  if (live !== null) points.push({ t: new Date(now * 1000).toISOString(), v: live });
  return { id, label, points };
}

async function snapshot24hAgo(ctx: QueryCtx, w: World, scope: PageScope, slug: string): Promise<MarketSnapshotRow | null> {
  const row = bySlug(w, scope, slug);
  if (!row) return null;
  const at = (await seriesNow(ctx, row.chainId)) - 86_400;
  const hour = async (kind: string, key: string) => valueAt(combineSources(kind as "hubAsset", await scopePoints(ctx, kind, key, "hour", at - 7_200)), at);
  if (scope === "lend") {
    const a = row as HubAssetDoc;
    const past = await hour("hubAsset", hubAssetKey(a));
    return past ? lendSnapshot({ ...a, ...past }, null, "") : null;
  }
  if (scope === "asset") {
    const r = row as SpokeReserveDoc;
    const a = w.assetsByKey.get(hubAssetKey(r));
    const s = sliceOf(w, r);
    if (!a || !s) return null;
    const [pa, ps] = [await hour("hubAsset", hubAssetKey(a)), await hour("hubAssetSpoke", `${hubAssetKey(a)}:${r.spoke}`)];
    return pa && ps ? assetSnapshot(r, { ...s, ...ps }, { ...a, ...pa }, null, "") : null;
  }
  const m = row as MarketDoc;
  const pm = await hour("market", chainMarketKey(m));
  if (!pm) return null;
  const debtUsd = Number(BigInt(pm.debtUsd8 ?? "0")) / 1e8;
  const current = poolSnapshot({ ...m, ...pm }, [], w.reserves, w.assetsByKey, { volumeUsd: 0, feesUsd: 0 }, null);
  const collateral = current.suppliedUsd;
  return { ...current, borrowedUsd: debtUsd, utilizationPct: collateral > 0 ? Math.min(100, (debtUsd / collateral) * 100) : 0 };
}

export const getQuickStats = query({
  args: { scope: scopeArg, slug: v.string() },
  handler: async (ctx, { scope, slug }) => {
    const w = await loadDetailWorld(ctx, scope, slug);
    const current = await readMarketSnapshot(ctx, w, scope, slug);
    if (!current) return null;
    return quickStats(current, await snapshot24hAgo(ctx, w, scope, slug));
  },
});

const usdOf = (units: string | undefined, decimals: number, price: string | undefined) => (units && price ? usd(units, decimals, price) : 0);

/** Hub asset chart metrics, in the units the charts show. */
function hubMetric(metric: string, decimals: number): (v: Values) => number {
  switch (metric) {
    case "supply":
      return (x) => usdOf(x.added, decimals, x.priceUsd8);
    case "borrow":
      return (x) => usdOf(x.owed, decimals, x.priceUsd8);
    case "utilization":
      return (x) => bpsToPct(Number(x.utilizationBps ?? "0"));
    case "price":
      return (x) => Number(BigInt(x.priceUsd8 ?? "0")) / 1e8;
    case "supplyApy":
      return (x) => rayToApyPct(x.supplyRateRay ?? "0");
    default:
      return (x) => rayToAprPct(x.drawnRateRay ?? "0");
  }
}

export async function lendSeries(ctx: QueryCtx, a: HubAssetDoc, metric: "supply" | "borrow" | "utilization" | "apy", range: RangeId, live: number): Promise<DaySeries> {
  const now = await seriesNow(ctx, a.chainId);
  const id = `${a.slug}:hero:${metric}:${range}`;
  const value = hubMetric(metric === "apy" ? "supplyApy" : metric, a.decimals);
  if (range === "1D") return intradaySeries(ctx, "hubAsset", hubAssetKey(a), id, metric, now, value, live);
  const d = await days(ctx, "hubAsset", hubAssetKey(a));
  const daily = daySeries(id, metric, list(d), value, range, now, live);
  if (range !== "ALL") return daily;
  const intraday = await intradaySeries(ctx, "hubAsset", hubAssetKey(a), id, metric, now, value, live);
  return { ...daily, intradayPoints: intraday.points };
}

export const getLendHeroSeries = query({
  args: { slug: v.string(), metric: v.union(v.literal("supply"), v.literal("utilization"), v.literal("apy")), range: rangeArg },
  handler: async (ctx, { slug, metric, range }) => {
    const w = await loadDetailWorld(ctx, "lend", slug);
    const a = w.hubAssets.find((x) => x.slug === slug);
    if (!a) return null;
    const live = lendSnapshot(a, null, "");
    return lendSeries(ctx, a, metric, range, metric === "supply" ? live.suppliedUsd : metric === "utilization" ? live.utilizationPct : live.supplyApyPct);
  },
});

/** The Lend featured cards' sparklines: each Hub asset's supply APY (percent) for every hour of the last 24, oldest first, ending at its chain's series clock. */
export const getLendSparklines = query({
  args: { slugs: v.array(v.string()) },
  handler: async (ctx, { slugs }) => {
    const w = await loadWorldOf(ctx, { slugs });
    const out: { slug: string; points: number[]; timestamps: number[] }[] = [];
    for (const slug of slugs.slice(0, 12)) {
      const a = w.hubAssets.find((x) => x.slug === slug);
      if (!a) continue;
      const now = await seriesNow(ctx, a.chainId);
      const from = Math.floor(now / 3_600) * 3_600 - 23 * 3_600;
      const stored = await scopePoints(ctx, "hubAsset", hubAssetKey(a), "hour", from - 48 * 3_600);
      const apy = hubMetric("supplyApy", a.decimals);
      const series = filledBuckets("hubAsset", combineSources("hubAsset", stored), from, now, "hour");
      out.push({ slug, points: series.map((p) => apy(p.values)), timestamps: series.map((p) => p.t) });
    }
    return out;
  },
});

export const getAssetHeroSeries = query({
  args: { slug: v.string(), metric: v.union(v.literal("price"), v.literal("supply"), v.literal("borrow"), v.literal("utilization"), v.literal("apy")), range: rangeArg },
  handler: async (ctx, { slug, metric, range }) => {
    const w = await loadDetailWorld(ctx, "asset", slug);
    const r = w.reserves.find((x) => x.slug === slug);
    const a = r ? w.assetsByKey.get(hubAssetKey(r)) : undefined;
    const s = r ? sliceOf(w, r) : undefined;
    if (!r || !a || !s) return null;
    const live = assetSnapshot(r, s, a, null, "");
    const hub = await days(ctx, "hubAsset", hubAssetKey(a));
    const id = `${slug}:hero:${metric}:${range}`;
    const now = await seriesNow(ctx, a.chainId);
    if (metric === "borrow") {
      const sliceKey = `${hubAssetKey(a)}:${r.spoke}`;
      const slice = await days(ctx, "hubAssetSpoke", sliceKey);
      const joined = list(slice).map(({ t, values }) => ({ t, values: { ...values, priceUsd8: hub.get(t)?.priceUsd8 ?? a.priceUsd8 } }));
      const daily = daySeries(id, metric, joined, hubMetric("borrow", a.decimals), range, now, live.borrowedUsd);
      if (range !== "ALL") return daily;
      const borrowed = (x: Values) => usdOf(x.owed, a.decimals, x.priceUsd8 ?? a.priceUsd8);
      const intraday = await intradaySeries(ctx, "hubAssetSpoke", sliceKey, id, metric, now, borrowed, live.borrowedUsd);
      return { ...daily, intradayPoints: intraday.points };
    }
    // "supply" is this Spoke's draw cap and "utilization" its owed share of it (the Spoke's own line, never the Hub's deposits), from its slice series joined with the Hub's liquidity and price; the tip is the header's figure.
    if (metric === "supply" || metric === "utilization") {
      return spokeLineSeries(ctx, a, s, metric === "supply" ? "drawCap" : "utilization", id, metric, range, metric === "supply" ? live.suppliedUsd : live.utilizationPct);
    }
    const tip = metric === "price" ? Number(BigInt(a.priceUsd8)) / 1e8 : live.borrowAprPct;
    const value = hubMetric(metric === "apy" ? "borrowApr" : metric, a.decimals);
    const daily = daySeries(id, metric, list(hub), value, range, now, tip);
    if (range !== "ALL") return daily;
    const intraday = await intradaySeries(ctx, "hubAsset", hubAssetKey(a), id, metric, now, value, tip);
    return { ...daily, intradayPoints: intraday.points };
  },
});

export const getPoolHeroSeries = query({
  args: {
    slug: v.string(),
    metric: v.union(v.literal("tvl"), v.literal("borrowed"), v.literal("volume"), v.literal("fees"), v.literal("utilization"), v.literal("apy")),
    range: rangeArg,
  },
  handler: async (ctx, { slug, metric, range }) => {
    const w = await loadDetailWorld(ctx, "pool", slug);
    const m = w.markets.find((x) => x.slug === slug);
    if (!m) return null;
    const id = `${slug}:hero:${metric}:${range}`;
    const live = (await readMarketSnapshot(ctx, w, "pool", slug))!;
    const now = await seriesNow(ctx, m.chainId);
    if (metric === "volume" || metric === "fees") {
      const key = poolSeriesKey(m);
      const idx = m.tokens.findIndex((t) => priceAsset(w, m.chainId, t, m.hub) !== undefined);
      const asset = idx >= 0 ? priceAsset(w, m.chainId, m.tokens[idx]!, m.hub) : undefined;
      const fn = (x: Values) => (asset ? usdOf(x[`${metric === "volume" ? "volume" : "fees"}${idx}`], asset.decimals, asset.priceUsd8) : 0);
      if (range === "1D") return intradaySeries(ctx, "pool", key, id, metric, now, fn, null);
      return daySeries(id, metric, list(await days(ctx, "pool", key)), fn, range, now, null);
    }
    const usd8 = (x: string | undefined) => Number(BigInt(x ?? "0")) / 1e8;
    const fn =
      metric === "tvl"
        ? (x: Values) => usd8(x.suppliedUsd8)
        : metric === "borrowed"
          ? (x: Values) => usd8(x.debtUsd8)
          : metric === "utilization"
            ? (x: Values) => (usd8(x.suppliedUsd8) > 0 ? Math.min(100, (usd8(x.debtUsd8) / usd8(x.suppliedUsd8)) * 100) : 0)
            : () => 0;
    const tip = metric === "tvl" ? live.suppliedUsd : metric === "borrowed" ? live.borrowedUsd : metric === "utilization" ? live.utilizationPct : 0;
    const key = chainMarketKey(m);
    if (range === "1D") return intradaySeries(ctx, "market", key, id, metric, now, fn, tip);
    const daily = daySeries(id, metric, list(await days(ctx, "market", key)), fn, range, now, tip);
    if (range !== "ALL") return daily;
    const intraday = await intradaySeries(ctx, "market", key, id, metric, now, fn, tip);
    return { ...daily, intradayPoints: intraday.points };
  },
});

async function supplyBorrow(ctx: QueryCtx, w: World, scope: "lend" | "asset", slug: string) {
  const make = (s: DaySeries, label: string) => ({ ...s, id: `${slug}:sb:${label.toLowerCase()}`, label });
  if (scope === "lend") {
    const a = w.hubAssets.find((x) => x.slug === slug);
    if (!a) return null;
    const live = lendSnapshot(a, null, "");
    return {
      supplied: make(await lendSeries(ctx, a, "supply", "1Y", live.suppliedUsd), "Supplied"),
      borrowed: make(await lendSeries(ctx, a, "borrow", "1Y", live.borrowedUsd), "Borrowed"),
      utilization: make(await lendSeries(ctx, a, "utilization", "1Y", live.utilizationPct), "Utilization"),
    };
  }
  const r = w.reserves.find((x) => x.slug === slug);
  const a = r ? w.assetsByKey.get(hubAssetKey(r)) : undefined;
  const s = r ? sliceOf(w, r) : undefined;
  if (!r || !a || !s) return null;
  const live = assetSnapshot(r, s, a, null, "");
  const hub = await days(ctx, "hubAsset", hubAssetKey(a));
  const slice = await days(ctx, "hubAssetSpoke", `${hubAssetKey(a)}:${r.spoke}`);
  const now = await seriesNow(ctx, a.chainId);
  const sliceJoined = list(slice).map(({ t, values }) => ({ t, values: { ...values, priceUsd8: hub.get(t)?.priceUsd8 ?? a.priceUsd8 } }));
  const line = spokeLineJoin(a, s, hub);
  const lineDays = list(slice).map(({ t, values }) => ({ t, values: line(t, values) }));
  return {
    supplied: make(daySeries("", "", lineDays, spokeLineMetric("drawCap", a.decimals), "1Y", now, live.suppliedUsd), "Supplied"),
    borrowed: make(daySeries("", "", sliceJoined, hubMetric("borrow", a.decimals), "1Y", now, live.borrowedUsd), "Borrowed"),
    utilization: make(daySeries("", "", lineDays, spokeLineMetric("utilization", a.decimals), "1Y", now, live.utilizationPct), "Utilization"),
  };
}

export const getSupplyBorrow = query({ args: { slug: v.string() }, handler: async (ctx, { slug }) => supplyBorrow(ctx, await loadDetailWorld(ctx, "asset", slug), "asset", slug) });
export const getLendSupplyBorrow = query({ args: { slug: v.string() }, handler: async (ctx, { slug }) => supplyBorrow(ctx, await loadDetailWorld(ctx, "lend", slug), "lend", slug) });
export { supplyBorrow as readSupplyBorrow };

export function pricing(w: World, log: IngestedLog, token: "asset" | "collateral"): Pricing | null {
  if (token === "collateral") {
    const m = w.markets.find((x) => chainMarketKey(x) === log.marketKey);
    return m ? { symbol: m.symbol, decimals: m.vaultDecimals, priceUsd8: BigInt(m.acceptedPrice) } : null;
  }
  let assetKey = log.hubAssetKey;
  if (!assetKey && log.marketKey) {
    const m = w.markets.find((x) => chainMarketKey(x) === log.marketKey);
    // `LiquidationModule.Liquidated` names its `debtReserveId`, `AaveAdapter.Borrowed` and `Repaid` their `reserveId`.
    const reserveId = String(log.args.debtReserveId ?? log.args.reserveId ?? "");
    const r = m ? w.reserves.find((x) => x.chainId === m.chainId && x.spoke === m.spoke && x.reserveId === reserveId) : undefined;
    if (r) assetKey = hubAssetKey(r);
  }
  const a = assetKey ? w.assetsByKey.get(assetKey) : undefined;
  return a ? { symbol: symbolOf(w, a.chainId, a.underlying), decimals: a.decimals, priceUsd8: BigInt(a.priceUsd8) } : null;
}

/** At most this many rows a call (the pages ask for 12 or 25): a call reads 4 logs per row it can show, never 400. */
const MAX_FEED_ROWS = 50;

export interface TransactionsPage {
  readonly rows: DetailTxRow[];
  readonly next: string | null;
}

async function* newestFirst<T extends { at: number; _creationTime: number }>(streams: readonly AsyncIterable<T>[]): AsyncGenerator<T> {
  const readers = streams.map((stream) => stream[Symbol.asyncIterator]());
  const heads = await Promise.all(readers.map((reader) => reader.next()));
  for (;;) {
    let newest = -1;
    for (const [i, head] of heads.entries()) {
      if (head.done) continue;
      const best = newest < 0 ? null : (heads[newest]!.value as T);
      if (!best || head.value.at > best.at || (head.value.at === best.at && head.value._creationTime > best._creationTime)) newest = i;
    }
    if (newest < 0) return;
    yield heads[newest]!.value as T;
    heads[newest] = await readers[newest]!.next();
  }
}

/** A page reads at most 4 logs per row it may show and says where it stopped, so a market whose logs the page does not show never reads its whole history in one call. */
export async function readTransactionsPage(
  ctx: QueryCtx,
  w: World,
  scope: PageScope,
  slug: string,
  { after, limit = 12 }: { after?: string; limit?: number } = {},
): Promise<TransactionsPage> {
  const row = bySlug(w, scope, slug);
  if (!row) return { rows: [], next: null };
  const take = Math.min(Math.max(Math.floor(limit), 1), MAX_FEED_ROWS);
  const index = scope === "lend" ? "by_hub_asset" : scope === "asset" ? "by_spoke_reserve" : "by_market";
  const field = scope === "lend" ? "hubAssetKey" : scope === "asset" ? "spokeReserveKey" : "marketKey";
  const bands = scope === "pool" ? await pairBands(ctx, row as MarketDoc) : [];
  const keys =
    scope === "lend"
      ? [hubAssetKey(row as HubAssetDoc)]
      : scope === "asset"
        ? [`${row.chainId}:${reserveKey(row as SpokeReserveDoc)}`]
        : bands.map((band) => chainMarketKey(band as MarketDoc));
  const cursor = after ? await ctx.db.query("ingestedLogs").withIndex("by_key", (q) => q.eq("key", after)).unique() : null;
  if (after && (!cursor || !keys.includes(String((cursor as unknown as Record<string, unknown>)[field])))) return { rows: [], next: null };
  const logs = newestFirst(
    keys.map((key) =>
      ctx.db
        .query("ingestedLogs")
        .withIndex(index as "by_market", (q) => (cursor ? q.eq(field as "marketKey", key).lte("at", cursor.at) : q.eq(field as "marketKey", key)))
        .order("desc"),
    ),
  );
  const links = explorerLinks((await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", row.chainId)).unique())?.explorerUrl);
  const proxyWallets = new Map<string, string | null>();
  const walletOf = async (log: { wallet?: string; args?: unknown; kind: string; txHash: string }): Promise<string | undefined> => {
    const args = log.args as Record<string, unknown> | undefined;
    if (log.wallet || typeof args?.user !== "string" || !log.kind.startsWith("AaveSpoke.")) return log.wallet;
    const proxy = args.user.toLowerCase();
    const memo = `${proxy}:${log.txHash}`;
    if (!proxyWallets.has(memo)) proxyWallets.set(memo, (await storedWalletOfProxy(ctx, row.chainId, proxy)) ?? (await txWalletOfProxy(ctx, row.chainId, log.txHash, proxy)));
    return proxyWallets.get(memo) ?? undefined;
  };
  const listed = new Set(w.markets.map((m) => m.slug));
  const world = { ...w, markets: [...w.markets, ...bands.filter((band) => !listed.has(band.slug))] } as World;
  const priced = (l: IngestedLog, t: "asset" | "collateral") => pricing(world, l, t);
  const out: DetailTxRow[] = [];
  let read = 0;
  for await (const stored of logs) {
    if (cursor && stored.at === cursor.at && stored._creationTime >= cursor._creationTime) continue;
    read += 1;
    if (feedRow(stored as unknown as IngestedLog, scope, priced)) {
      const wallet = await walletOf(stored);
      const log = wallet === stored.wallet ? stored : { ...stored, wallet };
      const r = feedRow(log as unknown as IngestedLog, scope, priced);
      const href = links?.tx(log.txHash);
      if (r) out.push({ ...r, txHash: log.txHash, ...(href ? { href } : {}) });
    }
    if (out.length >= take || read >= take * 4) return { rows: out, next: stored.key };
  }
  return { rows: out, next: null };
}

export async function readRecentTransactions(ctx: QueryCtx, w: World, scope: PageScope, slug: string, limit = 12): Promise<DetailTxRow[]> {
  return (await readTransactionsPage(ctx, w, scope, slug, { limit })).rows;
}

export const getRecentTransactions = query({
  args: { scope: scopeArg, slug: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, { scope, slug, limit }) => readRecentTransactions(ctx, await loadDetailWorld(ctx, scope, slug), scope, slug, limit),
});

export const getTransactionsPage = query({
  args: { scope: scopeArg, slug: v.string(), after: v.optional(v.string()), limit: v.optional(v.number()) },
  handler: async (ctx, { scope, slug, after, limit }) =>
    readTransactionsPage(ctx, await loadDetailWorld(ctx, scope, slug), scope, slug, { ...(after ? { after } : {}), ...(limit !== undefined ? { limit } : {}) }),
});

