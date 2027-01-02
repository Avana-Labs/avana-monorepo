// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Each applies a whole unit or nothing: one export page (logs, accounts, changelog rows, listing operations, checkpoint), one series page, one pool-history range, or one snapshot of current rows.

import { v } from "convex/values";
import { keccak256, toHex } from "viem";
import type { ExportPage } from "@avana/services-common/export";
import { type SeriesExportPage, type SeriesRecord, mergeValues } from "@avana/services-common/series";
import type { ChainSnapshot } from "@avana/services-common/views";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "../_generated/server";
import { type IngestedLog, type Resolver, decodeRecord } from "../lib/activity.ts";
import { blockTimes } from "../lib/exportPage.ts";
import { noteFirstSeen } from "../lib/membership.ts";
import { notifyForLog } from "../lib/notifications.ts";
import { activateReferral } from "../lib/referrals.ts";
import { addSupplyVolume, awardQuestForLog, supplyUsdOfLog } from "../lib/rewards.ts";
import { undoDerivedOfLog } from "../lib/rewindDerived.ts";
import { assetSlugs, chainMarketKey, defaultSlug, hubLabel, marketKey, poolSeriesKey } from "../lib/format.ts";
import { recordLoopLog, rewindLoopRows } from "../lib/loopIngest.ts";
import { recordShareLog, rewindShareRows } from "../lib/holders.ts";
import { notePoolHours } from "../lib/poolHours.ts";
import { movePositionTotals } from "../lib/riskTotals.ts";
import { walletField } from "../lib/wallet.ts";
import { recordWalletActivity } from "../lib/walletActivity.ts";

export function ammProtocolOf(kind: string | undefined): `0x${string}` {
  return keccak256(toHex(kind === "slipstream" ? "AERODROME_SLIPSTREAM" : kind === "uniswap-v4" ? "UNISWAP_V4" : "UNISWAP_V3"));
}

/** A row of the history table every 1,000 blocks: the rebuild's starting points. */
const HISTORY_EVERY = 1_000n;

export const state = internalQuery({
  args: { chainId: v.number() },
  handler: async (ctx, { chainId }) => ({
    deployment: await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique(),
    checkpoint: await ctx.db.query("ingestCheckpoints").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique(),
  }),
});

export const progress = internalQuery({
  args: { chainId: v.number() },
  handler: async (ctx, { chainId }) => {
    const checkpoint = await ctx.db.query("ingestCheckpoints").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique();
    return { checkpoint, listed: checkpoint !== null || (await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique()) !== null };
  },
});

async function contentSlug(ctx: MutationCtx, scope: "lend" | "asset" | "pool" | "spoke" | "token" | "hub", chainId: number, key: string): Promise<string | null> {
  return (await ctx.db.query("marketContent").withIndex("by_key", (q) => q.eq("scope", scope).eq("chainId", chainId).eq("key", key)).unique())?.slug ?? null;
}

/** A row of one snapshot whose values equal the stored row's is rewritten only once its stored read is this old: every write re-runs each subscription on the table, and the read time (`blockNumber`, `timestamp`, `updatedAt`) moves at every refresh while the values mostly do not. */
export const UNCHANGED_REWRITE_MS = 10 * 60_000;

/** Interest accrual moves every total and index a little each block; a move below one part in 10^6 is not a change until the row's rewrite time, so an idle market is written every few minutes instead of every sample. */
export const COMPARE_DIGITS = 6;
const LARGE_INTEGER = /^-?\d{7,}$/;

/** A large decimal integer cut to COMPARE_DIGITS significant digits, for comparison only (the row keeps the exact value). */
function comparable(s: string): string {
  if (!LARGE_INTEGER.test(s)) return s;
  const sign = s.startsWith("-") ? "-" : "";
  const digits = sign ? s.slice(1) : s;
  return `${sign}${digits.slice(0, COMPARE_DIGITS)}e${digits.length}`;
}

const READ_FIELDS: ReadonlySet<string> = new Set(["_id", "_creationTime", "updatedAt", "blockNumber", "timestamp"]);

function valuesOf(row: object, top = true): string {
  const canon = (x: unknown, outer: boolean): unknown => {
    if (Array.isArray(x)) return x.map((y) => canon(y, false));
    if (typeof x === "string") return comparable(x);
    if (x === null || typeof x !== "object") return x;
    return Object.fromEntries(
      Object.keys(x)
        .filter((k) => !(outer && READ_FIELDS.has(k)) && (x as Record<string, unknown>)[k] !== undefined)
        .sort()
        .map((k) => [k, canon((x as Record<string, unknown>)[k], false)]),
    );
  };
  return JSON.stringify(canon(row, top));
}

