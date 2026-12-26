// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Oracle details of a detail page, as Avana prices on chain:
// - An asset (Lend or CDP debt reserve) is priced by its Spoke's AaveOracle from the reserve's price source
//   (`AaveOracle.getReserveSource`): on the test networks the token's primary Chainlink feed, GHO a fixed $1 source.
// - An LP vault token is priced by its market's LPOracle (immutable): token0's and token1's prices from its reference
//   Spoke's AaveOracle, the fair square-root price of the two clamped to the band, and the value of the amounts one
//   vault token holds there. It reads no round time; the time shown is the older of its two sources' latest rounds.
// - Price sources change only through Aave governance: `Spoke.updateReservePriceSource` is restricted by the Spoke's
//   AccessManager to one role, which the Aave governance executor holds.
// The sampler (ingest/sampler.ts `refresh`) reads it with its snapshot, from the same remembered answers; `storeReads`
// keeps it in `oracleSources` and `oracleRounds`.
//
//   oracle.config({ chainId, scope, slug })          → OracleConfig | null  (null: no such page, or not read yet)
//   oracle.history({ chainId, scope, slug, range })  → { t, priceUsd }[]   the oracle price the indexer's hourly sampler
//     recorded (t in seconds): a Hub asset's Lend Spoke oracle price (`hubAsset.priceUsd8`; a debt reserve reads its
//     Hub asset's), a market's LPOracle answer (`market.acceptedPrice`). Hourly buckets up to 7 days, daily beyond.

import { v } from "convex/values";
import { parseAbi, toFunctionSelector } from "viem";
import { type ViewClient, some } from "@avana/services-common/views";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { type ActionCtx, internalMutation, query, type QueryCtx } from "./_generated/server";
import { combineSources } from "./lib/charts.ts";
import { chainMarketKey } from "./lib/format.ts";
import { hubAssetKey } from "./lib/pages.ts";
import { scopePoints } from "./model.ts";

const spokeAbi = parseAbi(["function ORACLE() view returns (address)", "function authority() view returns (address)"]);
const sourceAbi = parseAbi(["function getReserveSource(uint256 reserveId) view returns (address)"]);
const accessManagerAbi = parseAbi([
  "function getTargetFunctionRole(address target, bytes4 selector) view returns (uint64)",
  "function hasRole(uint64 roleId, address account) view returns (bool, uint32)",
]);
const feedAbi = parseAbi([
  "function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)",
  "function decimals() view returns (uint8)",
  "function description() view returns (string)",
  "function aggregator() view returns (address)",
]);
const lpOracleAbi = parseAbi([
  "function latestAnswer() view returns (int256)",
  "function decimals() view returns (uint8)",
  "function description() view returns (string)",
  "function aaveOracle() view returns (address)",
  "function referenceSpoke() view returns (address)",
  "function reserveIds() view returns (uint256, uint256)",
  "function tokens() view returns (address, address)",
]);
/** The Aave V4 Spoke function that sets a reserve's price source (`restricted`). */
export const PRICE_SOURCE_SELECTOR = toFunctionSelector("updateReservePriceSource(uint256,address)");
export const PRICE_SOURCE_FUNCTION = "Spoke.updateReservePriceSource";
export const LP_METHOD = "fair price from both token prices, clamped to the band";

type Hex = `0x${string}`;
const lower = (x: unknown) => String(x).toLowerCase();

export interface GovernedBy {
  readonly spoke: string;
  readonly accessManager: string;
  readonly roleId: string;
  /** The manifest's Aave governance executor when it holds the role; null when it does not or none is recorded. */
  readonly holder: string | null;
}

export interface SourceRead {
  readonly spoke: string;
  readonly reserveId: string;
  readonly aaveOracle: string;
  readonly source: string;
  readonly governedBy: GovernedBy | null;
}

export interface RoundRead {
  readonly address: string;
  readonly kind: "feed" | "lp";
  readonly answer: string | null;
  readonly decimals: number;
  readonly roundUpdatedAt: number | null;
  readonly description: string | null;
  readonly provider: string | null;
  readonly aaveOracle?: string;
  readonly legs?: readonly { token: string; reserveId: string; source: string }[];
  readonly governedBy?: GovernedBy | null;
}

