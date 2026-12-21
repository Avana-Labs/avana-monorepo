// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// What the market risk score (lib/riskScore.ts) reads for a collateral market. The hourly job scores every market in
// one transaction, so a reader keeps what markets share (the chain's manifest, a pool's hourly buckets) and reads it
// once. A page whose stored score is from an older model scores its one market with the same reader.

import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { type MarketDoc, type World, lastPoolState, poolPricing, symbolOf } from "../model.ts";
import { POOL_CONTRACT_KINDS, heldTvlUsd, poolAddressOfKey } from "../poolBalances.ts";
import { type StoredPoint, combineSources } from "./charts.ts";
import { chainMarketKey, poolSeriesKey } from "./format.ts";
import { latestPrice } from "./poolBands.ts";
import { poolTvlUsd } from "./poolKeyStats.ts";
import { bandHeadroomPct } from "./riskModule.ts";
import { type RiskScore, atRiskDebtShare, pairKindOf, scoreMarket } from "./riskScore.ts";

const WEEK_MS = 7 * 86_400_000;
/** Newest hourly buckets that carry a pool's latest price and amounts. */
const POOL_BUCKETS = 48;

interface ChainFacts {
  readonly kinds: ReadonlyMap<number, string>;
  readonly heartbeats: ReadonlyMap<string, number>;
}

/** The shortest heartbeat of the price feeds behind an LP price, seconds; null when the manifest lists none of them. */
function heartbeatOf(round: Doc<"oracleRounds"> | null, heartbeats: ReadonlyMap<string, number>): number | null {
  const known = (round?.legs ?? []).map((leg) => heartbeats.get(leg.source.toLowerCase())).filter((s): s is number => s !== undefined);
  return known.length > 0 ? Math.min(...known) : null;
}

/** Scores markets of `w` as of `now` (ms). */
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
  /** The pool's liquidity, as the page's Key Statistics value it (lib/poolKeyStats.ts), from its newest buckets. */
  const depthUsd = async (m: MarketDoc, kind: string | undefined, buckets: Doc<"series">[]): Promise<number | null> => {
    const pricing = poolPricing(w, m);
    if (kind === "uniswap-v2") return poolTvlUsd(lastPoolState(combineSources("pool", buckets as StoredPoint[])), pricing, true);
    if (kind && POOL_CONTRACT_KINDS.has(kind)) {
      const row = await ctx.db.query("poolBalances").withIndex("by_pool", (q) => q.eq("chainId", m.chainId).eq("pool", poolAddressOfKey(m.pool))).unique();
      return heldTvlUsd(row ? [row.balance0, row.balance1] : null, pricing);
    }
    const last = buckets.find((p) => p.source === "live" && p.values.tvl0 !== undefined && p.values.tvl1 !== undefined);
    return heldTvlUsd(last ? [last.values.tvl0!, last.values.tvl1!] : null, pricing);
  };

  return async (m) => {
    const [{ kinds, heartbeats }, buckets, round, positions, rollups] = await Promise.all([
      chainFacts(m.chainId),
      poolBuckets(m),
      ctx.db.query("oracleRounds").withIndex("by_key", (q) => q.eq("chainId", m.chainId).eq("address", m.lpOracle)).unique(),
      ctx.db
        .query("positions")
        .withIndex("by_market", (q) => q.eq("chainId", m.chainId).eq("integrationId", m.integrationId).eq("marketId", m.marketId))
        .collect(),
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
      // A frozen or paused reserve is what the old Hub pause was.
      pauseState: m.paused ? 2 : m.frozen ? 1 : 0,
      atRiskDebtShare: atRiskDebtShare(positions, m.collateralFactorBps),
      badDebtUsd7d: rollups.reduce((acc, r) => acc + (r.values.badDebtUsd ?? 0), 0),
    });
  };
}