/** True when `row` must be written over `existing`: a value changed (large integers at COMPARE_DIGITS significant digits), or the stored read is `rewriteMs` (UNCHANGED_REWRITE_MS by default) old. */
export function needsWrite(existing: { readonly updatedAt: number }, row: { readonly updatedAt: number }, rewriteMs = UNCHANGED_REWRITE_MS): boolean {
  return valuesOf(existing) !== valuesOf(row) || row.updatedAt - existing.updatedAt >= rewriteMs;
}

/** The price fields of a row whose sample may have failed to read the price (partial pricing). A good read writes the new price and drops any stale mark. */
type KeptPrice<K extends string> = Partial<Record<K, string>> & { priceStaleSince?: number };

export function keptPrice<K extends "priceUsd8" | "debtPrice">(
  failed: boolean | undefined,
  existing: ({ readonly priceStaleSince?: number } & Record<K, string>) | null,
  field: K,
  now: number,
): KeptPrice<K> {
  if (!failed) return {} as KeptPrice<K>;
  if (!existing) return { priceStaleSince: now } as KeptPrice<K>;
  return { [field]: existing[field], priceStaleSince: existing.priceStaleSince ?? now } as KeptPrice<K>;
}

export const snapshotKeys = {
  hub: (h: { hub: string }) => `hub ${h.hub}`,
  hubAsset: (a: { hub: string; assetId: string }) => `asset ${a.hub}:${a.assetId}`,
  slice: (x: { hub: string; assetId: string; spoke: string }) => `slice ${x.hub}:${x.assetId}:${x.spoke}`,
  reserve: (r: { spoke: string; reserveId: string }) => `reserve ${r.spoke}:${r.reserveId}`,
  market: (m: { integrationId: number; marketId: string }) => `market ${m.integrationId}:${m.marketId}`,
};

export function changedRows(before: ChainSnapshot, after: ChainSnapshot): string[] {
  const rowsOf = (s: ChainSnapshot): [string, string][] => {
    const text = (row: object) => JSON.stringify(row, (k, x) => (k === "blockNumber" || k === "timestamp" ? undefined : x));
    return [
      ...s.hubs.map((r): [string, string] => [snapshotKeys.hub(r), text(r)]),
      ...s.hubAssets.map((r): [string, string] => [snapshotKeys.hubAsset(r), text(r)]),
      ...s.slices.map((r): [string, string] => [snapshotKeys.slice(r), text(r)]),
      ...s.spokeReserves.map((r): [string, string] => [snapshotKeys.reserve(r), text(r)]),
      ...s.markets.map((r): [string, string] => [snapshotKeys.market(r), text(r)]),
    ];
  };
  const known = new Map(rowsOf(before));
  return rowsOf(after).flatMap(([key, text]) => (known.get(key) === text ? [] : [key]));
}