/** A price source's provider: a Chainlink `EACAggregatorProxy` answers `aggregator()`; a fixed source says so. */
export function providerOf(hasAggregator: boolean, description: string | null): string | null {
  if (hasAggregator) return "Chainlink";
  return description && /\bfixed\b/i.test(description) ? "Fixed price" : null;
}

/** Each Spoke's AaveOracle and the governance of its price sources. */
async function readSpokes(client: ViewClient, spokes: readonly string[], executor: string | undefined) {
  const first = await some(client, spokes.flatMap((s) => [{ address: s as Hex, abi: spokeAbi, functionName: "ORACLE" }, { address: s as Hex, abi: spokeAbi, functionName: "authority" }]));
  const managers = spokes.map((_, i) => (first[i * 2 + 1] ? lower(first[i * 2 + 1]) : null));
  const roles = await some(
    client,
    spokes.flatMap((s, i) => (managers[i] ? [{ address: managers[i] as Hex, abi: accessManagerAbi, functionName: "getTargetFunctionRole", args: [s, PRICE_SOURCE_SELECTOR] }] : [])),
  );
  let r = 0;
  const roleOf = spokes.map((_, i) => (managers[i] ? ((roles[r++] as bigint | null | undefined) ?? null) : null));
  const held = await some(
    client,
    spokes.flatMap((_, i) => (managers[i] && roleOf[i] !== null && executor ? [{ address: managers[i] as Hex, abi: accessManagerAbi, functionName: "hasRole", args: [roleOf[i], executor] }] : [])),
  );
  let h = 0;
  return new Map(
    spokes.map((s, i) => {
      const manager = managers[i];
      const role = roleOf[i] ?? null;
      const holds = manager && role !== null && executor ? ((held[h++] as readonly [boolean, number] | null)?.[0] ?? false) : false;
      const governedBy: GovernedBy | null = manager && role !== null ? { spoke: s, accessManager: manager, roleId: role.toString(10), holder: holds ? lower(executor) : null } : null;
      return [s, { aaveOracle: first[i * 2] ? lower(first[i * 2]) : null, governedBy }];
    }),
  );
}

