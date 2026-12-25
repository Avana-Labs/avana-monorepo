// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

import type { HubAssetRow, HubAssetSpokeRow, HubRow, MarketReserveDebtRow, MarketRow, SpokeReserveRow } from "@avana/services-common/views";
import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { combineSources, sumOver, type StoredPoint, type Values } from "./lib/charts.ts";
import { hubLabel, marketKey, poolSeriesKey } from "./lib/format.ts";
import { feeTierOfMarketName, marketPath, networkSegment, pairSegment, spokeSegment, withFeeTierWhereShared } from "./lib/marketPaths.ts";
import { once, sharesReads } from "./lib/shareReads.ts";
import { type PoolPricing, lpFeeAprPct } from "./lib/windows.ts";
import { hubAssetKey, lendSnapshot, assetSnapshot, poolSnapshot } from "./lib/pages.ts";
import type { MarketSnapshotRow, PageContent, PageScope, Visual } from "./lib/uiTypes.ts";

export type ContentScope = Doc<"marketContent">["scope"];

type Stored<Row> = Row & { readonly slug: string; readonly updatedAt: number };
export type HubAssetDoc = Stored<HubAssetRow>;
export type SpokeReserveDoc = Stored<SpokeReserveRow>;
export type MarketDoc = Stored<MarketRow>;
export type HubDoc = Stored<HubRow>;

export interface World {
  readonly hubs: HubDoc[];
  readonly hubAssets: HubAssetDoc[];
  readonly slices: (HubAssetSpokeRow & { updatedAt: number })[];
  readonly reserves: SpokeReserveDoc[];
  readonly markets: MarketDoc[];
  readonly debts: MarketReserveDebtRow[];
  readonly content: Doc<"marketContent">[];
  readonly assetsByKey: Map<string, HubAssetDoc>;
  readonly hubsByKey: Map<string, HubDoc>;
}

export const asRows = {
  hubs: (d: Doc<"hubs">[]) => d as unknown as HubDoc[],
  hubAssets: (d: Doc<"hubAssets">[]) => d as unknown as HubAssetDoc[],
  slices: (d: Doc<"hubAssetSpokes">[]) => d as unknown as (HubAssetSpokeRow & { updatedAt: number })[],
  reserves: (d: Doc<"spokeReserves">[]) => d as unknown as SpokeReserveDoc[],
  markets: (d: Doc<"markets">[]) => d as unknown as MarketDoc[],
  debts: (d: Doc<"marketReserveDebt">[]) => d as unknown as MarketReserveDebtRow[],
};

export function withVisuals(content: Doc<"marketContent">[], visuals: Doc<"marketVisuals">[]): Doc<"marketContent">[] {
  const byKey = new Map(visuals.map((r) => [`${r.scope}:${r.chainId}:${r.key}`, r.visuals]));
  return content.map((c) => {
    const v = byKey.get(`${c.scope}:${c.chainId}:${c.key}`);
    return v ? { ...c, visuals: v } : c;
  });
}

export function checkedRows<R extends { chainId: number; updatedAt: number; timestamp?: number; priceStaleSince?: number }>(rows: R[], samples: readonly { chainId: number; updatedAt: number; blockTime?: number }[]): R[] {
  const byChain = new Map(samples.map((g) => [g.chainId, g]));
  return rows.map((row) => {
    const sample = byChain.get(row.chainId);
    if (!sample || sample.updatedAt <= row.updatedAt || row.priceStaleSince !== undefined) return row;
    return { ...row, updatedAt: sample.updatedAt, ...(row.timestamp !== undefined && sample.blockTime !== undefined ? { timestamp: sample.blockTime } : {}) };
  });
}

/** `visuals: false` for the lists, which drop every row's visuals (markets.ts `listRow`). */
export async function loadWorld(ctx: QueryCtx, { visuals = true }: { visuals?: boolean } = {}): Promise<World> {
  const [w, samples] = await Promise.all([visuals || sharesReads(ctx) ? loadValues(ctx) : readWorld(ctx, false), once(ctx, "samples", () => ctx.db.query("chainGas").collect())]);
  const hubAssets = checkedRows(w.hubAssets, samples);
  return { ...w, hubAssets, markets: checkedRows(w.markets, samples), assetsByKey: new Map(hubAssets.map((a) => [hubAssetKey(a), a])) };
}

export const EMPTY_WORLD: World = {
  hubs: [], hubAssets: [], slices: [], reserves: [], markets: [], debts: [], content: [], assetsByKey: new Map(), hubsByKey: new Map(),
};