export const applySnapshot = internalMutation({
  args: { snapshot: v.any(), changed: v.optional(v.array(v.string())) },
  handler: async (ctx, { snapshot, changed }) => {
    const all = snapshot as ChainSnapshot;
    const only = changed && new Set(changed);
    const due = <R>(rows: readonly R[], key: (row: R) => string) => (only ? rows.filter((r) => only.has(key(r))) : rows);
    const rewriteMs = only ? 0 : undefined;
    const s = {
      ...all,
      hubAssets: due(all.hubAssets, snapshotKeys.hubAsset),
      slices: due(all.slices, snapshotKeys.slice),
      spokeReserves: due(all.spokeReserves, snapshotKeys.reserve),
      markets: due(all.markets, snapshotKeys.market),
    };
    const now = Date.now();
    const symbol = async (token: string) => (await ctx.db.query("marketContent").withIndex("by_key", (q) => q.eq("scope", "token").eq("chainId", s.chainId).eq("key", token)).unique())?.symbol ?? token.slice(2, 8);
    const labels = new Map(all.hubs.map((h) => [h.hub, hubLabel(h.label, h.hub)]));
    const labelOf = (hub: string) => labels.get(hub as `0x${string}`) ?? hubLabel(null, hub);
    const deployment = s.markets.length > 0 ? await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", s.chainId)).unique() : null;
    const kindOf = new Map((deployment?.integrations ?? []).map((x) => [x.integrationId, x.kind]));
    for (const h of due(all.hubs, snapshotKeys.hub)) {
      const slug = (await contentSlug(ctx, "hub", s.chainId, h.hub)) ?? defaultSlug.hub(s.chainId, labelOf(h.hub));
      const row = { ...h, lendAssetIds: [...h.lendAssetIds], lendSpokes: [...h.lendSpokes], cdpSpokes: [...h.cdpSpokes], slug, updatedAt: now };
      const existing = await ctx.db.query("hubs").withIndex("by_key", (q) => q.eq("chainId", h.chainId).eq("hub", h.hub)).unique();
      if (existing) {
        if (needsWrite(existing, row, rewriteMs)) await ctx.db.replace(existing._id, row);
      } else await ctx.db.insert("hubs", row);
    }
    for (const a of s.hubAssets) {
      const slug = (await contentSlug(ctx, "lend", s.chainId, `${a.hub}:${a.assetId}`)) ?? defaultSlug.lend(s.chainId, labelOf(a.hub), await symbol(a.underlying));
      const existing = await ctx.db.query("hubAssets").withIndex("by_key", (q) => q.eq("chainId", a.chainId).eq("hub", a.hub).eq("assetId", a.assetId)).unique();
      const { priceFailed, ...fields } = a;
      const price = keptPrice(priceFailed, existing, "priceUsd8", now);
      const row = { ...fields, ...price, lendReserves: [...a.lendReserves], slug, updatedAt: now };
      if (existing) {
        if (needsWrite(existing, row, rewriteMs)) await ctx.db.replace(existing._id, row);
      } else await ctx.db.insert("hubAssets", row);
    }
    if (!only) {
      const kept = new Set([...all.slices.map(snapshotKeys.slice), ...all.spokeReserves.map(snapshotKeys.reserve)]);
      for (const old of await ctx.db.query("hubAssetSpokes").withIndex("by_key", (q) => q.eq("chainId", s.chainId)).collect()) if (!kept.has(snapshotKeys.slice(old))) await ctx.db.delete(old._id);
      for (const old of await ctx.db.query("spokeReserves").withIndex("by_key", (q) => q.eq("chainId", s.chainId)).collect()) if (!kept.has(snapshotKeys.reserve(old))) await ctx.db.delete(old._id);
    }
    for (const sl of s.slices) {
      const row = { ...sl, updatedAt: now };
      const existing = await ctx.db.query("hubAssetSpokes").withIndex("by_key", (q) => q.eq("chainId", sl.chainId).eq("hub", sl.hub).eq("assetId", sl.assetId).eq("spoke", sl.spoke)).unique();
      if (existing) {
        if (needsWrite(existing, row, rewriteMs)) await ctx.db.replace(existing._id, row);
      } else await ctx.db.insert("hubAssetSpokes", row);
    }
    let defaultSlugs: ReturnType<typeof assetSlugs> | null = null;
    const defaults = async () => (defaultSlugs ??= assetSlugs(
      s.chainId,
      await Promise.all(
        all.spokeReserves.map(async (r) => ({
          key: `${r.spoke}:${r.reserveId}`,
          spokeLabel: (await contentSlug(ctx, "spoke", s.chainId, r.spoke)) ?? `spoke-${r.spoke.slice(2, 8)}`,
          hubLabel: labelOf(r.hub),
          symbol: await symbol(r.asset),
          asset: r.asset,
        })),
      ),
    ));
    for (const r of s.spokeReserves) {
      const existing = await ctx.db.query("spokeReserves").withIndex("by_key", (q) => q.eq("chainId", r.chainId).eq("spoke", r.spoke).eq("reserveId", r.reserveId)).unique();
      const slug = (await contentSlug(ctx, "asset", s.chainId, `${r.spoke}:${r.reserveId}`)) ?? (only && existing ? existing.slug : (await defaults()).get(`${r.spoke}:${r.reserveId}`)!);
      const { priceFailed, ...fields } = r;
      const price = keptPrice(priceFailed, existing, "debtPrice", now);
      const row = { ...fields, ...price, slug, updatedAt: now };
      if (existing) {
        if (needsWrite(existing, row, rewriteMs)) await ctx.db.replace(existing._id, row);
      } else await ctx.db.insert("spokeReserves", row);
    }
    for (const m of s.markets) {
      const slug = (await contentSlug(ctx, "pool", s.chainId, marketKey(m))) ?? defaultSlug.pool(s.chainId, m.integrationId, m.marketId);
      const { tokenPricesUsd8, ...market } = m;
      const row = {
        ...market,
        tokens: [...m.tokens],
        tokenDecimals: [...m.tokenDecimals],
        ...(tokenPricesUsd8 ? { tokenPricesUsd8: [...tokenPricesUsd8] } : {}),
        borrow: [...m.borrow],
        tickLower: m.bandLower,
        tickUpper: m.bandUpper,
        ammProtocol: ammProtocolOf(kindOf.get(m.integrationId)),
        slug,
        updatedAt: now,
      };
      const existing = await ctx.db
        .query("markets")
        .withIndex("by_key", (q) => q.eq("chainId", m.chainId).eq("integrationId", m.integrationId).eq("marketId", m.marketId))
        .unique();
      if (existing) {
        if (needsWrite(existing, row, rewriteMs)) await ctx.db.replace(existing._id, row);
      } else await ctx.db.insert("markets", row);
    }
  },
});