/** Reads every reserve's price source, every source's latest round and every LPOracle. */
export async function readOracles(
  client: ViewClient,
  dep: Doc<"deployments">,
  reserves: readonly { spoke: string; reserveId: string }[],
  lpOracles: readonly string[],
): Promise<{ sources: SourceRead[]; rounds: RoundRead[] }> {
  const lps = [...new Set(lpOracles.map(lower))];
  const lpReads = await some(
    client,
    lps.flatMap((o) => (["latestAnswer", "decimals", "description", "aaveOracle", "referenceSpoke", "reserveIds", "tokens"] as const).map((functionName) => ({ address: o as Hex, abi: lpOracleAbi, functionName }))),
  );
  const lp = lps.map((address, i) => {
    const [answer, decimals, description, aaveOracle, referenceSpoke, reserveIds, tokens] = lpReads.slice(i * 7, i * 7 + 7) as [
      bigint | null, number | null, string | null, string | null, string | null, readonly [bigint, bigint] | null, readonly [string, string] | null,
    ];
    return { address, answer, decimals, description, aaveOracle: aaveOracle ? lower(aaveOracle) : null, referenceSpoke: referenceSpoke ? lower(referenceSpoke) : null, reserveIds, tokens };
  });
  const spokes = [...new Set([...reserves.map((r) => lower(r.spoke)), ...lp.flatMap((o) => (o.referenceSpoke ? [o.referenceSpoke] : []))])];
  const spokeInfo = await readSpokes(client, spokes, dep.aaveGovernanceExecutor);

  const keyed = [
    ...reserves.flatMap((r) => {
      const oracle = spokeInfo.get(lower(r.spoke))?.aaveOracle;
      return oracle ? [{ oracle, reserveId: r.reserveId }] : [];
    }),
    ...lp.flatMap((o) => (o.aaveOracle && o.reserveIds ? o.reserveIds.map((id) => ({ oracle: o.aaveOracle!, reserveId: id.toString(10) })) : [])),
  ];
  const found = await some(client, keyed.map((k) => ({ address: k.oracle as Hex, abi: sourceAbi, functionName: "getReserveSource", args: [BigInt(k.reserveId)] })));
  const sourceOf = new Map(keyed.map((k, i) => [`${k.oracle}:${k.reserveId}`, found[i] ? lower(found[i]) : null]));

  const sources: SourceRead[] = reserves.flatMap((r) => {
    const info = spokeInfo.get(lower(r.spoke));
    const source = info?.aaveOracle ? sourceOf.get(`${info.aaveOracle}:${r.reserveId}`) : null;
    return info?.aaveOracle && source ? [{ spoke: lower(r.spoke), reserveId: r.reserveId, aaveOracle: info.aaveOracle, source, governedBy: info.governedBy }] : [];
  });

  const feeds = [...new Set([...sourceOf.values()].filter((x): x is string => x !== null))];
  const feedReads = await some(client, feeds.flatMap((f) => (["latestRoundData", "decimals", "description", "aggregator"] as const).map((functionName) => ({ address: f as Hex, abi: feedAbi, functionName }))));
  const rounds: RoundRead[] = feeds.map((address, i) => {
    const [round, decimals, description, aggregator] = feedReads.slice(i * 4, i * 4 + 4) as [readonly [bigint, bigint, bigint, bigint, bigint] | null, number | null, string | null, string | null];
    const provider = providerOf(aggregator !== null, description);
    return {
      address,
      kind: "feed",
      answer: round ? round[1].toString(10) : null,
      decimals: decimals === null ? 8 : Number(decimals),
      // A fixed source answers the current block's time: it has no rounds.
      roundUpdatedAt: round && provider !== "Fixed price" ? Number(round[3]) : null,
      description,
      provider,
    };
  });
  for (const o of lp) {
    const legs = o.aaveOracle && o.reserveIds && o.tokens
      ? o.reserveIds.flatMap((id, j) => {
        const source = sourceOf.get(`${o.aaveOracle}:${id.toString(10)}`);
        return source ? [{ token: lower(o.tokens![j]), reserveId: id.toString(10), source }] : [];
      })
      : [];
    rounds.push({
      address: o.address,
      kind: "lp",
      answer: o.answer === null ? null : o.answer.toString(10),
      decimals: o.decimals === null ? 8 : Number(o.decimals),
      roundUpdatedAt: olderRound(legs.map((l) => rounds.find((r) => r.address === l.source)?.roundUpdatedAt)),
      description: o.description,
      provider: "Avana LP oracle",
      ...(o.aaveOracle ? { aaveOracle: o.aaveOracle } : {}),
      legs,
      governedBy: o.referenceSpoke ? (spokeInfo.get(o.referenceSpoke)?.governedBy ?? null) : null,
    });
  }
  return { sources, rounds };
}

/** The older of two legs' round times; a fixed leg (null) does not age the price. Null when no leg has a round. */
export function olderRound(times: readonly (number | null | undefined)[]): number | null {
  const known = times.filter((t): t is number => typeof t === "number");
  return known.length > 0 ? Math.min(...known) : null;
}

/** One chain's oracle state as the sampler reads it: every Lend and debt reserve's source and every market's LPOracle. */
export function readChainOracles(client: ViewClient, dep: Doc<"deployments">, lendReserves: readonly { spoke: string; reserveId: string }[]) {
  const reserves = [...lendReserves, ...(dep.debtReserves ?? []).map((r) => ({ spoke: r.spoke, reserveId: r.reserveId }))];
  return readOracles(client, dep, reserves, (dep.markets ?? []).map((m) => m.lpOracle));
}

/** Stores the reads that differ from `before` (all of them without one). */
export async function storeOracles(ctx: ActionCtx, chainId: number, blockNumber: bigint, reads: Awaited<ReturnType<typeof readOracles>>, before: Awaited<ReturnType<typeof readOracles>> | null): Promise<void> {
  const known = new Set([...(before?.sources ?? []), ...(before?.rounds ?? [])].map((r) => JSON.stringify(r)));
  const sources = reads.sources.filter((r) => !known.has(JSON.stringify(r)));
  const rounds = reads.rounds.filter((r) => !known.has(JSON.stringify(r)));
  if (sources.length + rounds.length === 0) return;
  await ctx.runMutation(internal.oracle.storeReads, { chainId, blockNumber: blockNumber.toString(10), sources, rounds: rounds as never });
}