/** Names of one query looked up before it counts as unknown. */
const MAX_NAMED = 50;

async function isPage(ctx: QueryCtx, slug: string): Promise<boolean> {
  return (
    (await ctx.db.query("markets").withIndex("by_slug", (q) => q.eq("slug", slug)).first()) !== null ||
    (await ctx.db.query("spokeReserves").withIndex("by_slug", (q) => q.eq("slug", slug)).first()) !== null ||
    (await ctx.db.query("hubAssets").withIndex("by_slug", (q) => q.eq("slug", slug)).first()) !== null
  );
}

/** `loadWorld` for a query that names a page or a chain: a name nothing has opens an empty world. Anyone may call these queries, and each made-up name is a new one to Convex's cache, so it must not read every table. */
export async function loadWorldOf(ctx: QueryCtx, named: { slugs?: readonly string[]; chainId?: number }): Promise<World> {
  if (named.chainId !== undefined && !(await allDeployments(ctx)).some((d) => d.chainId === named.chainId)) return EMPTY_WORLD;
  if (named.slugs) {
    let known = false;
    for (const slug of named.slugs.slice(0, MAX_NAMED)) if ((known = await isPage(ctx, slug))) break;
    if (!known) return EMPTY_WORLD;
  }
  return loadWorld(ctx);
}

export function loadValues(ctx: QueryCtx): Promise<World> {
  return once(ctx, "world", () => readWorld(ctx));
}

export const allDeployments = (ctx: QueryCtx) => once(ctx, "deployments", () => ctx.db.query("deployments").collect());

/** Hubs, Hub assets, Spoke reserves and markets, with the token names when `tokens`: what prices a pool and names its tokens. */
export async function loadMarkets(ctx: QueryCtx, { tokens, spokes = false }: { tokens: boolean; spokes?: boolean }): Promise<World> {
  const [hubs, hubAssets, reserves, markets, tokenContent, spokeContent] = await Promise.all([
    ctx.db.query("hubs").collect(),
    ctx.db.query("hubAssets").collect(),
    ctx.db.query("spokeReserves").collect(),
    ctx.db.query("markets").collect(),
    tokens ? ctx.db.query("marketContent").withIndex("by_key", (q) => q.eq("scope", "token")).collect() : [],
    spokes ? ctx.db.query("marketContent").withIndex("by_key", (q) => q.eq("scope", "spoke")).collect() : [],
  ]);
  const content = spokeContent.length ? [...tokenContent, ...spokeContent] : tokenContent;
  const assets = asRows.hubAssets(hubAssets);
  const hubRows = asRows.hubs(hubs);
  return {
    ...EMPTY_WORLD,
    hubs: hubRows,
    hubAssets: assets,
    reserves: asRows.reserves(reserves),
    markets: asRows.markets(markets),
    content,
    assetsByKey: new Map(assets.map((a) => [hubAssetKey(a), a])),
    hubsByKey: new Map(hubRows.map((h) => [`${h.chainId}:${h.hub}`, h])),
  };
}

async function readWorld(ctx: QueryCtx, visuals = true): Promise<World> {
  const [hubs, hubAssets, slices, reserves, markets, debts, contentRows, visualRows] = await Promise.all([
    ctx.db.query("hubs").collect(),
    ctx.db.query("hubAssets").collect(),
    ctx.db.query("hubAssetSpokes").collect(),
    ctx.db.query("spokeReserves").collect(),
    ctx.db.query("markets").collect(),
    ctx.db.query("marketReserveDebt").collect(),
    ctx.db.query("marketContent").collect(),
    visuals ? ctx.db.query("marketVisuals").collect() : [],
  ]);
  const content = withVisuals(contentRows, visualRows);
  const assets = asRows.hubAssets(hubAssets);
  const hubRows = asRows.hubs(hubs);
  return {
    hubs: hubRows,
    hubAssets: assets,
    slices: asRows.slices(slices),
    reserves: asRows.reserves(reserves),
    markets: asRows.markets(markets),
    debts: asRows.debts(debts),
    content,
    assetsByKey: new Map(assets.map((a) => [hubAssetKey(a), a])),
    hubsByKey: new Map(hubRows.map((h) => [`${h.chainId}:${h.hub}`, h])),
  };
}

