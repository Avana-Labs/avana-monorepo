// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Loop (LoopHook on Uniswap v4, looped on Aave V4) queries for the web app's /loop pages. Shapes are in lib/loop.ts.
//
//   loop.markets({ chainId? })                                → LoopMarketRow[]   Loop markets: v4 markets whose pool is
//                                                                registered with a hook still on its LPVault's approved
//                                                                list (LoopHook); a hook removed later drops its markets.
//   loop.market({ slug })                                     → LoopMarketDetail | null  (null for a removed hook too)
//   loop.positionsForWallet({ wallet })                       → LoopPositionRef[]  the wallet's NFTs in Loop markets.
//   loop.position({ chainId, lpVault, positionKey, live? })   → LoopPositionView | null  ledger, history, executions,
//                                                                and the cashflow when the app passes its live reads.
//   loop.rateHistory({ markets: [{ slug, reserveId }] })      → LoopRateHistory[]  each market's swap-fee APR and
//                                                                borrow APR over the last 7 days, every 6 h, from the
//                                                                stored pool and Hub asset series (lib/loop.ts).
//                                                                With less history, hourly over the last 24 h.
//   loop.backfillExecutionWallets({ chainId, cursor? })      internal: fills each stored execution's wallet and debt
//                                                                reserve from its stored log, for a deployment whose rows
//                                                                were imported before they were stored.
//
// Swap-fee APRs read the pool series' `fees*`, which hold swap fees only; donations and execution costs are reported
// beside them as one-off figures and never enter an APR.

import { v } from "convex/values";
import { rayToApyPct, usd } from "@avana/services-common/views";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, query, type QueryCtx } from "./_generated/server";
import { combineSources, sumOver, type StoredPoint, type Values } from "./lib/charts.ts";
import { poolSeriesKey } from "./lib/format.ts";
import { marketPath, networkSegment, pairSegment, spokeSegment } from "./lib/marketPaths.ts";
import {
  type LoopCashflow,
  type LoopExecution,
  type LoopLedger,
  type LoopMarketDetail,
  type LoopMarketRow,
  type LoopRateHistory,
  foldDebt,
  foldNftSeries,
  loopCashflow,
  loopRateHistory,
  pairUsd,
} from "./lib/loop.ts";
import { walletAndReserve } from "./lib/loopIngest.ts";
import { hubAssetKey } from "./lib/pages.ts";
import { readPoolBands } from "./lib/poolBands.ts";
import { lpFeeAprPct } from "./lib/windows.ts";
import { EMPTY_WORLD, type MarketDoc, type World, allDeployments, lastPoolState, loadMarkets, loadValues, loadWorldOf, pool24h, poolHoursFrom, poolPricing, scopePoints, seriesNow, spokeNameOf, symbolOf } from "./model.ts";

export type { LoopCashflow, LoopExecution, LoopLedger, LoopMarketDetail, LoopMarketRow, LoopRateHistory, LoopRatePoint } from "./lib/loop.ts";
export type { PoolBand, PoolBands } from "./lib/poolBands.ts";

export interface LoopPositionRef {
  readonly chainId: number;
  readonly lpVault: string;
  readonly positionKey: string;
  readonly integrationId: number;
  readonly marketId: string;
  readonly marketSlug: string;
  readonly held: boolean;
}

export interface LoopHistoryItem {
  readonly at: number;
  readonly blockNumber: string;
  readonly txHash: string;
  readonly kind: "pledged" | "collected" | "released" | "borrow" | "repay" | "liquidation" | "deficit" | LoopExecution["kind"];
  readonly amount0?: string;
  readonly amount1?: string;
  readonly reserveId?: string;
  readonly amount?: string;
}