const governed = v.union(v.null(), v.object({ spoke: v.string(), accessManager: v.string(), roleId: v.string(), holder: v.union(v.string(), v.null()) }));

/** Upserts the reads. `storeOracles` sends only the ones that differ from the last read, so each is written. */
export const storeReads = internalMutation({
  args: {
    chainId: v.number(),
    blockNumber: v.string(),
    sources: v.array(v.object({ spoke: v.string(), reserveId: v.string(), aaveOracle: v.string(), source: v.string(), governedBy: governed })),
    rounds: v.array(
      v.object({
        address: v.string(),
        kind: v.union(v.literal("feed"), v.literal("lp")),
        answer: v.union(v.string(), v.null()),
        decimals: v.number(),
        roundUpdatedAt: v.union(v.number(), v.null()),
        description: v.union(v.string(), v.null()),
        provider: v.union(v.string(), v.null()),
        aaveOracle: v.optional(v.string()),
        legs: v.optional(v.array(v.object({ token: v.string(), reserveId: v.string(), source: v.string() }))),
        governedBy: v.optional(governed),
      }),
    ),
  },
  handler: async (ctx, { chainId, blockNumber, sources, rounds }) => {
    const updatedAt = Date.now();
    for (const s of sources) {
      const row = { chainId, ...s, blockNumber, updatedAt };
      const existing = await ctx.db.query("oracleSources").withIndex("by_key", (q) => q.eq("chainId", chainId).eq("spoke", s.spoke).eq("reserveId", s.reserveId)).unique();
      if (!existing) await ctx.db.insert("oracleSources", row);
      else await ctx.db.replace(existing._id, row);
    }
    for (const r of rounds) {
      const row = { chainId, ...r, blockNumber, updatedAt };
      const existing = await ctx.db.query("oracleRounds").withIndex("by_key", (q) => q.eq("chainId", chainId).eq("address", r.address)).unique();
      if (!existing) await ctx.db.insert("oracleRounds", row);
      else await ctx.db.replace(existing._id, row);
    }
  },
});

// ---- Queries ----

export interface OracleSourceView {
  readonly priceSource: string;
  readonly provider: string | null;
  readonly description: string | null;
  readonly priceUsd: number | null;
  /** The source's latest round time, ms; null for a fixed source or before the first read. */
  readonly updatedAt: number | null;
  /** The feed's heartbeat from the release manifest, seconds; null when the manifest does not list the feed. */
  readonly heartbeatSeconds: number | null;
}

export interface AssetOracleConfig extends OracleSourceView {
  readonly kind: "asset";
  readonly aaveOracle: string;
  readonly governedBy: GovernedBy | null;
}

export interface LpOracleConfig {
  readonly kind: "lp";
  readonly lpOracle: string;
  readonly description: string | null;
  /** The LPOracle's answer: one vault token in USD. */
  readonly priceUsd: number | null;
  /** The AaveOracle of the reference Spoke the token prices come from. */
  readonly aaveOracle: string | null;
  readonly tokens: readonly (OracleSourceView & { readonly token: string; readonly symbol: string | null; readonly reserveId: string })[];
  readonly method: typeof LP_METHOD;
  /** The time of the leg that goes stale first (`firstStaleLeg`), ms; the LPOracle round time when no leg has a heartbeat. */
  readonly updatedAt: number | null;
  /** That leg's own heartbeat (release manifest), seconds; null when no leg lists one. */
  readonly heartbeatSeconds: number | null;
  readonly governedBy: GovernedBy | null;
  /** What one vault token holds: 10^decimals of liquidity across the band's ticks, tokens in pool order. */
  readonly unit?: { readonly decimals: number; readonly tokens: readonly string[]; readonly tokenDecimals: readonly number[]; readonly tickLower: number; readonly tickUpper: number };
}

export type OracleConfig = AssetOracleConfig | LpOracleConfig;
export type OracleScope = "lend" | "borrowAsset" | "borrowPool" | "loop";