export async function lendSpokesOf(ctx: QueryCtx, dep: Doc<"deployments">): Promise<Set<string>> {
  const hubs = await ctx.db.query("hubs").withIndex("by_key", (q) => q.eq("chainId", dep.chainId)).collect();
  return new Set([...dep.lendSpokes, ...hubs.flatMap((h) => h.lendSpokes)]);
}

export function resolver(ctx: QueryCtx, dep: Doc<"deployments">, lendSpokes: ReadonlySet<string>): Resolver {
  const chainId = dep.chainId;
  let assets: Promise<Doc<"hubAssets">[]> | undefined;
  const hubAssets = () => (assets ??= ctx.db.query("hubAssets").withIndex("by_key", (q) => q.eq("chainId", chainId)).collect());
  return {
    chainId,
    isLendSpoke: (spoke) => lendSpokes.has(spoke),
    async hubAssetOfReserve(spoke, reserveId) {
      if (lendSpokes.has(spoke)) {
        const a = (await hubAssets()).find((x) => x.lendReserves.some((r) => r.spoke === spoke && r.reserveId === reserveId));
        return a ? `${chainId}:${a.hub}:${a.assetId}` : null;
      }
      const r = await ctx.db.query("spokeReserves").withIndex("by_key", (q) => q.eq("chainId", chainId).eq("spoke", spoke).eq("reserveId", reserveId)).unique();
      return r ? `${chainId}:${r.hub}:${r.assetId}` : null;
    },
    async spokeReserveOfHubAsset(spoke, hubAssetKey) {
      const r = (await ctx.db.query("spokeReserves").withIndex("by_spoke", (q) => q.eq("chainId", chainId).eq("spoke", spoke)).collect()).find((x) => `${chainId}:${x.hub}:${x.assetId}` === hubAssetKey);
      return r ? `${chainId}:${r.spoke}:${r.reserveId}` : null;
    },
    async marketOfCollateralReserve(spoke, reserveId) {
      const listed = dep.markets?.find((m) => m.spoke === spoke && m.reserveId === reserveId);
      if (listed) return chainMarketKey({ chainId, ...listed });
      const m = (await ctx.db.query("markets").withIndex("by_spoke", (q) => q.eq("chainId", chainId).eq("spoke", spoke)).collect()).find((x) => x.reserveId === reserveId);
      return m ? chainMarketKey(m) : null;
    },
    async account(proxy) {
      const a = await ctx.db.query("accounts").withIndex("by_proxy", (q) => q.eq("chainId", chainId).eq("proxy", proxy)).first();
      return a ? { wallet: a.wallet, marketKey: chainMarketKey(a) } : null;
    },
    integrationOf(address) {
      const x = (dep.integrations ?? []).find((i) => [i.lpVault, i.riskModule, i.liquidationModule, i.aaveAdapter, i.flashloanRepay].includes(address));
      return x ? x.integrationId : null;
    },
    async marketOfPosition(integrationId, positionKey) {
      const lpVault = (dep.integrations ?? []).find((i) => i.integrationId === integrationId)?.lpVault;
      if (!lpVault) return null;
      const rows = await ctx.db.query("positionEvents").withIndex("by_position", (q) => q.eq("chainId", chainId).eq("lpVault", lpVault).eq("positionKey", positionKey)).collect();
      const pledged = rows.filter((r) => r.marketId !== undefined && r.integrationId !== undefined).at(-1);
      return pledged ? `${chainId}:${pledged.integrationId}:${pledged.marketId}` : null;
    },
    marketSpoke(integrationId, marketId) {
      return (dep.markets ?? []).find((m) => m.integrationId === integrationId && m.marketId === marketId)?.spoke ?? null;
    },
    async previous(scope, key, parameter) {
      const last = await ctx.db
        .query("parameterChanges")
        .withIndex("by_parameter", (q) => q.eq("chainId", chainId).eq("scope", scope).eq("key", key).eq("parameter", parameter))
        .order("desc")
        .first();
      return last?.current ?? null;
    },
  };
}

