// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Made-up chart history for a testnet whose real samples cover only hours (seed/sepoliaHistory.ts writes it). Pure:
// the chain allowlist, a deterministic walk per scope, and the buckets of each charted scope before its first real
// sample, under the metric names and in the units the indexer writes (base units, RAY, 8-decimal USD, bps).
//
// Each series walks backwards from its value at the join (the first real sample, or the scope's current row while none
// is stored), so a chart meets its real samples without a step:
// - the walk is a mean-reverting random walk of the relative deviation from the join value, seeded by the scope key
//   (the same key and window give the same buckets); its mean drifts to at most ±`drift` 90 days back, it is clamped
//   to ±`bound`, and it is eased in over the `JOIN_HOURS` before the join;
// - Hub asset: supplied and utilization walk; owed = utilization × supplied, so borrowed ≤ supplied and the stored
//   utilization is owed / supplied; drawn and premium keep their split at the join and liquidity moves by supplied −
//   drawn; the drawn rate moves along the asset's rate curve by at most `RATE_MOVE_BPS` and the supply rate is the
//   Hub's formula;
// - Spoke slice: moves with its Hub asset (the Hub asset's walk), so its owed stays its share of the Hub's;
// - market: collateral walks; debt = loan-to-value × collateral, the ratio walking below 95 % of the collateral factor;
// - pool: swap fees per hour around the pool's first real day, at its first real price and liquidity;
// - prices, indexes, accrued fees, deficits, caps and counts keep their join value, and a value that is zero at the
//   join stays zero. So a scope joins where its real amount became what it is (`activeFrom`), not at its first sample:
//   a market nobody had used for its first days would otherwise show 90 flat days and then a step.
//
// THE SWITCH: with the Convex variable MARKET_FIXTURES=off nothing here can be written (`seedRefusal`). The web app's
// half is webapp/app/lib/market-fixtures.ts, whose comment lists how to turn off and how to delete both.

import type { DecimalString } from "@avana/services-common/export";
import { bucketStart } from "@avana/services-common/series";
import { RAY, supplyRateRay, utilizationBps } from "@avana/services-common/views";
import type { Values } from "./charts.ts";

const HOUR = 3_600;
const DAY = 86_400;

/** The only chains made-up history is written on: Ethereum Sepolia. */
export const SEED_CHAIN_IDS: ReadonlySet<number> = new Set([11_155_111]);

/** Mainnets, named in the refusal. */
const MAINNETS: Readonly<Record<number, string>> = { 1: "Ethereum", 10: "OP Mainnet", 137: "Polygon", 8453: "Base", 42161: "Arbitrum One" };

/**
 * Days of daily buckets (every range from 1W up reads days), and of hourly buckets: the 1D charts, the 24 h deltas and
 * sparklines, and the Loop rate history (9 days of hours) read hours.
 */
export const SEED_DAYS = 90;
export const SEED_HOURLY_DAYS = 10;

/** The scopes a detail chart draws. */
export type SeedKind = "hubAsset" | "hubAssetSpoke" | "market" | "pool";

export interface SeedBucket {
  readonly resolution: "hour" | "day";
  readonly bucketStart: number;
  readonly values: Record<string, DecimalString>;
}

/**
 * Why made-up history may not be written for `chainId`, or null when it may: the chain must be on the allowlist and
 * its deployments row must be Sepolia's.
 */
export function seedRefusal(chainId: number, deployment: { readonly chainSlug: string; readonly explorerUrl: string } | null): string | null {
  if (process.env.MARKET_FIXTURES === "off") return "MARKET_FIXTURES is off: this deployment carries no made-up figures";
  const mainnet = MAINNETS[chainId];
  if (mainnet !== undefined) return `chain ${chainId} is ${mainnet} mainnet: made-up history is written on Ethereum Sepolia (11155111) only`;
  if (!SEED_CHAIN_IDS.has(chainId)) return `chain ${chainId} is not Ethereum Sepolia (11155111), the only chain made-up history is written on`;
  if (!deployment) return `chain ${chainId} has no deployments row`;
  if (deployment.chainSlug !== "sepolia") return `the deployments row of chain ${chainId} is "${deployment.chainSlug}", not "sepolia"`;
  if (deployment.explorerUrl !== "" && !/sepolia/i.test(deployment.explorerUrl)) {
    return `the deployments row of chain ${chainId} links ${deployment.explorerUrl}, not a Sepolia explorer`;
  }
  return null;
}