export interface LoopPositionView {
  readonly position: {
    readonly chainId: number;
    readonly lpVault: string;
    readonly positionKey: string;
    readonly integrationId: number;
    readonly marketId: string;
    readonly account: string;
    readonly wallet: string | null;
    readonly held: boolean;
    readonly pledgedBlock: string;
    readonly pledgedAt: number;
  };
  readonly market: { readonly slug: string; readonly name: string; readonly spoke: string; readonly tokens: readonly string[]; readonly symbols: readonly string[]; readonly decimals: readonly number[] } | null;
  readonly ledger: LoopLedger;
  readonly executions: readonly LoopExecution[];
  readonly history: readonly LoopHistoryItem[];
  readonly cashflow: LoopCashflow | null;
}

const HOUR = 3_600;
const DAY = 86_400;

type LoopPoolDoc = Doc<"loopPools">;

async function loopPools(ctx: QueryCtx, chainId?: number): Promise<Map<string, LoopPoolDoc>> {
  const rows = await ctx.db.query("loopPools").collect();
  const latest = new Map<string, LoopPoolDoc>();
  const later = (a: LoopPoolDoc, b: LoopPoolDoc) => BigInt(a.blockNumber) > BigInt(b.blockNumber) || (a.blockNumber === b.blockNumber && a.logIndex > b.logIndex);
  for (const r of rows) {
    if (chainId !== undefined && r.chainId !== chainId) continue;
    const key = `${r.chainId}:${r.poolId}`;
    const prev = latest.get(key);
    if (!prev || later(r, prev)) latest.set(key, r);
  }
  return latest;
}

async function poolBuckets(ctx: QueryCtx, m: MarketDoc, resolution: "hour" | "day", from: number): Promise<Map<number, Values>> {
  return combineSources("pool", await scopePoints(ctx, "pool", poolSeriesKey(m), resolution, from));
}

function donationsUsd(w: World, m: MarketDoc, buckets: ReadonlyMap<number, Values>, from: number): number {
  const pricing = poolPricing(w, m);
  if (!pricing) return 0;
  return pairUsd([sumOver(buckets, "donations0", from, Number.MAX_SAFE_INTEGER), sumOver(buckets, "donations1", from, Number.MAX_SAFE_INTEGER)], pricing.decimals, pricing.priceUsd);
}

async function marketRow(ctx: QueryCtx, w: World, m: MarketDoc, pool: LoopPoolDoc, now: number): Promise<LoopMarketRow> {
  const from = Math.floor(now / HOUR) * HOUR - 24 * HOUR;
  const [day, hourly] = await Promise.all([pool24h(ctx, w, m, now), poolHoursFrom(ctx, poolSeriesKey(m), from)]);
  const borrow = m.borrow.map((b) => {
    const reserve = w.reserves.find((r) => r.chainId === m.chainId && r.spoke === m.spoke && r.reserveId === b.reserveId);
    return { reserveId: b.reserveId, asset: reserve?.asset ?? null, symbol: reserve ? symbolOf(w, m.chainId, reserve.asset) : null, borrowApyPct: rayToApyPct(b.borrowRateRay) };
  });
  // The Spoke's listed name, when this read loaded it: a page address is never built from a stand-in name.
  const spoke = spokeNameOf(w, m.chainId, m.spoke);
  return {
    chainId: m.chainId,
    integrationId: m.integrationId,
    marketId: m.marketId,
    slug: m.slug,
    ...(spoke ? { path: marketPath.loop(networkSegment(m.chainId), spokeSegment(spoke, "loop"), pairSegment([symbolOf(w, m.chainId, m.tokens[0]!), symbolOf(w, m.chainId, m.tokens[1]!)])) } : {}),
    name: m.name,
    kind: m.kind,
    active: m.active,
    poolId: m.pool,
    hook: pool.hook,
    pair: {
      tokens: [m.tokens[0]!, m.tokens[1]!],
      symbols: [symbolOf(w, m.chainId, m.tokens[0]!), symbolOf(w, m.chainId, m.tokens[1]!)],
      decimals: [m.tokenDecimals[0] ?? 18, m.tokenDecimals[1] ?? 18],
    },
    feeType: pool.feeType!,
    tvlUsd: Number(BigInt(m.suppliedUsd8)) / 1e8,
    swapFeeAprPct: day.lpFeeAprPct ?? 0,
    donations24hUsd: donationsUsd(w, m, hourly, from),
    borrow,
    borrowApyPct: borrow.length ? Math.min(...borrow.map((b) => b.borrowApyPct)) : null,
    maxLtvPct: m.ltvBps / 100,
    band: { lower: m.bandLower, upper: m.bandUpper },
  };
}

