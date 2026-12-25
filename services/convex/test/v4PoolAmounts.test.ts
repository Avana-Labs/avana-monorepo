// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// A Uniswap v4 pool's held amounts from its liquidity (convex/lib/v4PoolAmounts.ts): the segment math against amounts
// worked out by hand, the tick bitmap's bounds, the storage reads, and the order poolHeldAmounts takes its amounts in
// (convex/poolBalances.ts): the indexer's series first, then the sampler's reading.

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { type PublicClient, numberToHex } from "viem";
import { internal } from "../convex/_generated/api";
import {
  MAX_TICK,
  MIN_TICK,
  bitmapSlot,
  bitmapWords,
  decodeLiquidityNet,
  decodeSlot0,
  heldAmountsOfTicks,
  liquiditySlot,
  poolStateSlot,
  readV4PoolAmounts,
  segmentAmounts,
  sqrtPriceAtTick,
  tickSlot,
  ticksOfWord,
} from "../convex/lib/v4PoolAmounts.ts";
import { poolHeldAmounts, v4Pools } from "../convex/poolBalances.ts";
import schema from "../convex/schema";

const Q96 = 2n ** 96n;
const L = 10n ** 18n;
// TickMath's published bounds.
const MIN_SQRT = 4295128739n;
const MAX_SQRT = 1461446703485210103287273052203988822378723970342n;
// The ticks of prices 4 and 1/4 (sqrt prices 2·Q96 and Q96/2).
const TICK_AT_4 = 13_863;
const TICK_AT_QUARTER = -13_864;

describe("segment amounts", () => {
  // L = 1e18 over sqrt prices [1, 2]·Q96: token0 is L·(1/1 − 1/2) = 5e17, token1 is L·(2 − 1) = 1e18.
  it("holds only token0 when the price is at or under the segment", () => {
    expect(segmentAmounts(Q96 / 2n, Q96, 2n * Q96, L)).toEqual([5n * 10n ** 17n, 0n]);
    expect(segmentAmounts(Q96, Q96, 2n * Q96, L)).toEqual([5n * 10n ** 17n, 0n]);
  });

  it("holds only token1 when the price is at or over the segment", () => {
    expect(segmentAmounts(4n * Q96, Q96, 2n * Q96, L)).toEqual([0n, L]);
    expect(segmentAmounts(2n * Q96, Q96, 2n * Q96, L)).toEqual([0n, L]);
  });

  it("holds both inside it, rounded down: at 1.5·Q96 token0 is L·(1/1.5 − 1/2) = L/6, token1 L·(1.5 − 1) = L/2", () => {
    expect(segmentAmounts((3n * Q96) / 2n, Q96, 2n * Q96, L)).toEqual([166_666_666_666_666_666n, 5n * 10n ** 17n]);
  });

  it("holds nothing without liquidity or width", () => {
    expect(segmentAmounts(Q96, Q96, 2n * Q96, 0n)).toEqual([0n, 0n]);
    expect(segmentAmounts(Q96, 2n * Q96, 2n * Q96, L)).toEqual([0n, 0n]);
  });
});

describe("held amounts of a pool's ticks", () => {
  const position = (lower: number, upper: number, liquidity: bigint) => [
    { tick: lower, liquidityNet: liquidity },
    { tick: upper, liquidityNet: -liquidity },
  ];

  it("reads TickMath's bounds and tick 0 exactly", () => {
    expect(sqrtPriceAtTick(MIN_TICK)).toBe(MIN_SQRT);
    expect(sqrtPriceAtTick(MAX_TICK)).toBe(MAX_SQRT);
    expect(sqrtPriceAtTick(0)).toBe(Q96);
  });

  it("a position fully above the price holds token0 only: L·(1 − Q96/MAX_SQRT), rounded down", () => {
    // floor(floor(L·2^96·(MAX_SQRT − Q96) / MAX_SQRT) / Q96): 1e18 less a fraction, so 1e18 − 1.
    expect(heldAmountsOfTicks(Q96 / 2n, TICK_AT_QUARTER, 0n, position(0, MAX_TICK, L))).toEqual([L - 1n, 0n]);
  });

  it("a position fully below the price holds token1 only: L·(Q96 − MIN_SQRT)/Q96, rounded down", () => {
    expect(heldAmountsOfTicks(2n * Q96, TICK_AT_4, 0n, position(MIN_TICK, 0, L))).toEqual([0n, L - 1n]);
  });

  it("a position holding the price holds both: token0 L·(1/2 − Q96/MAX_SQRT) rounded down, token1 L·(2 − 1)", () => {
    expect(heldAmountsOfTicks(2n * Q96, TICK_AT_4, L, position(0, MAX_TICK, L))).toEqual([L / 2n - 1n, L]);
  });

  it("sums overlapping positions segment by segment", () => {
    // [MIN, 0) with 1e18, [0, MAX) with 2e18 and [MIN, MAX) with 3e18 at price 4: 4e18 below the price, 5e18 holding it.
    const ticks = [...position(MIN_TICK, 0, L), ...position(0, MAX_TICK, 2n * L), ...position(MIN_TICK, MAX_TICK, 3n * L)];
    expect(heldAmountsOfTicks(2n * Q96, TICK_AT_4, 5n * L, ticks)).toEqual([2_499_999_999_999_999_999n, 8_999_999_999_999_999_999n]);
  });

  it("is null when the ticks do not add up to the pool's liquidity", () => {
    expect(heldAmountsOfTicks(2n * Q96, TICK_AT_4, 2n * L, position(0, MAX_TICK, L))).toBeNull();
    expect(heldAmountsOfTicks(2n * Q96, TICK_AT_4, L, [{ tick: 0, liquidityNet: L }])).toBeNull();
    expect(heldAmountsOfTicks(2n * Q96, TICK_AT_4, 0n, [{ tick: 0, liquidityNet: -L }])).toBeNull();
    expect(heldAmountsOfTicks(2n * Q96, TICK_AT_4, 0n, [])).toEqual([0n, 0n]);
  });
});