export function hubLabelOf(w: World, chainId: number, hub: string): string {
  const listed = contentOf(w, "hub", chainId, hub)?.name;
  if (listed) return listed;
  const label = hubLabel(w.hubsByKey.get(`${chainId}:${hub}`)?.label, hub);
  if (label === "avanaEthereum") return "Avana Ethereum Hub";
  if (label === "avanaBase") return "Avana Base Hub";
  return /^(stable|correlated|volatile|growth|exotic)$/.test(label) ? label[0]!.toUpperCase() + label.slice(1) : label;
}

/** A token on several Hubs has one price per Lend Spoke oracle; this picks one deterministically for figures that are not tied to a Hub (pool volume, the price list). */
export function priceAsset(w: World, chainId: number, token: string, preferHub?: string): HubAssetDoc | undefined {
  const all = w.hubAssets.filter((a) => a.chainId === chainId && a.underlying === token);
  const tier = (a: HubAssetDoc) => w.hubsByKey.get(`${chainId}:${a.hub}`)?.tier || Number.MAX_SAFE_INTEGER;
  return all.find((a) => a.hub === preferHub) ?? [...all].sort((x, y) => tier(x) - tier(y) || x.hub.localeCompare(y.hub))[0];
}

export function contentOf(w: World, scope: ContentScope, chainId: number, key: string): PageContent | null {
  const c = w.content.find((c) => c.scope === scope && c.chainId === chainId && c.key === key);
  return c ? { ...c, stats: c.stats ?? [], history: c.history ?? [], faqs: c.faqs ?? [] } : null;
}

export function symbolOf(w: World, chainId: number, token: string): string {
  return contentOf(w, "token", chainId, token)?.symbol ?? `${token.slice(0, 6)}…`;
}

export const reserveKey = (r: { chainId: number; spoke: string; reserveId: string }) => `${r.spoke}:${r.reserveId}`;
export const lendKey = (a: { hub: string; assetId: string }) => `${a.hub}:${a.assetId}`;

export function sliceOf(w: World, r: SpokeReserveRow): (HubAssetSpokeRow & { updatedAt: number }) | undefined {
  return w.slices.find((s) => s.chainId === r.chainId && s.hub === r.hub && s.assetId === r.assetId && s.spoke === r.spoke);
}

/** USD prices and decimals of the two pool tokens, each from its own oracle. */
export function poolPricing(w: World, m: MarketDoc): PoolPricing | null {
  const price = (i: number) => Number(priceAsset(w, m.chainId, m.tokens[i]!, m.hub)?.priceUsd8 ?? m.tokenPricesUsd8?.[i] ?? 0) / 1e8;
  const price0 = price(0);
  const price1 = price(1);
  if (price0 <= 0 || price1 <= 0) return null;
  return { decimals: [m.tokenDecimals[0] ?? 18, m.tokenDecimals[1] ?? 18], priceUsd: [price0, price1] };
}

export function lastPoolState(buckets: ReadonlyMap<number, Values>): { sqrtPriceX96: string; liquidity: string } | null {
  let best: number | undefined;
  for (const [t, v] of buckets) if (v.sqrtPriceX96 !== undefined && (best === undefined || t > best)) best = t;
  const v = best === undefined ? undefined : buckets.get(best);
  return v?.sqrtPriceX96 ? { sqrtPriceX96: v.sqrtPriceX96, liquidity: v.liquidity ?? "0" } : null;
}

const poolHourRows = new WeakMap<object, Map<string, Promise<Doc<"poolHours"> | null>>>();

/** A pool's combined hourly buckets from `from` (list metrics only, lib/poolHours.ts), or null while its row is missing or starts later. */
export async function recentPoolHours(ctx: QueryCtx, key: string, from: number): Promise<Map<number, Values> | null> {
  let rows = poolHourRows.get(ctx);
  if (!rows) poolHourRows.set(ctx, (rows = new Map()));
  let read = rows.get(key);
  if (!read) rows.set(key, (read = ctx.db.query("poolHours").withIndex("by_key", (q) => q.eq("scopeKey", key)).unique()));
  const row = await read;
  if (!row || row.from > from) return null;
  return new Map(row.buckets.filter((b) => b.t >= from).map((b) => [b.t, b.values]));
}

export async function poolHoursFrom(ctx: QueryCtx, key: string, from: number): Promise<Map<number, Values>> {
  const recent = await recentPoolHours(ctx, key, from);
  if (recent) return recent;
  const rows = await once(ctx, `pool ${key} ${from}`, () => scopePoints(ctx, "pool", key, "hour", from));
  return combineSources("pool", rows);
}