export function loopSpokeName(listed: string | undefined, venue: string | undefined, pair: string): string {
  return listed ?? (venue ? `${venue} Loop` : `Loop · ${pair}`);
}

/**
 * Whether a market is a Loop market (its pool registered with a hook still approved on its LPVault, with a fee mode),
 * for the markets of one chain, or of every chain.
 */
export async function loopMarketTest(ctx: QueryCtx, chainId?: number): Promise<(m: { readonly chainId: number; readonly pool: string }) => boolean> {
  const [pools, approved] = await Promise.all([loopPools(ctx, chainId), approvedHooks(ctx)]);
  return (m) => {
    const pool = pools.get(`${m.chainId}:${m.pool.toLowerCase()}`);
    return Boolean(pool?.lpVault && pool.feeType && approved.has(`${m.chainId}:${pool.lpVault}:${pool.hook}`));
  };
}

/** `chainId:lpVault:hook` of every hook whose latest `HookApprovalSet` approves it. */
async function approvedHooks(ctx: QueryCtx): Promise<Set<string>> {
  const latest = new Map<string, Doc<"loopHookApprovals">>();
  for (const r of await ctx.db.query("loopHookApprovals").collect()) {
    const key = `${r.chainId}:${r.lpVault}:${r.hook}`;
    const prev = latest.get(key);
    if (!prev || BigInt(r.blockNumber) > BigInt(prev.blockNumber) || (r.blockNumber === prev.blockNumber && r.logIndex > prev.logIndex)) latest.set(key, r);
  }
  return new Set([...latest.entries()].filter(([, r]) => r.approved).map(([k]) => k));
}

/** The markets of hooked pools whose hook is still approved on the pool's LPVault, with each one's pool row. */
async function loopMarkets(ctx: QueryCtx, w: World, chainId?: number): Promise<{ m: MarketDoc; pool: LoopPoolDoc }[]> {
  const [pools, approved] = await Promise.all([loopPools(ctx, chainId), approvedHooks(ctx)]);
  return w.markets.flatMap((m) => {
    const pool = pools.get(`${m.chainId}:${m.pool.toLowerCase()}`);
    // A pool needs its fee mode to swap; the hook sets it before registration, so a pool without one is not listed.
    return pool?.lpVault && pool.feeType && approved.has(`${m.chainId}:${pool.lpVault}:${pool.hook}`) ? [{ m, pool }] : [];
  });
}

export async function readLoopMarkets(ctx: QueryCtx, chainId?: number): Promise<LoopMarketRow[]> {
  const served = chainId === undefined || (await allDeployments(ctx)).some((d) => d.chainId === chainId);
  const w = served ? await loadMarkets(ctx, { tokens: true, spokes: true }) : EMPTY_WORLD;
  const hits = await loopMarkets(ctx, w, chainId);
  const chains = [...new Set(hits.map(({ m }) => m.chainId))];
  const nowByChain = new Map(await Promise.all(chains.map(async (id) => [id, await seriesNow(ctx, id)] as const)));
  return Promise.all(hits.map(({ m, pool }) => marketRow(ctx, w, m, pool, nowByChain.get(m.chainId)!)));
}

export const markets = query({ args: { chainId: v.optional(v.number()) }, handler: (ctx, { chainId }): Promise<LoopMarketRow[]> => readLoopMarkets(ctx, chainId) });