/**
 * A record already stored is skipped; the same key with another block hash aborts the mutation, which stops the import for the rebuild (README, "Reorg rebuild").
 * A block with more records than one page comes in parts (services/indexer/EXPORT.md, "Pages"), each applied here on its own: the checkpoint stays at the last
 * complete block until the part that ends the block, so a reorg check and a rewind work as for whole pages, and logs above the checkpoint are that block's parts.
 * `checkpoint` is the checkpoint the pull read before the block's first part; a page inside a split block needs it.
 */
export const applyPage = internalMutation({
  args: { chainId: v.number(), page: v.any(), checkpoint: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { chainId, page: raw, checkpoint }): Promise<{ applied: boolean; stale?: true }> => {
    const page = raw as ExportPage;
    const dep = await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique();
    if (!dep) throw new Error(`no deployment for chain ${chainId}`);
    const cp = await ctx.db.query("ingestCheckpoints").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique();
    const inBlock = page.after?.throughLogIndex !== undefined;
    const start = inBlock ? checkpoint : (page.after?.throughBlock ?? null);
    if (start === undefined) throw new Error(`ingest ${chainId}: a page inside a split block needs the checkpoint it continues`);
    if ((cp?.throughBlock ?? null) !== start) return { applied: false };
    if (inBlock && BigInt(page.after!.throughBlock) <= BigInt(start ?? -1)) return { applied: false };
    if (!inBlock) {
      // Logs above the checkpoint are parts of a split block an earlier pull left unfinished, and the chain's newest log is one of them (block times never fall,
      // and they were stored last). Another hash for their block means that block changed since: the pull drops them first.
      const newest = await ctx.db.query("ingestedLogs").withIndex("by_chain_at", (q) => q.eq("chainId", chainId)).order("desc").first();
      const left = newest && BigInt(newest.blockNumber) > BigInt(cp?.throughBlock ?? -1) ? newest : null;
      if (left && page.blocks.find((b) => b.number === left.blockNumber)?.hash !== left.blockHash) return { applied: false, stale: true };
    }
    const times = blockTimes(page);
    const res = resolver(ctx, dep, await lendSpokesOf(ctx, dep));
    let listingChanged = false;
    const stored: IngestedLog[] = [];
    for (const r of page.records) {
      const existing = await ctx.db.query("ingestedLogs").withIndex("by_key", (q) => q.eq("key", r.key)).unique();
      if (existing) {
        if (existing.blockHash !== r.blockHash) throw new Error(`log ${r.key} arrived with another block hash: rebuild needed`);
        continue;
      }
      const d = await decodeRecord(r, times.get(r.blockNumber) ?? 0, res);
      const supplyUsd = d.log.wallet && d.log.kind === "AaveSpoke.Supply" ? await supplyUsdOfLog(ctx, d.log) : null;
      await ctx.db.insert("ingestedLogs", { ...d.log, args: d.log.args, ...(supplyUsd === null ? {} : { supplyUsd }) });
      stored.push(d.log as unknown as IngestedLog);
      if ([
        "RiskModule.MarketListed",
        "RiskModule.PoolListed",
        "RiskModule.MarketActivated",
        "RiskModule.DebtReserveSet",
        "RiskModule.DebtReserveRemoved",
      ].includes(r.kind)) listingChanged = true;
      if (d.log.wallet) {
        await noteFirstSeen(ctx, d.log.wallet, d.log.at, "onchain");
        await awardQuestForLog(ctx, d.log.wallet, d.log.kind, d.log.at);
        await activateReferral(ctx, d.log.wallet, { log: d.log.kind }, d.log.at);
        await addSupplyVolume(ctx, d.log.wallet, supplyUsd ?? 0, d.log.at);
      }
      await notifyForLog(ctx, d.log);
      if (d.account) {
        const found = await ctx.db.query("accounts").withIndex("by_key", (q) => q.eq("chainId", chainId).eq("spoke", d.account!.spoke).eq("proxy", d.account!.proxy)).unique();
        if (!found) await ctx.db.insert("accounts", { chainId, ...d.account, blockNumber: r.blockNumber });
      }
      await recordLoopLog(ctx, dep, r, d.log.at);
      await recordShareLog(ctx, chainId, r, d.log.at);
      for (const c of d.changes) await ctx.db.insert("parameterChanges", { chainId, ...c, at: d.log.at, blockNumber: r.blockNumber, txHash: r.txHash, source: r.kind });
      if (d.listing) await listingEvent(ctx, chainId, d.listing, r.blockNumber);
      if (r.kind === "MarketRegistry.MarketRegistered" && !/^0x0{40}$/.test(String(r.args.pool))) {
        await ctx.scheduler.runAfter(0, internal.ingest.poolHistory.backfill, { chainId, pool: String(r.args.pool).toLowerCase(), listedBlock: r.blockNumber });
      }
    }
    await recordWalletActivity(ctx, stored);
    if (listingChanged) await ctx.scheduler.runAfter(0, internal.listing.load.revalidate, {});
    // A part that ends inside its block leaves the checkpoint at the last complete block; the part that ends the block moves it.
    if (page.next?.throughLogIndex !== undefined) return { applied: true };
    const row = {
      chainId,
      throughBlock: page.toBlock,
      throughBlockHash: page.toBlockHash,
      schemaVersion: page.schemaVersion,
      lastPageHash: page.pageHash,
      seriesThroughTime: cp?.seriesThroughTime ?? -1,
      ...(cp?.seriesSchemaVersion === undefined ? {} : { seriesSchemaVersion: cp.seriesSchemaVersion }),
      updatedAt: Date.now(),
    };
    if (cp) await ctx.db.replace(cp._id, row);
    else await ctx.db.insert("ingestCheckpoints", row);
    const from = start === null ? 0n : BigInt(start) + 1n;
    const to = BigInt(page.toBlock);
    if (to / HISTORY_EVERY > (from - 1n) / HISTORY_EVERY || from === 0n) {
      await ctx.db.insert("ingestCheckpointHistory", { chainId, throughBlock: page.toBlock, throughBlockHash: page.toBlockHash });
    }
    return { applied: true };
  },
});