export async function pool24h(ctx: QueryCtx, w: World, m: MarketDoc, now: number): Promise<{ volumeUsd: number; feesUsd: number; lpFeeAprPct?: number }> {
  const from = Math.floor(now / 3_600) * 3_600 - 24 * 3_600;
  const buckets = await poolHoursFrom(ctx, poolSeriesKey(m), from);
  const pricing = poolPricing(w, m);
  if (!pricing) return { volumeUsd: 0, feesUsd: 0 };
  const volumeSide = priceAsset(w, m.chainId, m.tokens[0]!, m.hub) ? 0 : 1;
  const value = (metric: string, i: 0 | 1) =>
    Number(sumOver(buckets, `${metric}${i}`, from, Number.MAX_SAFE_INTEGER)) / 10 ** pricing.decimals[i] * pricing.priceUsd[i];
  const state = lastPoolState(buckets);
  const recent = [...buckets.entries()].filter(([t]) => t >= from).map(([, v]) => v);
  const lpFeeAprPct = state ? lpFeeAprPct24h(recent, { sqrtPriceX96: state.sqrtPriceX96, tickLower: m.bandLower, tickUpper: m.bandUpper }, pricing) : undefined;
  return { volumeUsd: value("volume", volumeSide), feesUsd: value("fees", 0) + value("fees", 1), ...(lpFeeAprPct === undefined ? {} : { lpFeeAprPct }) };
}

const lpFeeAprPct24h = (buckets: readonly Values[], current: { sqrtPriceX96: string; tickLower: number; tickUpper: number }, p: PoolPricing) => lpFeeAprPct(buckets, 1, current, p);

export function spokeNameOf(w: World, chainId: number, spoke: string): string | undefined {
  return contentOf(w, "spoke", chainId, spoke.toLowerCase())?.name?.trim() || undefined;
}

export function integrationLabel(kind: string | undefined): string | undefined {
  switch (kind) {
    case "uniswap-v2": return "Uniswap v2";
    case "uniswap-v3": return "Uniswap v3";
    case "uniswap-v4": return "Uniswap v4";
    case "slipstream": return "Aerodrome Slipstream";
  }
}

export async function marketVenue(ctx: QueryCtx, m: MarketDoc): Promise<string | undefined> {
  const deployment = await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", m.chainId)).unique();
  return integrationLabel(deployment?.integrations?.find((i) => i.integrationId === m.integrationId)?.kind);
}

export function pairVisuals(w: World, m: MarketDoc): Visual[] | undefined {
  const entries = m.tokens.map((t) => contentOf(w, "token", m.chainId, t.toLowerCase()));
  if (entries.length < 2 || entries.some((c) => !c)) return undefined;
  return entries.map((c) => {
    const symbol = c!.symbol ?? c!.name;
    return { symbol, shortLabel: symbol.slice(0, 4), bgClassName: "bg-muted", textClassName: "text-foreground", ...(c!.iconUrl ? { iconUrl: c!.iconUrl } : {}) };
  });
}