export const market = query({
  args: { slug: v.string() },
  handler: async (ctx, { slug }): Promise<LoopMarketDetail | null> => {
    const w = await loadWorldOf(ctx, { slugs: [slug] });
    const hit = (await loopMarkets(ctx, w)).find(({ m }) => m.slug === slug);
    if (!hit) return null;
    const { m, pool } = hit;
    const now = await seriesNow(ctx, m.chainId);
    const from = Math.floor(now / DAY) * DAY - 30 * DAY;
    const [row, daily, executions, bands] = await Promise.all([
      marketRow(ctx, w, m, pool, now),
      poolBuckets(ctx, m, "day", from),
      ctx.db
        .query("loopExecutions")
        .withIndex("by_market", (q) => q.eq("chainId", m.chainId).eq("integrationId", m.integrationId).eq("marketId", m.marketId))
        .order("desc")
        .take(20),
      readPoolBands(ctx, m),
    ]);
    const pricing = poolPricing(w, m);
    const state = lastPoolState(daily);
    const recent = [...daily.entries()].filter(([t]) => t >= from).map(([, x]) => x);
    return {
      ...row,
      feeConfig: pool.feeConfig ?? {},
      swapFeeApr30dPct: pricing && state ? lpFeeAprPct(recent, 30, { sqrtPriceX96: state.sqrtPriceX96, tickLower: m.bandLower, tickUpper: m.bandUpper }, pricing) : 0,
      donations30dUsd: donationsUsd(w, m, daily, from),
      donatesUnverified30d: Number(sumOver(daily, "donatesUnverified", from, Number.MAX_SAFE_INTEGER)),
      recentExecutions: executions.map((e) => executionOf(e, debtOf(w, m, e))),
      bands,
    };
  },
});

const HISTORY_DAYS = 7;
const HISTORY_STEP = 6 * HOUR;

/** The newest bucket in [from, below) whose sources combined carry a drawn rate. A bucket has at most two rows, one per source. */
async function newestRate(ctx: QueryCtx, key: string, resolution: "hour" | "day", from: number, below: number): Promise<[number, Values] | null> {
  let group: StoredPoint[] = [];
  const rated = () => {
    const values = group.length ? combineSources("hubAsset", group).get(group[0]!.bucketStart) : undefined;
    return values?.drawnRateRay !== undefined ? ([group[0]!.bucketStart, values] as [number, Values]) : null;
  };
  const rows = () => ctx.db
    .query("series")
    .withIndex("by_scope", (q) => q.eq("scopeKind", "hubAsset").eq("scopeKey", key).eq("resolution", resolution).gte("bucketStart", from).lt("bucketStart", below))
    .order("desc");
  const head = (await rows().take(2)) as StoredPoint[];
  group = head.filter((r) => r.bucketStart === head[0]!.bucketStart);
  if (head.length < 2 || rated()) return rated();
  group = [];
  for await (const row of rows()) {
    if (group.length && group[0]!.bucketStart !== row.bucketStart) {
      const found = rated();
      if (found) return found;
      group = [];
    }
    group.push(row as StoredPoint);
  }
  return rated();
}

/**
 * The Hub asset buckets the rate chart reads at each of `times`: the newest before it with a drawn rate, of the hourly
 * buckets from `from` − 2 days and the daily ones from `from` − 90 days, a day keyed at its last second so it never
 * stands for a time inside it. Reads a few rows per time rather than every bucket of the 90 days.
 */
async function debtRatesAt(ctx: QueryCtx, key: string, from: number, times: readonly number[]): Promise<Map<number, Values>> {
  const out = new Map<number, Values>();
  for (const t of times) {
    const [hour, day] = await Promise.all([newestRate(ctx, key, "hour", from - 2 * DAY, t), newestRate(ctx, key, "day", from - 90 * DAY, t - DAY + 1)]);
    const best = hour && (!day || hour[0] > day[0] + DAY - 1) ? hour : day ? ([day[0] + DAY - 1, day[1]] as [number, Values]) : null;
    if (best) out.set(best[0], best[1]);
  }
  return new Map([...out.entries()].sort((a, b) => a[0] - b[0]));
}