/** FNV-1a: the seed of a walk, from its scope key and stream name. */
function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Mulberry32: a small deterministic generator of numbers in [0, 1). */
function generator(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** A standard normal draw (Box–Muller). */
function gaussian(next: () => number): number {
  return Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
}

export interface WalkShape {
  /** Largest deviation from the join value, as a fraction of it. */
  readonly bound: number;
  /** Standard deviation of one hour's move. */
  readonly hourlyMove: number;
  /** Share of the gap to the drifting mean closed each hour. */
  readonly reversion: number;
  /** Largest drift of the mean, reached 90 days before the join. */
  readonly drift: number;
}

/** Supplied amounts: about 1.2 % a day, within ±20 %. */
export const SUPPLY_WALK: WalkShape = { bound: 0.2, hourlyMove: 0.0025, reversion: 1 / 240, drift: 0.12 };
/** Utilization and loan-to-value, relative to their join value: within ±20 %. */
export const RATIO_WALK: WalkShape = { bound: 0.2, hourlyMove: 0.003, reversion: 1 / 200, drift: 0.1 };
/** Hourly swap fees around their level: within ±50 %. */
export const FEE_WALK: WalkShape = { bound: 0.5, hourlyMove: 0.06, reversion: 0.15, drift: 0.2 };

/** Hours over which the mean drifts, so the path of a key does not depend on how far back it is read. */
const DRIFT_HOURS = SEED_DAYS * 24;
/** Hours before the join over which a deviation is eased in. */
export const JOIN_HOURS = 96;
/** The highest utilization (or loan-to-value) a walk reaches, unless the join is already above it. */
export const UTILIZATION_CAP = 0.95;
/** The furthest the drawn rate moves from its join value, bps. */
export const RATE_MOVE_BPS = 50;

/** Deviation from the join value k hours before it, for k = 0 (the join, 0) to `hours`. */
export function walk(seed: string, hours: number, shape: WalkShape): Float64Array {
  const next = generator(hash32(seed));
  const drift = (next() * 2 - 1) * shape.drift;
  const out = new Float64Array(Math.max(0, Math.floor(hours)) + 1);
  let x = 0;
  for (let k = 1; k < out.length; k++) {
    x += shape.reversion * (drift * Math.min(1, k / DRIFT_HOURS) - x) + shape.hourlyMove * gaussian(next);
    x = Math.min(shape.bound, Math.max(-shape.bound, x));
    out[k] = x;
  }
  return out;
}

/** The weight of the deviation k hours before the join: 0 at the join, 1 from `JOIN_HOURS` on. */
export function ease(k: number): number {
  const x = Math.min(1, Math.max(0, k / JOIN_HOURS));
  return x * x;
}

/** The buckets one scope gets: hourly in [hourFrom, hourCutoff), daily in [dayFrom, dayCutoff). */
export interface SeedWindow {
  /** The join (an hour start): deviations are measured back from it. */
  readonly anchorTime: number;
  readonly hourFrom: number;
  readonly hourCutoff: number;
  readonly dayFrom: number;
  readonly dayCutoff: number;
}

/**
 * The window of one scope. Each resolution stops strictly before the scope's first real bucket of that resolution;
 * a scope with none stops where the chain's real samples start (`chainCutoff`, never after `now`). The windows reach
 * back `SEED_DAYS` and `SEED_HOURLY_DAYS` from `now`, so a scope with older real samples gets fewer buckets or none.
 */
export function seedWindow(first: { readonly hour: number | null; readonly day: number | null }, chainCutoff: number, now: number): SeedWindow {
  const start = Math.min(chainCutoff, now);
  const hourCutoff = first.hour ?? first.day ?? bucketStart(start, "hour");
  const dayCutoff = Math.min(first.day ?? bucketStart(first.hour ?? start, "day"), bucketStart(hourCutoff, "day"));
  return {
    anchorTime: hourCutoff,
    hourFrom: bucketStart(now - SEED_HOURLY_DAYS * DAY, "hour"),
    hourCutoff,
    dayFrom: bucketStart(now - SEED_DAYS * DAY, "day"),
    dayCutoff,
  };
}

/**
 * The first of a scope's real buckets (oldest first) from which `metric` stays at half of `current` or more: where the
 * amount shown today began. Null when no stored bucket has it yet. The scope's first bucket when `current` is zero.
 */
export function activeFrom<B extends { readonly values: Values }>(buckets: readonly B[], metric: string, current: bigint): B | null {
  if (current === 0n) return buckets[0] ?? null;
  let from: B | null = null;
  for (let i = buckets.length - 1; i >= 0; i--) {
    if (big(buckets[i]!.values[metric]) * 2n < current) break;
    from = buckets[i]!;
  }
  return from;
}

interface Slot {
  readonly resolution: "hour" | "day";
  readonly bucketStart: number;
  /** Hours from the bucket start to the join, at least 1. */
  readonly k: number;
}

/** Every bucket of a window, daily first, each with its hours to the join; a daily bucket is its first hour's value. */
export function slots(w: SeedWindow): Slot[] {
  const out: Slot[] = [];
  for (let t = w.dayFrom; t < w.dayCutoff; t += DAY) out.push({ resolution: "day", bucketStart: t, k: (w.anchorTime - t) / HOUR });
  for (let t = w.hourFrom; t < w.hourCutoff; t += HOUR) out.push({ resolution: "hour", bucketStart: t, k: (w.anchorTime - t) / HOUR });
  return out;
}

const deepest = (all: readonly Slot[]): number => all.reduce((m, x) => Math.max(m, x.k), 0);
const big = (x: DecimalString | undefined): bigint => BigInt(x ?? "0");
const dec = (x: bigint): DecimalString => x.toString(10);
const SCALE = 1_000_000_000_000n;

/** `value` × `factor`, rounded down; 0 for a factor that is not positive. */
function times(value: bigint, factor: number): bigint {
  if (value === 0n || !(factor > 0)) return 0n;
  return (value * BigInt(Math.round(factor * 1e12))) / SCALE;
}

/**
 * A Hub asset's supplied and owed amounts k hours before the join, as factors of their join values. Owed follows the
 * utilization walk (capped at `UTILIZATION_CAP`, or the join's utilization when higher); without debt at the join, the
 * owed factor is the supplied one, so a slice that owes moves with the supply.
 */
export function hubPath(hubKey: string, join: { readonly added?: DecimalString; readonly owed?: DecimalString }, hours: number): (k: number) => { readonly added: number; readonly owed: number } {
  const supply = walk(`${hubKey}:supply`, hours, SUPPLY_WALK);
  const ratio = walk(`${hubKey}:utilization`, hours, RATIO_WALK);
  const added = Number(big(join.added));
  const u0 = added > 0 ? Number(big(join.owed)) / added : 0;
  const cap = Math.max(u0, UTILIZATION_CAP);
  return (k) => {
    const e = ease(k);
    const a = 1 + e * supply[k]!;
    if (!(u0 > 0)) return { added: a, owed: a };
    const u = Math.min(cap, Math.max(0, u0 * (1 + e * ratio[k]!)));
    return { added: a, owed: (a * u) / u0 };
  };
}

export interface RateCurve {
  readonly optimalUsageBps: number;
  readonly baseDrawnRateBps: number;
  readonly rateGrowthBeforeOptimalBps: number;
  readonly rateGrowthAfterOptimalBps: number;
}

/** The drawn rate of a rate curve at utilization `u` (bps), bps. */
function curveBps(c: RateCurve, u: number): number {
  const opt = c.optimalUsageBps;
  if (u <= opt) return c.baseDrawnRateBps + (opt > 0 ? (c.rateGrowthBeforeOptimalBps * u) / opt : 0);
  return c.baseDrawnRateBps + c.rateGrowthBeforeOptimalBps + (c.rateGrowthAfterOptimalBps * (u - opt)) / Math.max(1, 10_000 - opt);
}

/** The drawn rate (RAY) at utilization `u`: the join rate moved along the curve by at most `RATE_MOVE_BPS`. */
export function drawnRateAt(join: bigint, curve: RateCurve | null, u0: number, u: number): bigint {
  if (!curve || u === u0) return join;
  const move = Math.min(RATE_MOVE_BPS, Math.max(-RATE_MOVE_BPS, curveBps(curve, u) - curveBps(curve, u0)));
  // 1 bps = 1e23 RAY.
  const rate = join + BigInt(Math.round(move * 1e6)) * 10n ** 17n;
  return rate > 0n ? rate : 0n;
}

/** A Hub asset's buckets (`hubAsset` scope), walking back from `join`. */
export function seedHubAsset(input: {
  readonly scopeKey: string;
  readonly join: Values;
  readonly rateCurve: RateCurve | null;
  readonly liquidityFeeBps: number;
  readonly window: SeedWindow;
}): SeedBucket[] {
  const { join } = input;
  const all = slots(input.window);
  const path = hubPath(input.scopeKey, join, deepest(all));
  const added0 = big(join.added);
  const owed0 = big(join.owed);
  const premium0 = big(join.premium);
  const drawn0 = big(join.drawn);
  const liquidity0 = big(join.liquidity);
  const shares0 = big(join.addedShares);
  const rate0 = big(join.drawnRateRay);
  const u0 = utilizationBps(owed0, added0);
  return all.map(({ resolution, bucketStart: start, k }) => {
    const f = path(k);
    const added = times(added0, f.added);
    let owed = times(owed0, f.owed);
    if (owed0 <= added0 && owed > added) owed = added;
    const premium = owed0 > 0n ? (premium0 * owed) / owed0 : 0n;
    const drawn = owed - premium;
    const liquidity = liquidity0 + (added - added0) - (drawn - drawn0);
    const u = utilizationBps(owed, added);
    const rate = drawnRateAt(rate0, input.rateCurve, u0, u);
    return {
      resolution,
      bucketStart: start,
      values: {
        priceUsd8: join.priceUsd8 ?? "0",
        added: dec(added),
        addedShares: dec(added0 > 0n ? (shares0 * added) / added0 : shares0),
        drawn: dec(drawn),
        premium: dec(premium),
        owed: dec(owed),
        liquidity: dec(liquidity > 0n ? liquidity : 0n),
        deficit: join.deficit ?? "0",
        accruedFees: join.accruedFees ?? "0",
        drawnIndexRay: join.drawnIndexRay ?? dec(RAY),
        drawnRateRay: dec(rate),
        supplyRateRay: dec(supplyRateRay(rate, owed, added, input.liquidityFeeBps)),
        utilizationBps: String(u),
      },
    };
  });
}

/** A Spoke slice's buckets (`hubAssetSpoke` scope): its join values moved by its Hub asset's walk. */
export function seedSlice(input: { readonly hubKey: string; readonly hubJoin: Values; readonly join: Values; readonly window: SeedWindow }): SeedBucket[] {
  const all = slots(input.window);
  const path = hubPath(input.hubKey, input.hubJoin, deepest(all));
  const j = input.join;
  return all.map(({ resolution, bucketStart: start, k }) => {
    const f = path(k);
    return {
      resolution,
      bucketStart: start,
      values: {
        added: dec(times(big(j.added), f.added)),
        addedShares: dec(times(big(j.addedShares), f.added)),
        owed: dec(times(big(j.owed), f.owed)),
        drawnShares: dec(times(big(j.drawnShares), f.owed)),
        premiumShares: dec(times(big(j.premiumShares), f.owed)),
        deficit: j.deficit ?? "0",
        addCap: j.addCap ?? "0",
        drawCap: j.drawCap ?? "0",
      },
    };
  });
}

/** A market's buckets (`market` scope): collateral walks, debt is a walking share of it below the collateral factor. */
export function seedMarket(input: { readonly scopeKey: string; readonly join: Values; readonly collateralFactorBps: number; readonly window: SeedWindow }): SeedBucket[] {
  const all = slots(input.window);
  const hours = deepest(all);
  const supply = walk(`${input.scopeKey}:supply`, hours, SUPPLY_WALK);
  const ratio = walk(`${input.scopeKey}:ltv`, hours, RATIO_WALK);
  const j = input.join;
  const supplied0 = big(j.suppliedUsd8);
  const debt0 = big(j.debtUsd8);
  const ltv0 = supplied0 > 0n ? Number(debt0) / Number(supplied0) : 0;
  const cap = Math.max(ltv0, Math.min(UTILIZATION_CAP, (input.collateralFactorBps / 10_000) * 0.95));
  return all.map(({ resolution, bucketStart: start, k }) => {
    const e = ease(k);
    const fs = 1 + e * supply[k]!;
    const ltv = ltv0 > 0 ? Math.min(cap, Math.max(0, ltv0 * (1 + e * ratio[k]!))) : 0;
    const supplied = times(supplied0, fs);
    let debt = times(debt0, ltv0 > 0 ? (fs * ltv) / ltv0 : fs);
    if (debt0 <= supplied0 && debt > supplied) debt = supplied;
    return {
      resolution,
      bucketStart: start,
      values: {
        suppliedUnits: dec(times(big(j.suppliedUnits), fs)),
        acceptedPrice: j.acceptedPrice ?? "0",
        suppliedUsd8: dec(supplied),
        debtUsd8: dec(debt),
        borrowers: j.borrowers ?? "0",
      },
    };
  });
}

/** What a pool's made-up buckets carry: its first real state and fee level. */
export interface PoolJoin {
  readonly sqrtPriceX96: DecimalString;
  readonly liquidity: DecimalString;
  readonly tick: DecimalString | undefined;
  /** Swap fees per hour of the pool's first real day, base units of each token. */
  readonly feesPerHour: readonly [number, number];
  /** Volume per unit of fee in that day, each token. */
  readonly volumePerFee: readonly [number, number];
}

/**
 * A pool's state and fee level from its first real day of hourly buckets (bucket start → merged values): the first
 * priced bucket's price, liquidity and tick, and the day's fees per hour (over the hours it covers by `now`). Null
 * without a price or without fees: the fee APR the history would join is then 0, and there is nothing to draw.
 */
export function poolJoin(hours: ReadonlyMap<number, Values>, now: number): PoolJoin | null {
  const starts = [...hours.keys()].sort((a, b) => a - b);
  const first = starts[0];
  if (first === undefined) return null;
  const day = starts.filter((t) => t < first + DAY).map((t) => hours.get(t)!);
  const priced = day.find((v) => v.sqrtPriceX96 !== undefined && v.sqrtPriceX96 !== "0" && big(v.liquidity) > 0n);
  if (!priced) return null;
  const sum = (metric: string) => day.reduce((acc, v) => acc + Number(big(v[metric])), 0);
  const fees: [number, number] = [sum("fees0"), sum("fees1")];
  if (!(fees[0] > 0 || fees[1] > 0)) return null;
  const span = Math.min(24, Math.max(1, Math.ceil((Math.min(first + DAY, now) - first) / HOUR)));
  return {
    sqrtPriceX96: priced.sqrtPriceX96!,
    liquidity: priced.liquidity ?? "0",
    tick: priced.tick,
    feesPerHour: [fees[0] / span, fees[1] / span],
    volumePerFee: [fees[0] > 0 ? sum("volume0") / fees[0] : 0, fees[1] > 0 ? sum("volume1") / fees[1] : 0],
  };
}

/** A pool's buckets (`pool` scope): hourly fees around the join level, a day the sum of its 24 hours. */
export function seedPool(input: { readonly scopeKey: string; readonly join: PoolJoin; readonly window: SeedWindow }): SeedBucket[] {
  const all = slots(input.window);
  const level = walk(`${input.scopeKey}:fees`, deepest(all), FEE_WALK);
  const j = input.join;
  const state: Record<string, DecimalString> = {
    sqrtPriceX96: j.sqrtPriceX96,
    liquidity: j.liquidity,
    ...(j.tick === undefined ? {} : { tick: j.tick, tickHigh: j.tick, tickLow: j.tick }),
  };
  /** Fees and volume of the hour k hours before the join: [fees0, fees1, volume0, volume1]. */
  const hour = (k: number): readonly [bigint, bigint, bigint, bigint] => {
    const m = 1 + level[k]!;
    const fees0 = BigInt(Math.round(j.feesPerHour[0] * m));
    const fees1 = BigInt(Math.round(j.feesPerHour[1] * m));
    return [fees0, fees1, BigInt(Math.round(Number(fees0) * j.volumePerFee[0])), BigInt(Math.round(Number(fees1) * j.volumePerFee[1]))];
  };
  return all.map(({ resolution, bucketStart: start, k }) => {
    // A daily bucket's hours are k, k − 1, …, k − 23 hours before the join (k ≥ 24 for every daily bucket).
    const ks = resolution === "hour" ? [k] : Array.from({ length: 24 }, (_, h) => k - h);
    let [fees0, fees1, volume0, volume1] = [0n, 0n, 0n, 0n];
    for (const at of ks) {
      const x = hour(at);
      fees0 += x[0];
      fees1 += x[1];
      volume0 += x[2];
      volume1 += x[3];
    }
    return {
      resolution,
      bucketStart: start,
      values: { volume0: dec(volume0), volume1: dec(volume1), fees0: dec(fees0), fees1: dec(fees1), swaps: String(ks.length), ...state },
    };
  });
}