async function listingEvent(ctx: MutationCtx, chainId: number, l: { operationId: string; salt?: string; executed: boolean }, block: string) {
  const op = await ctx.db.query("listingOperations").withIndex("by_op", (q) => q.eq("chainId", chainId).eq("operationId", l.operationId)).unique();
  if (!l.executed) {
    if (!op && l.salt && !/^0x0{64}$/.test(l.salt)) await ctx.db.insert("listingOperations", { chainId, operationId: l.operationId, salt: l.salt, status: "scheduled", updatedAt: Date.now() });
    return;
  }
  if (!op || op.status !== "scheduled") return; // no salt, or a later call of the same batch
  await ctx.db.patch(op._id, { status: "executed", executedBlock: block, updatedAt: Date.now() });
  await ctx.scheduler.runAfter(0, internal.listing.load.loadMetadata, { chainId, operationId: l.operationId });
}

async function upsertSeries(ctx: MutationCtx, r: SeriesRecord, source: "live" | "history") {
  const existing = await ctx.db
    .query("series")
    .withIndex("by_bucket", (q) => q.eq("scopeKind", r.scopeKind).eq("scopeKey", r.scopeKey).eq("resolution", r.resolution).eq("bucketStart", r.bucketStart).eq("source", source))
    .unique();
  const values = existing && source === "history" ? mergeValues(r.scopeKind, existing.values, r.values) : { ...r.values };
  const row = { chainId: r.chainId, scopeKind: r.scopeKind, scopeKey: r.scopeKey, resolution: r.resolution, bucketStart: r.bucketStart, source, blockNumber: r.blockNumber, values };
  if (existing) await ctx.db.replace(existing._id, row);
  else await ctx.db.insert("series", row);
}

export const applyV2Replay = internalMutation({
  args: { chainId: v.number(), records: v.any() },
  handler: async (ctx, { chainId, records }) => {
    const deployment = await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique();
    const integrations = new Set(deployment?.integrations?.filter((i) => i.kind === "uniswap-v2").map((i) => i.integrationId));
    const markets = await ctx.db.query("markets").withIndex("by_key", (q) => q.eq("chainId", chainId)).collect();
    const keys = new Set(markets.filter((m) => integrations.has(m.integrationId)).map(poolSeriesKey));
    const written: SeriesRecord[] = [];
    for (const row of records as SeriesRecord[]) {
      if (row.chainId !== chainId || row.scopeKind !== "pool" || !keys.has(row.scopeKey)) continue;
      await upsertSeries(ctx, row, "live");
      written.push(row);
    }
    await notePoolHours(ctx, written);
    return written.length;
  },
});