const stepsFrom = (from: number, now: number, step: number) => Array.from({ length: Math.max(0, Math.ceil((now - from) / step)) }, (_, i) => from + i * step);

export const rateHistory = query({
  args: { markets: v.array(v.object({ slug: v.string(), reserveId: v.string() })) },
  handler: async (ctx, { markets }): Promise<LoopRateHistory[]> => {
    const w = await loadMarkets(ctx, { tokens: false });
    const listed = await loopMarkets(ctx, w);
    const out: LoopRateHistory[] = [];
    for (const { slug, reserveId } of markets.slice(0, 12)) {
      const m = listed.find((entry) => entry.m.slug === slug)?.m;
      const reserve = m && w.reserves.find((r) => r.chainId === m.chainId && r.spoke === m.spoke && r.reserveId === reserveId);
      if (!m || !reserve) continue;
      const now = await seriesNow(ctx, m.chainId);
      const from = Math.floor(now / HISTORY_STEP) * HISTORY_STEP - HISTORY_DAYS * DAY;
      const key = hubAssetKey(reserve);
      const [pool, debt] = await Promise.all([
        poolBuckets(ctx, m, "hour", from - DAY),
        debtRatesAt(ctx, key, from, stepsFrom(from, now, HISTORY_STEP)),
        // The rows since the last step answer nothing, but a new one moves the chart on.
        scopePoints(ctx, "hubAsset", key, "hour", Math.floor(now / HISTORY_STEP) * HISTORY_STEP),
      ]);
      const input = {
        pool,
        band: { tickLower: m.bandLower, tickUpper: m.bandUpper },
        pricing: poolPricing(w, m),
        collateralRiskBps: m.collateralRiskBps,
        now,
      };
      let points = loopRateHistory({ ...input, debt, from, step: HISTORY_STEP });
      if (points.length < 2) {
        const hourly = Math.floor(now / HOUR) * HOUR - 23 * HOUR;
        points = loopRateHistory({ ...input, debt: await debtRatesAt(ctx, key, from, stepsFrom(hourly, now, HOUR)), from: hourly, step: HOUR, partialWindow: true });
      }
      out.push({ slug, reserveId, points });
    }
    return out;
  },
});

export const positionsForWallet = query({
  args: { wallet: v.string() },
  handler: async (ctx, { wallet }): Promise<LoopPositionRef[]> => {
    const owner = wallet.toLowerCase();
    const named = await ctx.db.query("positionEvents").withIndex("by_wallet", (q) => q.eq("wallet", owner)).collect();
    // Most wallets hold no position: answer without reading any market. Otherwise read only the markets the wallet's positions are in, so a market sample elsewhere does not rerun this per-wallet subscription.
    if (named.length === 0) return [];
    const [pools, approved] = await Promise.all([loopPools(ctx), approvedHooks(ctx)]);
    const marketOf = async (chainId: number, integrationId: number, marketId: string) => {
      const m = (await ctx.db.query("markets").withIndex("by_key", (q) => q.eq("chainId", chainId).eq("integrationId", integrationId).eq("marketId", marketId)).unique()) as MarketDoc | null;
      const pool = m ? pools.get(`${m.chainId}:${m.pool.toLowerCase()}`) : undefined;
      return m && pool?.lpVault && pool.feeType && approved.has(`${m.chainId}:${pool.lpVault}:${pool.hook}`) ? m : null;
    };
    const out = new Map<string, LoopPositionRef>();
    for (const e of named) {
      const events = await positionEventsOf(ctx, e.chainId, e.lpVault, e.positionKey);
      const p = positionState(events);
      if (!p || p.wallet !== owner) continue;
      const m = await marketOf(e.chainId, p.integrationId, p.marketId);
      if (!m) continue;
      out.set(`${e.chainId}:${e.lpVault}:${e.positionKey}`, { chainId: e.chainId, lpVault: e.lpVault, positionKey: e.positionKey, integrationId: p.integrationId, marketId: p.marketId, marketSlug: m.slug, held: p.held });
    }
    return [...out.values()];
  },
});