const priceOf = (r: Doc<"oracleRounds"> | null | undefined): number | null => (r?.answer ? Number(BigInt(r.answer)) / 10 ** r.decimals : null);
const ms = (sec: number | null | undefined) => (sec === null || sec === undefined ? null : sec * 1000);
const roundOf = (ctx: QueryCtx, chainId: number, address: string) => ctx.db.query("oracleRounds").withIndex("by_key", (q) => q.eq("chainId", chainId).eq("address", address)).unique();

/** The manifest's heartbeat of each price feed on the chain, seconds, by lower-case address. */
async function heartbeatsOf(ctx: QueryCtx, chainId: number): Promise<Map<string, number>> {
  const d = await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique();
  return new Map((d?.feeds ?? []).map((f) => [f.feed.toLowerCase(), f.heartbeatSeconds]));
}

function sourceView(address: string, r: Doc<"oracleRounds"> | null, heartbeats: Map<string, number>): OracleSourceView {
  return {
    priceSource: address,
    provider: r?.provider ?? null,
    description: r?.description ?? null,
    priceUsd: priceOf(r),
    updatedAt: ms(r?.roundUpdatedAt),
    heartbeatSeconds: heartbeats.get(address.toLowerCase()) ?? null,
  };
}

async function assetConfig(ctx: QueryCtx, chainId: number, spoke: string, reserveId: string): Promise<AssetOracleConfig | null> {
  const src = await ctx.db.query("oracleSources").withIndex("by_key", (q) => q.eq("chainId", chainId).eq("spoke", spoke).eq("reserveId", reserveId)).unique();
  if (!src) return null;
  const view = sourceView(src.source, await roundOf(ctx, chainId, src.source), await heartbeatsOf(ctx, chainId));
  return { kind: "asset", aaveOracle: src.aaveOracle, ...view, governedBy: src.governedBy };
}

async function scopeRow(ctx: QueryCtx, chainId: number, scope: OracleScope, slug: string) {
  const own = <T extends { chainId: number }>(rows: T[]) => rows.find((r) => r.chainId === chainId) ?? null;
  if (scope === "lend") return { scope, row: own(await ctx.db.query("hubAssets").withIndex("by_slug", (q) => q.eq("slug", slug)).collect()) } as const;
  if (scope === "borrowAsset") return { scope, row: own(await ctx.db.query("spokeReserves").withIndex("by_slug", (q) => q.eq("slug", slug)).collect()) } as const;
  return { scope, row: own(await ctx.db.query("markets").withIndex("by_slug", (q) => q.eq("slug", slug)).collect()) } as const;
}

/**
 * The leg that goes stale first: the earliest update time plus its own heartbeat. An LP's price is stale once either
 * leg is older than its own feed's heartbeat, so the panel shows that leg's time against that leg's heartbeat. Pairing
 * the older leg's time with the other leg's shorter heartbeat called every USDC/WETH LP stale: Chainlink's Sepolia
 * USDC/USD answers daily, ETH/USD hourly. Null when no leg has both a time and a heartbeat.
 */
export function firstStaleLeg(
  legs: readonly { updatedAt: number | null; heartbeatSeconds: number | null }[],
): { updatedAt: number; heartbeatSeconds: number } | null {
  let first: { updatedAt: number; heartbeatSeconds: number } | null = null;
  for (const { updatedAt, heartbeatSeconds } of legs) {
    if (updatedAt == null || heartbeatSeconds == null) continue;
    if (!first || updatedAt + heartbeatSeconds * 1000 < first.updatedAt + first.heartbeatSeconds * 1000) first = { updatedAt, heartbeatSeconds };
  }
  return first;
}