export async function snapshotRows(ctx: QueryCtx, w: World, now: number, only?: PageScope, slug?: string): Promise<MarketSnapshotRow[]> {
  const rows: MarketSnapshotRow[] = [];
  if (!only || only === "lend") {
    for (const a of w.hubAssets) {
      if (slug !== undefined && a.slug !== slug) continue;
      const symbol = symbolOf(w, a.chainId, a.underlying);
      rows.push({ ...lendSnapshot(a, contentOf(w, "lend", a.chainId, lendKey(a)), symbol, hubLabelOf(w, a.chainId, a.hub)), path: marketPath.earn(networkSegment(a.chainId), symbol) });
    }
  }
  if (!only || only === "asset") {
    for (const r of w.reserves) {
      if (slug !== undefined && r.slug !== slug) continue;
      const asset = w.assetsByKey.get(hubAssetKey(r));
      const slice = sliceOf(w, r);
      if (!asset || !slice) continue;
      const symbol = symbolOf(w, r.chainId, r.asset);
      const spoke = spokeSegment(spokeNameOf(w, r.chainId, r.spoke) ?? `spoke-${r.spoke.slice(2, 8).toLowerCase()}`, "borrow");
      rows.push({
        ...assetSnapshot(r, slice, asset, contentOf(w, "asset", r.chainId, reserveKey(r)), symbol, hubLabelOf(w, r.chainId, r.hub)),
        path: marketPath.asset(networkSegment(r.chainId), spoke, symbol),
      });
    }
  }
  const poolTiers = new Map<string, string | undefined>();
  if (!only || only === "pool") {
    const chainNow = new Map<number, number>();
    const integrations = new Map<number, Doc<"deployments">["integrations"]>();
    for (const m of w.markets) {
      if (slug !== undefined && m.slug !== slug) continue;
      if (!chainNow.has(m.chainId)) chainNow.set(m.chainId, Math.max(now, await seriesNow(ctx, m.chainId)));
      if (!integrations.has(m.chainId)) {
        const deployment = (await allDeployments(ctx)).find((d) => d.chainId === m.chainId);
        integrations.set(m.chainId, deployment?.integrations);
      }
      const debts = w.debts.filter((d) => d.chainId === m.chainId && d.integrationId === m.integrationId && d.marketId === m.marketId);
      const reserves = w.reserves.filter((r) => r.chainId === m.chainId);
      const content = contentOf(w, "pool", m.chainId, marketKey(m));
      const pair = m.tokens.map((token) => symbolOf(w, m.chainId, token)).join(" / ");
      const row = poolSnapshot({ ...m, name: pair, symbol: pair }, debts, reserves, w.assetsByKey, await pool24h(ctx, w, m, chainNow.get(m.chainId)!), content, hubLabelOf(w, m.chainId, m.hub), pairVisuals(w, m), w.slices);
      const venueLabel = row.venueLabel ?? integrationLabel(integrations.get(m.chainId)?.find((i) => i.integrationId === m.integrationId)?.kind);
      const hub = hubLabelOf(w, m.chainId, m.hub);
      const spokeName = spokeNameOf(w, m.chainId, m.spoke) ?? [venueLabel, hub].filter(Boolean).join(" · ");
      const path = marketPath.pool(networkSegment(m.chainId), spokeSegment(spokeName || "spoke", "borrow"), pairSegment(pair));
      rows.push({ ...row, path, ...(venueLabel ? { venueLabel } : {}), ...(spokeName ? { spokeName } : {}) });
      poolTiers.set(row.slug, feeTierOfMarketName(m.name));
    }
  }
  // Two pools of one pair on one Spoke at different fee tiers: each address ends with its tier. Only a full list
  // sees both pools, so a one-market read leaves its address out.
  const pools = rows.filter((r) => r.scope === "pool" && r.path);
  const told = withFeeTierWhereShared(pools.map((r) => ({ slug: r.slug, path: r.path!, feeTier: poolTiers.get(r.slug) })));
  const bySlug = new Map(told.map((r) => [r.slug, r.path]));
  return rows.map((r) => {
    if (r.scope !== "pool") return r;
    const { path, ...rest } = r;
    return slug !== undefined ? rest : { ...rest, path: bySlug.get(r.slug) ?? path };
  });
}

export function bySlug(w: World, scope: PageScope, slug: string): HubAssetDoc | SpokeReserveDoc | MarketDoc | null {
  if (scope === "lend") return w.hubAssets.find((a) => a.slug === slug) ?? null;
  if (scope === "asset") return w.reserves.find((r) => r.slug === slug) ?? null;
  return w.markets.find((m) => m.slug === slug) ?? null;
}

const LOCAL_CHAINS: ReadonlySet<number> = new Set([31337, 31338]);

export async function seriesNow(ctx: QueryCtx, chainId: number | undefined): Promise<number> {
  const wall = Math.floor(Date.now() / 1000);
  if (chainId === undefined || !LOCAL_CHAINS.has(chainId)) return wall;
  const checkpoint = await ctx.db.query("ingestCheckpoints").withIndex("by_chain", (q) => q.eq("chainId", chainId)).first();
  return Math.max(wall, checkpoint?.seriesThroughTime ?? 0);
}

export const chainOfScopeKey = (key: string): number | undefined => {
  const chainId = Number.parseInt(key.split(":")[0] ?? "", 10);
  return Number.isFinite(chainId) ? chainId : undefined;
};

export async function scopePoints(ctx: QueryCtx, scopeKind: string, scopeKey: string, resolution: "hour" | "day", from = 0): Promise<StoredPoint[]> {
  return (await ctx.db
    .query("series")
    .withIndex("by_scope", (q) => q.eq("scopeKind", scopeKind).eq("scopeKey", scopeKey).eq("resolution", resolution).gte("bucketStart", from))
    .collect()) as StoredPoint[];
}
