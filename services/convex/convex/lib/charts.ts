// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

import type { DecimalString } from "@avana/services-common/export";
import {
  type Resolution,
  type SeriesScopeKind,
  RESOLUTION_SECONDS,
  bucketStart,
  bucketsBetween,
  dayLabel,
  mergeRule,
  mergeValues,
} from "@avana/services-common/series";
import { compactUsd, pct } from "./format.ts";
import type { DaySeries, MarketSnapshotRow, QuickStat } from "./uiTypes.ts";

export type Values = Readonly<Record<string, DecimalString>>;

export interface StoredPoint {
  readonly bucketStart: number;
  readonly source: "live" | "history";
  readonly values: Values;
}

export type RangeId = "1D" | "1W" | "1M" | "3M" | "1Y" | "ALL";

export const RANGE_DAYS: Readonly<Record<Exclude<RangeId, "ALL">, number>> = { "1D": 1, "1W": 7, "1M": 30, "3M": 90, "1Y": 365 };

export function combineSources(kind: SeriesScopeKind, points: readonly StoredPoint[]): Map<number, Values> {
  const out = new Map<number, Values>();
  const ordered = [...points].sort((a, b) => a.bucketStart - b.bucketStart || (a.source === b.source ? 0 : a.source === "history" ? -1 : 1));
  for (const p of ordered) {
    const prev = out.get(p.bucketStart);
    out.set(p.bucketStart, prev ? mergeValues(kind, prev, p.values) : p.values);
  }
  return out;
}

export function seededJoinDay(points: readonly (StoredPoint & { readonly seeded?: boolean })[]): number | null {
  let lastSeeded: number | null = null;
  for (const p of points) if (p.seeded === true && (lastSeeded === null || p.bucketStart > lastSeeded)) lastSeeded = p.bucketStart;
  if (lastSeeded === null) return null;
  let join: number | null = null;
  for (const p of points) if (p.seeded !== true && p.bucketStart > lastSeeded && (join === null || p.bucketStart < join)) join = p.bucketStart;
  return join;
}

export function firstBucket(byBucket: ReadonlyMap<number, Values>): Values | undefined {
  let first: number | undefined;
  for (const t of byBucket.keys()) if (first === undefined || t < first) first = t;
  return first === undefined ? undefined : byBucket.get(first);
}

export function filledBuckets(kind: SeriesScopeKind, byBucket: ReadonlyMap<number, Values>, from: number, to: number, resolution: Resolution): { t: number; values: Values }[] {
  const starts = [...byBucket.keys()].sort((a, b) => a - b);
  const first = starts[0];
  if (first === undefined) return [];
  const out: { t: number; values: Values }[] = [];
  let prev: Values | undefined;
  for (const t of starts) if (t < bucketStart(from, resolution)) prev = byBucket.get(t);
  for (const t of bucketsBetween(Math.max(from, first), to, resolution)) {
    const hit = byBucket.get(t);
    if (hit) {
      out.push({ t, values: hit });
      prev = hit;
    } else if (prev) {
      const filled: Record<string, DecimalString> = {};
      for (const [metric, value] of Object.entries(prev)) filled[metric] = mergeRule(kind, metric) === "sum" ? "0" : value;
      out.push({ t, values: filled });
      prev = filled;
    }
  }
  return out;
}

export function daySeries(
  id: string,
  label: string,
  days: readonly { t: number; values: Values }[],
  metric: (v: Values) => number,
  range: RangeId,
  now: number,
  live: number | null,
): DaySeries {
  const today = bucketStart(now, "day");
  const from = range === "ALL" ? -Infinity : today - (RANGE_DAYS[range] - 1) * RESOLUTION_SECONDS.day;
  const points = days.filter((d) => d.t >= from && d.t < today).map((d) => ({ t: dayLabel(d.t), v: metric(d.values) }));
  if (live !== null) points.push({ t: dayLabel(today), v: live });
  return { id, label, points };
}

export function valueAt(byBucket: ReadonlyMap<number, Values>, at: number): Values | null {
  let best: number | undefined;
  for (const t of byBucket.keys()) if (t <= at && (best === undefined || t > best)) best = t;
  return best === undefined ? null : byBucket.get(best)!;
}

export function sumOver(byBucket: ReadonlyMap<number, Values>, metric: string, from: number, to: number): bigint {
  let total = 0n;
  for (const [t, v] of byBucket) if (t >= from && t < to && v[metric] !== undefined) total += BigInt(v[metric]!);
  return total;
}

const delta = (curr: number, prev: number | undefined): QuickStat["delta"] => {
  const value = !prev ? 0 : Math.round(((curr - prev) / prev) * 1000) / 10;
  return { value, direction: value > 0 ? "up" : value < 0 ? "down" : "flat", label: "24h" };
};

export function quickStats(current: MarketSnapshotRow, previous: MarketSnapshotRow | null): QuickStat[] {
  const isPool = current.scope === "pool";
  const isSpoke = current.scope === "asset";
  const stats: QuickStat[] = [
    { id: "supplied", label: isPool ? "Collateral" : isSpoke ? "Draw cap" : "Total Deposited", value: compactUsd(current.suppliedUsd), delta: delta(current.suppliedUsd, previous?.suppliedUsd) },
    {
      id: "borrowed",
      label: isPool ? "Debt Backed" : current.scope === "asset" ? "Borrowed via this Spoke" : "Total Borrowed",
      value: compactUsd(current.borrowedUsd),
      delta: delta(current.borrowedUsd, previous?.borrowedUsd),
    },
    { id: "available", label: isPool ? "Cap Headroom" : isSpoke ? "Can still draw" : "Available Liquidity", value: compactUsd(current.availableUsd), delta: delta(current.availableUsd, previous?.availableUsd) },
    { id: "utilization", label: isPool ? "LTV" : "Utilization", value: pct(current.utilizationPct), delta: delta(current.utilizationPct, previous?.utilizationPct) },
  ];
  if (!isPool) stats.push({ id: "supplyApy", label: "Deposit APY", value: pct(current.supplyApyPct), delta: delta(current.supplyApyPct, previous?.supplyApyPct) });
  const apy = (aprPct: number | undefined) => (aprPct === undefined ? undefined : Math.expm1(aprPct / 100) * 100);
  const borrowApyPct = apy(current.borrowAprPct) as number;
  stats.push({ id: "borrowApy", label: "Borrow APY", value: pct(borrowApyPct), delta: delta(borrowApyPct, apy(previous?.borrowAprPct)) });
  if (current.reserveFactorPct !== undefined) stats.push({ id: "reserveFactor", label: "Reserve Factor", value: `${Math.round(current.reserveFactorPct)}%`, delta: delta(0, undefined) });
  return stats;
}