describe("tick bitmap and storage words", () => {
  it("reads every word a position can use at tick spacings of 7 and up", () => {
    const ten = bitmapWords(10, 0, 1_024);
    expect([ten.length, ten[0], ten.at(-1)]).toEqual([694, -347, 346]);
    expect(bitmapWords(60, 5_000, 1_024)).toHaveLength(116);
    expect(bitmapWords(200, 0, 1_024)).toHaveLength(36);
  });

  it("at tick spacing 1 reads the two end words and a window around the price, `cap` words in all", () => {
    const one = bitmapWords(1, 0, 1_024);
    expect([one.length, one[0], one[1], one.at(-2), one.at(-1)]).toEqual([1_024, -3_466, -511, 510, 3_465]);
    const high = bitmapWords(1, 887_000, 1_024);
    expect([high.length, high[1], high.at(-2), high.at(-1)]).toEqual([1_024, 2_443, 3_464, 3_465]);
    expect(new Set(high).size).toBe(1_024);
  });

  it("maps a word's bits to ticks, negative words included", () => {
    expect(ticksOfWord(-1, (1n << 255n) | 1n, 10)).toEqual([-2_560, -10]);
    expect(ticksOfWord(2, 0b101n, 1)).toEqual([512, 514]);
  });

  it("decodes slot0's price and signed tick, and a tick's signed liquidityNet", () => {
    expect(decodeSlot0((7n << 184n) | (BigInt.asUintN(24, -5n) << 160n) | 123n)).toEqual({ sqrtPriceX96: 123n, tick: -5 });
    expect(decodeSlot0((BigInt(TICK_AT_4) << 160n) | (2n * Q96))).toEqual({ sqrtPriceX96: 2n * Q96, tick: TICK_AT_4 });
    expect(decodeLiquidityNet((BigInt.asUintN(128, -42n) << 128n) | 99n)).toBe(-42n);
    expect(decodeLiquidityNet((42n << 128n) | 99n)).toBe(42n);
  });
});