/** The current-row refreshes in `applySeriesPage` compare block numbers, so replayed old buckets never overwrite newer rows. */
export const resetSeriesCursor = internalMutation({
  args: { chainId: v.number(), version: v.number() },
  handler: async (ctx, { chainId, version }) => {
    const cp = await ctx.db.query("ingestCheckpoints").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique();
    if (!cp || cp.seriesSchemaVersion === version) return { reset: false };
    await ctx.db.patch(cp._id, { seriesThroughTime: -1, seriesSchemaVersion: version, updatedAt: Date.now() });
    return { reset: true };
  },
});

export const applySeriesPage = internalMutation({
  args: { chainId: v.number(), page: v.any() },
  handler: async (ctx, { chainId, page: raw }) => {
    const page = raw as SeriesExportPage;
    const cp = await ctx.db.query("ingestCheckpoints").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique();
    if (!cp || cp.seriesThroughTime !== (page.after?.throughTime ?? -1)) return { applied: false };
    for (const r of page.records) {
      await upsertSeries(ctx, r, "live");
      // Market scope keys are `chainId:integrationId:marketId…`: each integration's RiskModule numbers its own markets.
      if (r.scopeKind === "marketReserve" && r.resolution === "hour") {
        const [, integration, marketId, spoke, reserveId] = r.scopeKey.split(":") as [string, string, string, string, string];
        const integrationId = Number(integration);
        const row = { chainId, integrationId, marketId, spoke, reserveId, debt: r.values.debt ?? "0", borrowers: Number(r.values.borrowers ?? "0"), blockNumber: r.blockNumber, updatedAt: Date.now() };
        const existing = (
          await ctx.db
            .query("marketReserveDebt")
            .withIndex("by_market", (q) => q.eq("chainId", chainId).eq("integrationId", integrationId).eq("marketId", marketId))
            .collect()
        ).find((d) => d.spoke === spoke && d.reserveId === reserveId);
        if (!existing) await ctx.db.insert("marketReserveDebt", row);
        else if (BigInt(existing.blockNumber) <= BigInt(r.blockNumber)) await ctx.db.replace(existing._id, row);
      }
      // The sampler writes a market's debt reserves only while they carry debt, next to the market's own point of the same block; a debt row older than that point was repaid or liquidated since.
      if (r.scopeKind === "market" && r.resolution === "hour") {
        const [, integration, marketId] = r.scopeKey.split(":") as [string, string, string];
        const debts = await ctx.db
          .query("marketReserveDebt")
          .withIndex("by_market", (q) => q.eq("chainId", chainId).eq("integrationId", Number(integration)).eq("marketId", marketId))
          .collect();
        for (const d of debts) if (BigInt(d.blockNumber) < BigInt(r.blockNumber)) await ctx.db.delete(d._id);
      }
      if (r.scopeKind === "position" && r.resolution === "day") {
        const [, spoke, proxy] = r.scopeKey.split(":") as [string, string, string];
        const account = await ctx.db.query("accounts").withIndex("by_key", (q) => q.eq("chainId", chainId).eq("spoke", spoke).eq("proxy", proxy)).unique();
        const row = {
          chainId,
          spoke,
          proxy,
          ...walletField(account?.wallet),
          integrationId: Number(r.values.integrationId ?? account?.integrationId ?? 0),
          marketId: r.values.marketId ?? "0",
          collateralUnits: r.values.collateralUnits ?? "0",
          collateralUsd8: r.values.collateralUsd8 ?? "0",
          debtUsd8: r.values.debtUsd8 ?? "0",
          blockNumber: r.blockNumber,
          updatedAt: Date.now(),
        };
        const existing = await ctx.db.query("positions").withIndex("by_key", (q) => q.eq("chainId", chainId).eq("spoke", spoke).eq("proxy", proxy)).unique();
        if (!existing) {
          const id = await ctx.db.insert("positions", row);
          await movePositionTotals(ctx, null, row, (await ctx.db.get(id))!._creationTime);
        } else if (BigInt(existing.blockNumber) <= BigInt(r.blockNumber)) {
          await ctx.db.replace(existing._id, row);
          await movePositionTotals(ctx, existing, row, existing._creationTime);
        }
      }
    }
    await ctx.db.patch(cp._id, { seriesThroughTime: page.next.throughTime, updatedAt: Date.now() });
    await notePoolHours(ctx, page.records);
    return { applied: true };
  },
});

