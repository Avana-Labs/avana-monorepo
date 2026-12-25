// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Over a window, the fees one unit of in-range liquidity earned are Σ_buckets fees_b / L_b (L_b the pool's active liquidity at the bucket's last swap, the same quantity the pool's fee growth divides by).

import { rayToAprPct, rayToApyPct } from "@avana/services-common/views";
import type { Values } from "./charts.ts";

export const WINDOWS = { "1D": 1, "30D": 30, "90D": 90 } as const;
export type WindowId = keyof typeof WINDOWS;

const Q96 = 2 ** 96;
const sqrtAtTick = (tick: number) => Math.pow(1.0001, tick / 2);

export interface PoolPricing {
  readonly decimals: readonly [number, number];
  readonly priceUsd: readonly [number, number];
}

/** USD value of one unit of liquidity spread over [tickLower, tickUpper] at `sqrtPriceX96`; 0 outside the range. */
export function valuePerLiquidityUsd(sqrtPriceX96: string, tickLower: number, tickUpper: number, p: PoolPricing): number {
  const s = Number(BigInt(sqrtPriceX96)) / Q96;
  const a = sqrtAtTick(tickLower);
  const b = sqrtAtTick(tickUpper);
  if (!(s > a && s < b)) return 0;
  const amount0 = 1 / s - 1 / b;
  const amount1 = s - a;
  return (amount0 / 10 ** p.decimals[0]) * p.priceUsd[0] + (amount1 / 10 ** p.decimals[1]) * p.priceUsd[1];
}

/** Fees one unit of active liquidity earned in USD over the given buckets (both tokens). */
export function feesPerLiquidityUsd(buckets: Iterable<Values>, p: PoolPricing): number {
  let total = 0;
  for (const v of buckets) {
    const l = Number(v.liquidity ?? "0");
    if (!(l > 0)) continue;
    const usd = (Number(v.fees0 ?? "0") / 10 ** p.decimals[0]) * p.priceUsd[0] + (Number(v.fees1 ?? "0") / 10 ** p.decimals[1]) * p.priceUsd[1];
    total += usd / l;
  }
  return total;
}

/** LP fee APR in percent of a market's range over `days` of pool buckets, at the current price; 0 out of range. */
export function lpFeeAprPct(buckets: Iterable<Values>, days: number, current: { sqrtPriceX96: string; tickLower: number; tickUpper: number }, p: PoolPricing): number {
  const unit = valuePerLiquidityUsd(current.sqrtPriceX96, current.tickLower, current.tickUpper, p);
  if (unit <= 0 || days <= 0) return 0;
  return (feesPerLiquidityUsd(buckets, p) / unit) * (365 / days) * 100;
}

export function rateAverages(buckets: readonly Values[]): { supplyApyPct: number; borrowAprPct: number; utilizationPct: number } | null {
  const days = buckets.filter((v) => v.drawnRateRay !== undefined);
  if (days.length === 0) return null;
  const avg = (f: (v: Values) => number) => days.reduce((acc, v) => acc + f(v), 0) / days.length;
  return {
    supplyApyPct: avg((v) => rayToApyPct(v.supplyRateRay ?? "0")),
    borrowAprPct: avg((v) => rayToAprPct(v.drawnRateRay ?? "0")),
    utilizationPct: avg((v) => Number(v.utilizationBps ?? "0") / 100),
  };
}