describe("reading pools from the PoolManager", () => {
  const PM = "0x00000000000000000000000000000000000000b4";
  const VAULT = "0x00000000000000000000000000000000000000a4";
  const POOL = `0x${"cd".repeat(32)}`;
  const WIDE = `0x${"ce".repeat(32)}`;
  const UNKNOWN = `0x${"cf".repeat(32)}`;

  /** The PoolManager storage of a pool with tick spacing 1 holding `positions` at sqrt price 2·Q96. */
  function poolStorage(storage: Map<bigint, bigint>, poolId: string, positions: readonly [number, number, bigint][]) {
    const state = poolStateSlot(poolId);
    storage.set(state, (BigInt(TICK_AT_4) << 160n) | (2n * Q96));
    storage.set(liquiditySlot(state), positions.filter(([lo, hi]) => lo <= TICK_AT_4 && TICK_AT_4 < hi).reduce((acc, [, , l]) => acc + l, 0n));
    const net = new Map<number, bigint>();
    const gross = new Map<number, bigint>();
    for (const [lo, hi, l] of positions) {
      net.set(lo, (net.get(lo) ?? 0n) + l);
      net.set(hi, (net.get(hi) ?? 0n) - l);
      gross.set(lo, (gross.get(lo) ?? 0n) + l);
      gross.set(hi, (gross.get(hi) ?? 0n) + l);
    }
    for (const [tick, n] of net) {
      storage.set(tickSlot(state, tick), (BigInt.asUintN(128, n) << 128n) | gross.get(tick)!);
      const word = bitmapSlot(state, tick >> 8);
      storage.set(word, (storage.get(word) ?? 0n) | (1n << BigInt(tick & 255)));
    }
  }

  it("sums each pool's liquidity at one block, and skips a pool whose key or ticks are not read whole", async () => {
    const storage = new Map<bigint, bigint>();
    poolStorage(storage, POOL, [
      [MIN_TICK, 0, L],
      [0, MAX_TICK, 2n * L],
      [MIN_TICK, MAX_TICK, 3n * L],
    ]);
    // Its upper tick lies outside the words read at tick spacing 1, so its ticks do not add up.
    poolStorage(storage, WIDE, [[0, 300_000, L]]);
    const calls: number[] = [];
    const client = {
      multicall: async ({ contracts, blockNumber }: { contracts: { functionName: string; args?: readonly unknown[] }[]; blockNumber: bigint }) => {
        expect(blockNumber).toBe(77n);
        calls.push(contracts.length);
        return contracts.map((c) => {
          if (c.functionName === "POOL_MANAGER") return { status: "success", result: PM };
          if (c.functionName === "poolKey") return c.args![0] === UNKNOWN ? { status: "failure", error: new Error("reverted") } : { status: "success", result: { tickSpacing: 1 } };
          return { status: "success", result: (c.args![0] as string[]).map((s) => numberToHex(storage.get(BigInt(s)) ?? 0n, { size: 32 })) };
        });
      },
    } as unknown as PublicClient;
    const amounts = await readV4PoolAmounts(client, 77n, [
      { poolId: POOL, lpVault: VAULT },
      { poolId: WIDE, lpVault: VAULT },
      { poolId: UNKNOWN, lpVault: VAULT },
    ]);
    expect([...amounts]).toEqual([[POOL, [2_499_999_999_999_999_999n, 8_999_999_999_999_999_999n]]]);
    // Keys, slot0s, bitmaps (1,024 words each in calls of 512), tick words.
    expect(calls).toEqual([4, 2, 4, 2]);
  });
});

describe("a v4 pool's held amounts", () => {
  const FEED = "0x00000000000000000000000000000000000000f1";
  const integration = { integrationId: 1, kind: "uniswap-v4", lpVault: "0x00000000000000000000000000000000000000a4", riskModule: "0x2", liquidationModule: "0x3", aaveAdapter: "0x4", flashloanRepay: "0x5" };
  const row = { chainSlug: "x", hubs: [], lendSpokes: [], cdpSpokes: [], explorerUrl: "", nativeUsdFeed: FEED, release: "r" };
  const INDEXED = `0x${"a1".repeat(32)}`;
  const SAMPLED = `0x${"B2".repeat(32)}`;
  const NONE = `0x${"c3".repeat(32)}`;

  it("lists each v4 pool once with its LPVault", () => {
    const market = (pool: string, integrationId: number) => ({ pool, integrationId }) as never;
    const dep = { integrations: [integration, { ...integration, integrationId: 2, kind: "uniswap-v3" }], markets: [market(SAMPLED, 1), market(SAMPLED.toLowerCase(), 1), market(NONE, 2)] } as never;
    expect(v4Pools(dep)).toEqual([{ poolId: SAMPLED.toLowerCase(), lpVault: integration.lpVault }]);
  });

  it("takes the indexer's amounts first, the sampler's when the series has none, and is null without either", async () => {
    const t = convexTest(schema, import.meta.glob("../convex/**/*.*s"));
    await t.run(async (ctx) => {
      await ctx.db.insert("deployments", { chainId: 2, ...row, integrations: [integration] });
      const point = (pool: string, bucketStart: number, values: Record<string, string>) => ({ chainId: 2, scopeKind: "pool", scopeKey: `2:${pool.toLowerCase()}`, resolution: "hour" as const, bucketStart, source: "live" as const, blockNumber: "1", values });
      await ctx.db.insert("series", point(INDEXED, 3_600, { tvl0: "7", tvl1: "9" }));
      await ctx.db.insert("series", point(SAMPLED, 3_600, { swaps: "1" }));
      const balance = (pool: string, balance0: string, balance1: string) => ({ chainId: 2, pool: pool.toLowerCase(), balance0, balance1, blockNumber: "1", updatedAt: 0 });
      await ctx.db.insert("poolBalances", balance(INDEXED, "70", "90"));
      await ctx.db.insert("poolBalances", balance(SAMPLED, "5", "6"));
    });
    const held = await t.run(async (ctx) => Promise.all([INDEXED, SAMPLED, NONE].map((pool) => poolHeldAmounts(ctx, { chainId: 2, integrationId: 1, pool }))));
    expect(held).toEqual([["7", "9"], ["5", "6"], null]);
    // The sampler reads only the pools whose series has no amounts.
    expect(await t.query(internal.poolBalances.v4PoolsWithoutSeries, { chainId: 2, pools: [INDEXED, SAMPLED.toLowerCase(), NONE] })).toEqual([SAMPLED.toLowerCase(), NONE]);
  });
});