const liveValidator = v.object({
  held: v.optional(v.array(v.string())),
  uncollected: v.optional(v.array(v.string())),
  baseline: v.optional(v.array(v.string())),
  debts: v.optional(v.array(v.object({ reserveId: v.string(), debt: v.string() }))),
});

export const position = query({
  args: { chainId: v.number(), lpVault: v.string(), positionKey: v.string(), live: v.optional(liveValidator) },
  handler: async (ctx, { chainId, lpVault, positionKey, live }): Promise<LoopPositionView | null> => {
    const vault = lpVault.toLowerCase();
    const key = positionKey.toLowerCase();
    const events = await positionEventsOf(ctx, chainId, vault, key);
    const p = positionState(events);
    if (!p) return null;
    const w = await loadValues(ctx);
    const m = w.markets.find((x) => x.chainId === chainId && x.integrationId === p.integrationId && x.marketId === p.marketId);
    const debtEvents = m
      ? await ctx.db.query("accountDebtEvents").withIndex("by_account", (q) => q.eq("chainId", chainId).eq("spoke", m.spoke).eq("proxy", p.account)).collect()
      : [];
    const since = Math.floor(p.pledgedAt / 1000 / HOUR) * HOUR;
    const nft = combineSources("nft", (await scopePoints(ctx, "nft", `${chainId}:${vault}:${key}`, "hour", since)) as StoredPoint[]);
    const executions = (await ctx.db.query("loopExecutions").withIndex("by_position", (q) => q.eq("chainId", chainId).eq("positionKey", key).gte("at", p.pledgedAt)).collect()).map((e) => executionOf(e));
    const ledger: LoopLedger = { collected: p.collected, ...foldNftSeries(nft.values()), ...foldDebt(debtEvents) };
    const drawnRateRay = (reserveId: string) => {
      const r = m ? w.reserves.find((x) => x.chainId === chainId && x.spoke === m.spoke && x.reserveId === reserveId) : undefined;
      return (r && w.assetsByKey.get(hubAssetKey(r))?.drawnRateRay) ?? null;
    };
    const pair = (x?: readonly string[]) => (x ? ([x[0] ?? "0", x[1] ?? "0"] as const) : undefined);
    const cashflow = live ? loopCashflow(ledger, { held: pair(live.held), uncollected: pair(live.uncollected), baseline: pair(live.baseline), debts: live.debts }, drawnRateRay) : null;
    const history: LoopHistoryItem[] = [
      ...p.since.filter((e) => e.kind !== "wallet").map((e) => ({ at: e.at, blockNumber: e.blockNumber, txHash: e.txHash, kind: e.kind as "pledged" | "collected" | "released", ...(e.amount0 ? { amount0: e.amount0, amount1: e.amount1 } : {}) })),
      ...debtEvents.filter((e) => e.kind !== "premium" && e.at >= p.pledgedAt).map((e) => ({ at: e.at, blockNumber: e.blockNumber, txHash: e.txHash, kind: e.kind as "borrow" | "repay" | "liquidation" | "deficit", ...(e.reserveId ? { reserveId: e.reserveId } : {}), ...(e.amount ? { amount: e.amount } : {}) })),
      ...executions.map((e) => ({ at: e.at, blockNumber: e.blockNumber, txHash: e.txHash, kind: e.kind })),
    ].sort((a, b) => b.at - a.at);
    return {
      position: { chainId, lpVault: vault, positionKey: key, integrationId: p.integrationId, marketId: p.marketId, account: p.account, wallet: p.wallet, held: p.held, pledgedBlock: p.pledgedBlock, pledgedAt: p.pledgedAt },
      market: m ? { slug: m.slug, name: m.name, spoke: m.spoke, tokens: m.tokens, symbols: m.tokens.map((t) => symbolOf(w, chainId, t)), decimals: m.tokenDecimals } : null,
      ledger,
      executions,
      history,
      cashflow,
    };
  },
});