export async function oracleConfig(ctx: QueryCtx, a: { chainId: number; scope: OracleScope; slug: string }): Promise<OracleConfig | null> {
  const hit = await scopeRow(ctx, a.chainId, a.scope, a.slug);
  if (!hit.row) return null;
  if (hit.scope === "lend") return assetConfig(ctx, a.chainId, hit.row.lend.spoke, hit.row.lend.reserveId);
  if (hit.scope === "borrowAsset") return assetConfig(ctx, a.chainId, hit.row.spoke, hit.row.reserveId);
  const m = hit.row as Doc<"markets">;
  const round = await roundOf(ctx, a.chainId, m.lpOracle);
  if (!round) return null;
  const heartbeats = await heartbeatsOf(ctx, a.chainId);
  const tokens = [];
  for (const leg of round.legs ?? []) {
    const symbol = (await ctx.db.query("marketContent").withIndex("by_key", (q) => q.eq("scope", "token").eq("chainId", a.chainId).eq("key", leg.token)).unique())?.symbol ?? null;
    tokens.push({ token: leg.token, symbol, reserveId: leg.reserveId, ...sourceView(leg.source, await roundOf(ctx, a.chainId, leg.source), heartbeats) });
  }
  const due = firstStaleLeg(tokens);
  return {
    kind: "lp",
    lpOracle: m.lpOracle,
    description: round.description,
    priceUsd: priceOf(round),
    aaveOracle: round.aaveOracle ?? null,
    tokens,
    method: LP_METHOD,
    updatedAt: due?.updatedAt ?? ms(round.roundUpdatedAt),
    heartbeatSeconds: due?.heartbeatSeconds ?? null,
    governedBy: round.governedBy ?? null,
    unit: { decimals: m.unitDecimals, tokens: m.tokens, tokenDecimals: m.tokenDecimals, tickLower: m.bandLower, tickUpper: m.bandUpper },
  };
}

const scopeArg = v.union(v.literal("lend"), v.literal("borrowAsset"), v.literal("borrowPool"), v.literal("loop"));

export const config = query({
  args: { chainId: v.number(), scope: scopeArg, slug: v.string() },
  handler: (ctx, a): Promise<OracleConfig | null> => oracleConfig(ctx, a),
});

export const HISTORY_RANGES = { "24h": 86_400, "7d": 7 * 86_400, "30d": 30 * 86_400, "90d": 90 * 86_400, "1y": 365 * 86_400, all: Number.POSITIVE_INFINITY } as const;
export type HistoryRange = keyof typeof HISTORY_RANGES;

export interface OraclePricePoint {
  /** Bucket start, seconds. */
  readonly t: number;
  readonly priceUsd: number;
}

export async function oracleHistory(ctx: QueryCtx, a: { chainId: number; scope: OracleScope; slug: string; range: HistoryRange }): Promise<OraclePricePoint[]> {
  const hit = await scopeRow(ctx, a.chainId, a.scope, a.slug);
  if (!hit.row) return [];
  const span = HISTORY_RANGES[a.range];
  const resolution = span <= HISTORY_RANGES["7d"] ? "hour" : "day";
  // The chain's newest bucket, not the wall clock: a local chain's time can run ahead of it.
  const [kind, key, metric] =
    hit.scope === "lend"
      ? (["hubAsset", hubAssetKey(hit.row), "priceUsd8"] as const)
      : hit.scope === "borrowAsset"
        ? (["hubAsset", hubAssetKey({ chainId: a.chainId, hub: hit.row.hub, assetId: hit.row.assetId }), "priceUsd8"] as const)
        : (["market", chainMarketKey(hit.row as Doc<"markets">), "acceptedPrice"] as const);
  const newest = await ctx.db.query("series").withIndex("by_scope", (q) => q.eq("scopeKind", kind).eq("scopeKey", key).eq("resolution", resolution)).order("desc").first();
  if (!newest) return [];
  const from = Number.isFinite(span) ? newest.bucketStart - span : 0;
  const buckets = combineSources(kind, await scopePoints(ctx, kind, key, resolution, from));
  return [...buckets.entries()]
    .filter(([t, values]) => t >= from && values[metric] !== undefined && BigInt(values[metric]!) > 0n)
    .sort(([x], [y]) => x - y)
    .map(([t, values]) => ({ t, priceUsd: Number(BigInt(values[metric]!)) / 1e8 }));
}

export const history = query({
  args: { chainId: v.number(), scope: scopeArg, slug: v.string(), range: v.union(v.literal("24h"), v.literal("7d"), v.literal("30d"), v.literal("90d"), v.literal("1y"), v.literal("all")) },
  handler: (ctx, a): Promise<OraclePricePoint[]> => oracleHistory(ctx, a),
});