export const poolBackfill = internalMutation({
  args: { chainId: v.number(), pool: v.string(), fromBlock: v.string(), listedBlock: v.string() },
  handler: async (ctx, a) => {
    const found = await ctx.db.query("poolBackfills").withIndex("by_pool", (q) => q.eq("chainId", a.chainId).eq("pool", a.pool)).unique();
    if (found) return found;
    const row = { ...a, throughBlock: (BigInt(a.fromBlock) - 1n).toString(), updatedAt: Date.now() };
    await ctx.db.insert("poolBackfills", row);
    return row;
  },
});

export const applyPoolHistory = internalMutation({
  args: { chainId: v.number(), pool: v.string(), fromBlock: v.string(), toBlock: v.string(), records: v.any() },
  handler: async (ctx, a) => {
    const progress = await ctx.db.query("poolBackfills").withIndex("by_pool", (q) => q.eq("chainId", a.chainId).eq("pool", a.pool)).unique();
    if (!progress || BigInt(progress.throughBlock) + 1n !== BigInt(a.fromBlock)) return { applied: false };
    for (const r of a.records as SeriesRecord[]) await upsertSeries(ctx, r, "history");
    await notePoolHours(ctx, a.records as SeriesRecord[]);
    await ctx.db.patch(progress._id, { throughBlock: a.toBlock, updatedAt: Date.now() });
    return { applied: true };
  },
});

export async function logsAbove(ctx: QueryCtx, chainId: number, throughBlock: string, batch: number): Promise<Doc<"ingestedLogs">[]> {
  const through = BigInt(throughBlock);
  const above: Doc<"ingestedLogs">[] = [];
  let floorAt: number | null = null;
  for await (const l of ctx.db.query("ingestedLogs").withIndex("by_chain_at", (q) => q.eq("chainId", chainId)).order("desc")) {
    if (BigInt(l.blockNumber) > through) {
      // A block's time never falls below an earlier block's: a log above the block is never older than one below it.
      if (floorAt !== null && l.at < floorAt) break;
      above.push(l);
      if (above.length >= batch) break;
    } else if (floorAt === null) floorAt = l.at;
    else if (l.at < floorAt) break;
  }
  return above;
}

/** Rewinds a chain to a checkpoint whose hash still matches Convex's RPC: deletes up to `batch` logs above it, with the activity rows, parameter changes and account a log made and everything else `applyPage` derived from it (its notification, quest and fee points, supply volume, first sign and referral activation: lib/rewindDerived.ts), and moves the checkpoint once none remain. */
export const rewind = internalMutation({
  args: { chainId: v.number(), throughBlock: v.string(), throughBlockHash: v.string(), batch: v.number() },
  handler: async (ctx, { chainId, throughBlock, throughBlockHash, batch }) => {
    const later = (b: string) => BigInt(b) > BigInt(throughBlock);
    const rewound = (x: Doc<"ingestedLogs">) => x.chainId === chainId && later(x.blockNumber);
    const now = Date.now();
    const above = await logsAbove(ctx, chainId, throughBlock, batch);
    for (const l of above) {
      for (const a of await ctx.db.query("walletActivity").withIndex("by_key", (q) => q.eq("key", l.key)).collect()) await ctx.db.delete(a._id);
      for (const c of await ctx.db.query("parameterChanges").withIndex("by_chain_tx", (q) => q.eq("chainId", chainId).eq("txHash", l.txHash)).collect()) {
        if (later(c.blockNumber)) await ctx.db.delete(c._id);
      }
      if (l.kind === "AaveAdapter.AccountCreated" && typeof l.args?.account === "string") {
        const proxy = (l.args.account as string).toLowerCase();
        for (const a of await ctx.db.query("accounts").withIndex("by_proxy", (q) => q.eq("chainId", chainId).eq("proxy", proxy)).collect()) {
          if (later(a.blockNumber)) await ctx.db.delete(a._id);
        }
      }
      await ctx.db.delete(l._id);
      // Its notification, points, supply volume, first sign and referral activation (lib/rewindDerived.ts).
      await undoDerivedOfLog(ctx, l, rewound, now);
    }
    if (above.length > 0) return { done: false };
    await rewindLoopRows(ctx, chainId, throughBlock);
    await rewindShareRows(ctx, chainId, throughBlock);
    for (const h of (await ctx.db.query("ingestCheckpointHistory").withIndex("by_chain_block", (q) => q.eq("chainId", chainId)).collect()).filter((h) => BigInt(h.throughBlock) > BigInt(throughBlock))) await ctx.db.delete(h._id);
    const cp = await ctx.db.query("ingestCheckpoints").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique();
    if (cp) await ctx.db.patch(cp._id, { throughBlock, throughBlockHash, updatedAt: Date.now() });
    return { done: true };
  },
});