async function positionEventsOf(ctx: QueryCtx, chainId: number, lpVault: string, positionKey: string) {
  return ctx.db.query("positionEvents").withIndex("by_position", (q) => q.eq("chainId", chainId).eq("lpVault", lpVault).eq("positionKey", positionKey)).collect();
}

export function positionState(events: readonly Doc<"positionEvents">[]) {
  const ordered = [...events].sort((a, b) => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : BigInt(a.blockNumber) < BigInt(b.blockNumber) ? -1 : 1));
  const start = ordered.map((e) => e.kind).lastIndexOf("pledged");
  if (start < 0) return null;
  const pledge = ordered[start]!;
  const since = ordered.slice(start);
  const sum = (k: "amount0" | "amount1") => since.filter((e) => e.kind === "collected").reduce((acc, e) => acc + BigInt(e[k] ?? "0"), 0n).toString();
  return {
    integrationId: pledge.integrationId ?? 0,
    marketId: pledge.marketId ?? "0",
    account: pledge.account ?? "",
    wallet: since.filter((e) => e.kind === "wallet").at(-1)?.wallet ?? null,
    held: !since.some((e) => e.kind === "released"),
    pledgedBlock: pledge.blockNumber,
    pledgedAt: pledge.at,
    collected: [sum("amount0"), sum("amount1")] as const,
    since,
  };
}

function debtOf(w: World, m: MarketDoc, e: Doc<"loopExecutions">): Pick<LoopExecution, "amountUsd" | "debtSymbol" | "debtDecimals"> | undefined {
  if (e.reserveId === undefined) return undefined;
  const r = w.reserves.find((x) => x.chainId === m.chainId && x.spoke === m.spoke && x.reserveId === e.reserveId);
  if (!r) return undefined;
  return { amountUsd: usd(e.kind === "loop" ? e.borrowed : e.repaid, r.decimals, r.debtPrice), debtSymbol: symbolOf(w, m.chainId, r.asset), debtDecimals: r.decimals };
}

function executionOf(e: Doc<"loopExecutions">, debt?: Pick<LoopExecution, "amountUsd" | "debtSymbol" | "debtDecimals">): LoopExecution {
  return {
    ...debt,
    kind: e.kind,
    txHash: e.txHash,
    blockNumber: e.blockNumber,
    at: e.at,
    ...(e.wallet === undefined ? {} : { wallet: e.wallet }),
    ...(e.reserveId === undefined ? {} : { reserveId: e.reserveId }),
    liquidityDelta: e.liquidityDelta,
    borrowed: e.borrowed,
    repaid: e.repaid,
    swappedIn: e.swappedIn,
    swappedOut: e.swappedOut,
    refundedDebtToken: e.refundedDebtToken,
    refundedOtherToken: e.refundedOtherToken,
    finalDebt: e.finalDebt,
    healthFactorWad: e.healthFactorWad,
    ...(e.flashPremium === undefined ? {} : { flashPremium: e.flashPremium }),
  };
}

export const backfillExecutionWallets = internalMutation({
  args: { chainId: v.number(), cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { chainId, cursor }) => {
    const page = await ctx.db.query("loopExecutions").withIndex("by_chain_block", (q) => q.eq("chainId", chainId)).paginate({ cursor: cursor ?? null, numItems: 200 });
    let patched = 0;
    for (const e of page.page) {
      if (e.wallet !== undefined && e.reserveId !== undefined) continue;
      const log = await ctx.db.query("ingestedLogs").withIndex("by_key", (q) => q.eq("key", `${chainId}:${e.txHash}:${e.logIndex}`)).unique();
      if (!log) continue;
      const fields = walletAndReserve(log.args as Record<string, unknown>);
      if (Object.keys(fields).length === 0) continue;
      await ctx.db.patch(e._id, fields);
      patched++;
    }
    return { cursor: page.continueCursor, done: page.isDone, patched };
  },
});
