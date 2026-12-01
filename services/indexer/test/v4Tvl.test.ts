// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// A Uniswap v4 pool's held token amounts (src/lib/v4Tvl.ts): TickMath, the amounts of a liquidity change rounded as the
// PoolManager rounds them, swaps and donations, and a pool whose liquidity changed before its price was known.

import { describe, expect, it } from "vitest";
import { MERGE_RULES } from "@avana/services-common/series";
import { EMPTY_TVL, type PoolTvl, liquidityAmounts, sqrtPriceAtTick, tvlDonate, tvlModify, tvlSwap, tvlValues } from "../src/lib/v4Tvl.ts";

const Q96 = 1n << 96n;

describe("TickMath", () => {
  it("matches Uniswap's bounds and tick 0", () => {
    expect(sqrtPriceAtTick(0)).toBe(Q96);
    expect(sqrtPriceAtTick(-887_272)).toBe(4_295_128_739n);
    expect(sqrtPriceAtTick(887_272)).toBe(1_461_446_703_485_210_103_287_273_052_203_988_822_378_723_970_342n);
    expect(() => sqrtPriceAtTick(887_273)).toThrow();
  });
});

describe("liquidity amounts", () => {
  it("are both tokens in range and one token outside it, rounded up when added and down when removed", () => {
    const L = 10n ** 18n;
    const [a0, a1] = liquidityAmounts(Q96, -60, 60, L);
    expect(a0).toBeGreaterThan(0n);
    expect(a1).toBeGreaterThan(0n);
    const [r0, r1] = liquidityAmounts(Q96, -60, 60, -L);
    expect([a0 + r0, a1 + r1].every((d) => d === 0n || d === 1n)).toBe(true);
    expect(liquidityAmounts(sqrtPriceAtTick(-120), -60, 60, L)[1]).toBe(0n); // price below the range: token0 only
    expect(liquidityAmounts(sqrtPriceAtTick(120), -60, 60, L)[0]).toBe(0n); // above: token1 only
    expect(liquidityAmounts(Q96, -60, 60, 0n)).toEqual([0n, 0n]);
  });

  it("values a full-range position at price 1 as L of each token", () => {
    const L = 10n ** 12n;
    const [a0, a1] = liquidityAmounts(Q96, -887_272, 887_272, L);
    expect(Number(a0) / Number(L)).toBeCloseTo(1, 6);
    expect(Number(a1) / Number(L)).toBeCloseTo(1, 6);
  });
});

describe("held amounts", () => {
  it("add liquidity, swaps and donations from the pool's side", () => {
    let t: PoolTvl = { ...EMPTY_TVL, sqrtPriceX96: Q96 };
    t = tvlModify(t, -887_272, 887_272, 10n ** 12n);
    const [in0, in1] = [t.amount0, t.amount1];
    t = tvlSwap(t, -1_000n, 990n, Q96); // the swapper pays 1,000 token0 and receives 990 token1
    t = tvlDonate(t, 5n, 7n);
    expect([t.amount0, t.amount1]).toEqual([in0 + 1_005n, in1 - 990n + 7n]);
    expect(tvlValues(t)).toEqual({ tvl0: t.amount0.toString(), tvl1: t.amount1.toString() });
  });

  it("is incomplete once liquidity changed while the price was unknown, and exports nothing", () => {
    const t = tvlSwap(tvlModify(EMPTY_TVL, -60, 60, 1_000n), -10n, 9n, Q96);
    expect(t.complete).toBe(false);
    expect(tvlValues(t)).toEqual({});
  });

  it("keeps the last amounts of a bucket", () => {
    expect(MERGE_RULES.pool.tvl0).toBe("last");
    expect(MERGE_RULES.pool.tvl1).toBe("last");
  });
});
