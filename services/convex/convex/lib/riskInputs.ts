// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { type MarketDoc, type World, lastPoolState, poolPricing, symbolOf } from "../model.ts";
import { POOL_CONTRACT_KINDS, V4_SERIES_BUCKETS, heldTvlUsd, poolAddressOfKey, sampledHeldAmounts, seriesHeldAmounts, v4PoolKey } from "../poolBalances.ts";
import { type StoredPoint, combineSources } from "./charts.ts";
import { chainMarketKey, poolSeriesKey } from "./format.ts";
import { latestPrice } from "./poolBands.ts";
import { poolTvlUsd } from "./poolKeyStats.ts";
import { bandHeadroomPct } from "./riskModule.ts";
import { type RiskScore, pairKindOf, scoreMarket } from "./riskScore.ts";
import { marketRisk } from "./riskTotals.ts";

const WEEK_MS = 7 * 86_400_000;
/** Newest hourly buckets that carry a pool's latest price and amounts. */
const POOL_BUCKETS = V4_SERIES_BUCKETS;

interface ChainFacts {
  readonly kinds: ReadonlyMap<number, string>;
  readonly heartbeats: ReadonlyMap<string, number>;
}

function heartbeatOf(round: Doc<"oracleRounds"> | null, heartbeats: ReadonlyMap<string, number>): number | null {
  const known = (round?.legs ?? []).map((leg) => heartbeats.get(leg.source.toLowerCase())).filter((s): s is number => s !== undefined);
  return known.length > 0 ? Math.min(...known) : null;
}

export function marketScorer(ctx: QueryCtx, w: World, now: number): (m: MarketDoc) => Promise<RiskScore> {
  const chains = new Map<number, Promise<ChainFacts>>();
  const pools = new Map<string, Promise<Doc<"series">[]>>();
  const since = new Date(now - WEEK_MS).toISOString().slice(0, 10);

  const chainFacts = (chainId: number) => {
    const known = chains.get(chainId);
    if (known) return known;
    const read = ctx.db
      .query("deployments")
      .withIndex("by_chain", (q) => q.eq("chainId", chainId))
      .unique()
      .then((d) => ({
        kinds: new Map((d?.integrations ?? []).map((i) => [i.integrationId, i.kind as string])),
        heartbeats: new Map((d?.feeds ?? []).map((f) => [f.feed.toLowerCase(), f.heartbeatSeconds])),
      }));
    chains.set(chainId, read);
    return read;
  };
  const poolBuckets = (m: MarketDoc) => {
    const key = poolSeriesKey(m);
    const known = pools.get(key);
    if (known) return known;
    const read = ctx.db
      .query("series")
      .withIndex("by_scope", (q) => q.eq("scopeKind", "pool").eq("scopeKey", key).eq("resolution", "hour"))
      .order("desc")
      .take(POOL_BUCKETS);
    pools.set(key, read);
    return read;
  };
  const depthUsd = async (m: MarketDoc, kind: string | undefined, buckets: Doc<"series">[]): Promise<number | null> => {
    const pricing = poolPricing(w, m);
    if (kind === "uniswap-v2") return poolTvlUsd(lastPoolState(combineSources("pool", buckets as StoredPoint[])), pricing, true);
    if (kind && POOL_CONTRACT_KINDS.has(kind)) return heldTvlUsd(await sampledHeldAmounts(ctx, m.chainId, poolAddressOfKey(m.pool)), pricing);
    // A v4 pool: the indexer's amounts, else the sampler's reading of its liquidity.
    const indexed = seriesHeldAmounts(buckets);
    if (indexed || kind !== "uniswap-v4") return heldTvlUsd(indexed, pricing);
    return heldTvlUsd(await sampledHeldAmounts(ctx, m.chainId, v4PoolKey(m.pool)), pricing);
  };

  return async (m) => {
    const [{ kinds, heartbeats }, buckets, round, risk, rollups] = await Promise.all([
      chainFacts(m.chainId),
      poolBuckets(m),
      ctx.db.query("oracleRounds").withIndex("by_key", (q) => q.eq("chainId", m.chainId).eq("address", m.lpOracle)).unique(),
      marketRisk(ctx, m),
      ctx.db
        .query("dailyRollups")
        .withIndex("by_scope", (q) => q.eq("scopeKind", "market").eq("scopeKey", chainMarketKey(m)).gte("day", since))
        .collect(),
    ]);
    const { tick } = latestPrice(buckets);
    return scoreMarket({
      pair: pairKindOf(symbolOf(w, m.chainId, m.tokens[0] ?? ""), symbolOf(w, m.chainId, m.tokens[1] ?? "")),
      maxLtvBps: m.ltvBps,
      liquidationThresholdBps: m.collateralFactorBps,
      poolTvlUsd: await depthUsd(m, kinds.get(m.integrationId), buckets),
      rangeRoomPct: m.kind === "full-range" ? "full" : tick === null ? null : bandHeadroomPct(tick, m.bandLower, m.bandUpper),
      // The LP price's round time is the older of its two tokens' (oracle.ts).
      priceAgeSec: round?.roundUpdatedAt == null ? null : now / 1_000 - round.roundUpdatedAt,
      heartbeatSec: heartbeatOf(round, heartbeats),
      priceAvailable: m.priceAvailable,
      collateralRiskBps: m.collateralRiskBps,
      pauseState: m.paused ? 2 : m.frozen ? 1 : 0,
      atRiskDebtShare: risk.atRiskDebtShare,
      badDebtUsd7d: rollups.reduce((acc, r) => acc + (r.values.badDebtUsd ?? 0), 0),
    });
  };
}
