// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Pools keyed by identifier (a Uniswap v4 PoolId inside the chain's PoolManager): a pool a Uniswap v4 integration's
// RiskModule lists is followed by its PoolId, its PoolManager logs feed the same pool series fields as a
// concentrated-liquidity pool, and logs of pools no market lists write nothing.

import { describe, expect, it } from "vitest";
import schema from "ponder:schema";
import { type LogSpec, Run, addr } from "./harness/run.ts";
import { V2, V3, V4 } from "./harness/manifest.ts";
import { shareOf } from "../src/lib/donations.ts";
import { liquidityAmounts } from "../src/lib/v4Tvl.ts";

const MANAGER = addr(0x4444);
const SPOKE = addr(0xb0);
const POOL_ID = `0x${"7c".repeat(32)}` as const;
const OTHER_ID = `0x${"5e".repeat(32)}` as const;
const SALT = `0x${"00".repeat(32)}` as const;

/** A pool's two markets listed by a RiskModule (v4 by default): MarketListed twice, then PoolListed. */
const listedLogs = (pool: `0x${string}`, fullRange = 1n, block = 10n, riskModule: `0x${string}` = V4.riskModule): LogSpec[] => [
  { source: "RiskModule", event: "MarketListed", args: { marketId: fullRange, pool, kind: 0, bandLower: -887_220, bandUpper: 887_220, unitDecimals: 18 }, address: riskModule, block, logIndex: 0 },
  { source: "RiskModule", event: "MarketListed", args: { marketId: fullRange + 1n, pool, kind: 1, bandLower: -60, bandUpper: 60, unitDecimals: 18 }, address: riskModule, block, logIndex: 1 },
  { source: "RiskModule", event: "PoolListed", args: { pool, spoke: SPOKE, fullRange, customRange: fullRange + 1n, listingTick: 0, ltvBps: 9_000 }, address: riskModule, block, logIndex: 2 },
];

const swap = (id: `0x${string}`, block: bigint, logIndex: number, amount0: bigint, amount1: bigint, tick: number, fee = 500): LogSpec => ({
  source: "UniswapV4PoolManager",
  event: "Swap",
  args: { id, sender: addr(0xc0), amount0, amount1, sqrtPriceX96: 79228162514264337593543950336n, liquidity: 10n ** 18n, tick, fee },
  address: MANAGER,
  block,
  logIndex,
});

const modify = (id: `0x${string}`, block: bigint, logIndex: number, liquidityDelta: bigint): LogSpec => ({
  source: "UniswapV4PoolManager",
  event: "ModifyLiquidity",
  args: { id, sender: addr(0xc0), tickLower: -60, tickUpper: 60, liquidityDelta, salt: SALT },
  address: MANAGER,
  block,
  logIndex,
});

const donate = (id: `0x${string}`, block: bigint, logIndex: number, amount0: bigint, amount1: bigint): LogSpec => ({
  source: "UniswapV4PoolManager",
  event: "Donate",
  args: { id, sender: addr(0xc0), amount0, amount1 },
  address: MANAGER,
  block,
  logIndex,
});

const poolPoints = (run: Run, resolution = "hour") =>
  run.store.rows(schema.seriesPoint).filter((r) => r.scopeKind === "pool" && r.resolution === resolution);

describe("pools keyed by identifier", () => {
  it("records a traded v2 Full range market without a Custom range or a fee() method", async () => {
    const run = new Run();
    const pair = addr(0xf5);
    const key = `0x${"00".repeat(12)}${pair.slice(2)}` as const;
    const [fullRange, , listed] = listedLogs(key, 1n, 10n, V2.riskModule);
    await run.deliverAll([
      fullRange!,
      { ...listed!, args: { ...listed!.args, customRange: 0n } },
      { source: "AmmV2Pool", event: "Sync", args: { reserve0: 1_000_000n, reserve1: 4_000_000n }, address: pair, block: 11n, logIndex: 0 },
      { source: "AmmV2Pool", event: "Swap", args: { sender: MANAGER, to: MANAGER, amount0In: 25_000n, amount1In: 0n, amount0Out: 0n, amount1Out: 97_000n }, address: pair, block: 11n, logIndex: 1 },
    ]);
    expect(run.store.rows(schema.market)).toHaveLength(1);
    expect(poolPoints(run)).toMatchObject([{ scopeKey: `1:${pair}`, values: { volume0: "25000", volume1: "97000", fees0: "75", swaps: "1", sqrtPriceX96: (2n << 96n).toString() } }]);
  });

  it("follows a pool a Uniswap v4 integration lists by its PoolId, without reading a pool contract", async () => {
    const run = new Run(); // any contract read throws
    await run.deliverAll(listedLogs(POOL_ID));
    expect(run.store.rows(schema.ammPoolId)).toMatchObject([{ chainId: 1, poolId: POOL_ID, integrationId: 3, listedBlock: 10n }]);
    expect(run.store.rows(schema.ammPool)).toEqual([]);
    expect(run.store.rows(schema.market).map((m) => [m.pool, m.kind])).toEqual([
      [POOL_ID, "full-range"],
      [POOL_ID, "custom-range"],
    ]);
  });

  it("follows a pool a concentrated-liquidity integration lists by the address in its key", async () => {
    const run = new Run();
    run.client.readContract = async () => 100;
    await run.deliverAll(listedLogs(`0x${"00".repeat(12)}${addr(0xf5).slice(2)}`, 1n, 10n, V3.riskModule));
    expect(run.store.rows(schema.ammPool)).toMatchObject([{ pool: addr(0xf5), feePips: 100, integrationId: 1 }]);
    expect(run.store.rows(schema.ammPoolId)).toEqual([]);
  });

  it("writes a swap of a listed pool into the pool series under chainId:poolId, the input side negative", async () => {
    const run = new Run();
    // 1,000,000 of currency0 in at 500 pips: the swapper's delta is negative on the input side in v4.
    await run.deliverAll([...listedLogs(POOL_ID), swap(POOL_ID, 11n, 0, -1_000_000n, 999_000n, -3)]);
    const [point] = poolPoints(run);
    expect(point).toMatchObject({ scopeKey: `1:${POOL_ID}`, blockNumber: 11n });
    expect(point!.values).toEqual({
      volume0: "1000000",
      volume1: "999000",
      fees0: "500",
      fees1: "0",
      swaps: "1",
      sqrtPriceX96: "79228162514264337593543950336",
      liquidity: "1000000000000000000",
      tick: "-3",
      tickHigh: "-3",
      tickLow: "-3",
    });
  });

  it("uses each swap's own fee", async () => {
    const run = new Run();
    await run.deliverAll([...listedLogs(POOL_ID), swap(POOL_ID, 11n, 0, 2_000_000n, -1_000_000n, 1, 3_000)]);
    expect(poolPoints(run)[0]!.values).toMatchObject({ fees0: "0", fees1: "3000", volume0: "2000000", volume1: "1000000" });
  });

  it("counts added and removed liquidity and skips a zero-delta call", async () => {
    const run = new Run();
    await run.deliverAll([...listedLogs(POOL_ID), modify(POOL_ID, 11n, 0, 700n), modify(POOL_ID, 11n, 1, -200n), modify(POOL_ID, 11n, 2, 0n)]);
    expect(poolPoints(run)[0]!.values).toEqual({ mints: "1", liquidityAdded: "700", burns: "1", liquidityRemoved: "200" });
  });

  it("keeps a donation out of the swap fees and counts it once as a donation", async () => {
    const run = new Run();
    await run.deliverAll([...listedLogs(POOL_ID), swap(POOL_ID, 11n, 0, -1_000_000n, 999_000n, 0), donate(POOL_ID, 11n, 1, 40n, 7n)]);
    expect(poolPoints(run)[0]!.values).toMatchObject({ fees0: "500", fees1: "0", swaps: "1", donations0: "40", donations1: "7", donates: "1" });
    expect((poolPoints(run)[0]!.values as Record<string, string>).donatesUnverified).toBeUndefined();
  });

  describe("per-NFT donation attribution", () => {
    const KEY = `0x${"00".repeat(31)}2a` as const;
    const pledge = (block: bigint, liquidity: bigint): LogSpec => ({
      source: "LPVault",
      event: "PositionPledged",
      args: { positionKey: KEY, account: addr(0xc1), marketId: 2n, from: addr(0xc0), liquidity, credit: 1n },
      address: V4.lpVault,
      block,
      logIndex: 0,
    });
    const modifyKey = (block: bigint, logIndex: number, liquidityDelta: bigint): LogSpec => {
      const m = modify(POOL_ID, block, logIndex, liquidityDelta);
      return { ...m, args: { ...m.args, salt: KEY } };
    };
    const nftPoints = (run: Run) => run.store.rows(schema.seriesPoint).filter((r) => r.scopeKind === "nft" && r.resolution === "hour");
    /** A run with the pool listed and the NFT's pool and ticks ([-60, 60)) answered by positionInfo. */
    const pledgedRun = async () => {
      const run = new Run();
      run.client.readContract = async () => [POOL_ID, -60, 60, 0n];
      await run.deliverAll(listedLogs(POOL_ID));
      return run;
    };

    it("gives a pledged NFT in range its verified share, amount × L_nft / L_active", async () => {
      const run = await pledgedRun();
      // L_active = 1e18 after the swap; the NFT's 2.5e17 is a quarter of it.
      await run.deliverAll([pledge(11n, 25n * 10n ** 16n), swap(POOL_ID, 12n, 0, -5n, 4n, 0), donate(POOL_ID, 12n, 1, 1_000n, 400n)]);
      // The pool's fee growth rounds down twice: just under 250 and 100.
      const share = (amount: bigint) => shareOf(amount, 25n * 10n ** 16n, 10n ** 18n).toString();
      expect(share(1_000n)).toBe("249");
      expect(nftPoints(run)).toMatchObject([{ scopeKey: `1:${V4.lpVault}:${KEY}`, values: { donations0: share(1_000n), donations1: share(400n) } }]);
      expect(poolPoints(run)[0]!.values).toMatchObject({ donations0: "1000", donations1: "400", fees0: "0" });
    });

    it("follows liquidity added to the NFT in the pool and moves the active liquidity in range", async () => {
      const run = await pledgedRun();
      await run.deliverAll([pledge(11n, 25n * 10n ** 16n), swap(POOL_ID, 12n, 0, -5n, 4n, 0)]);
      // The LPVault adds 7.5e17 to the NFT: the pool's ModifyLiquidity (salt = token ID), then the LPVault's own log.
      await run.deliver(modifyKey(13n, 0, 75n * 10n ** 16n));
      await run.deliver({ source: "LPVault", event: "LiquidityAdded", args: { positionKey: KEY, payer: addr(0xc0), liquidity: 75n * 10n ** 16n, credit: 1n, amount0: 1n, amount1: 1n }, address: V4.lpVault, block: 13n, logIndex: 1 });
      await run.deliver(donate(POOL_ID, 14n, 0, 1_750n, 0n));
      // L_nft = 1e18 of L_active = 1.75e18.
      expect(nftPoints(run).find((p) => p.blockNumber === 14n)?.values).toMatchObject({ donations0: shareOf(1_750n, 10n ** 18n, 175n * 10n ** 16n).toString(), donations1: "0" });
    });

    it("leaves the share unverified, at pool level only, before the pool's first swap", async () => {
      const run = await pledgedRun();
      await run.deliverAll([pledge(11n, 10n ** 17n), donate(POOL_ID, 12n, 0, 1_000n, 0n)]);
      expect(nftPoints(run)).toMatchObject([{ values: { donatesUnverified: "1" } }]);
      expect((nftPoints(run)[0]!.values as Record<string, string>).donations0).toBeUndefined();
      expect(poolPoints(run)[0]!.values).toMatchObject({ donations0: "1000", donatesUnverified: "1" });
    });

    it("leaves the share unverified when the pool and the LPVault disagree on the NFT's liquidity", async () => {
      const run = await pledgedRun();
      // A third party adds to the NFT through the PositionManager: no LPVault log follows.
      await run.deliverAll([pledge(11n, 10n ** 17n), swap(POOL_ID, 12n, 0, -5n, 4n, 0)]);
      await run.deliver(modifyKey(13n, 0, 5n));
      await run.deliver(donate(POOL_ID, 14n, 0, 1_000n, 0n));
      expect(nftPoints(run)).toMatchObject([{ values: { donatesUnverified: "1" } }]);
    });

    it("attributes nothing to an NFT out of range, and nothing after its release", async () => {
      const run = await pledgedRun();
      await run.deliverAll([pledge(11n, 10n ** 17n), swap(POOL_ID, 12n, 0, -5n, 4n, 60), donate(POOL_ID, 12n, 1, 1_000n, 0n)]);
      expect(nftPoints(run)).toEqual([]);
      await run.deliver({ source: "LPVault", event: "PositionReleased", args: { positionKey: KEY, account: addr(0xc1), recipient: addr(0xc0), liquidity: 10n ** 17n, credit: 1n }, address: V4.lpVault, block: 13n, logIndex: 0 });
      await run.deliverAll([swap(POOL_ID, 14n, 0, -5n, 4n, 0), donate(POOL_ID, 14n, 1, 1_000n, 0n)]);
      expect(nftPoints(run)).toEqual([]);
    });
  });

  it("writes nothing for a pool no market lists", async () => {
    const run = new Run();
    await run.deliverAll([...listedLogs(POOL_ID), swap(OTHER_ID, 11n, 0, -5n, 4n, 0), modify(OTHER_ID, 11n, 1, 9n), donate(OTHER_ID, 11n, 2, 1n, 1n)]);
    expect(run.store.rows(schema.seriesPoint)).toEqual([]);
  });

  it("writes nothing before the market's listing block", async () => {
    const run = new Run();
    await run.deliverAll([swap(POOL_ID, 9n, 0, -5n, 4n, 0), ...listedLogs(POOL_ID)]);
    expect(run.store.rows(schema.seriesPoint)).toEqual([]);
  });

  it("keeps one row when a pool is listed again", async () => {
    const run = new Run();
    await run.deliverAll([...listedLogs(POOL_ID, 1n, 10n), ...listedLogs(POOL_ID, 3n, 12n)]);
    expect(run.store.rows(schema.ammPoolId)).toMatchObject([{ poolId: POOL_ID, listedBlock: 10n }]);
  });

  it("keeps a hooked pool's held amounts from its Initialize and exports them once listed", async () => {
    const run = new Run();
    const price = 79228162514264337593543950336n;
    const init = (id: `0x${string}`, hooks: `0x${string}`): LogSpec => ({
      source: "UniswapV4PoolManager",
      event: "Initialize",
      args: { id, currency0: addr(0xa0), currency1: addr(0xa1), fee: 0x800000, tickSpacing: 60, hooks, sqrtPriceX96: price, tick: 0 },
      address: MANAGER,
      block: 5n,
      logIndex: 0,
    });
    await run.deliverAll([
      init(POOL_ID, addr(0x80c0)),
      init(OTHER_ID, `0x${"00".repeat(20)}`),
      modify(POOL_ID, 6n, 0, 10n ** 18n), // before the listing: counted, not exported
      ...listedLogs(POOL_ID),
      swap(POOL_ID, 11n, 0, -1_000n, 990n, 0),
      modify(OTHER_ID, 11n, 1, 10n ** 18n),
    ]);
    const [a0, a1] = liquidityAmounts(price, -60, 60, 10n ** 18n);
    expect(run.store.rows(schema.v4PoolTvl).map((r) => [r.poolId, r.amount0, r.amount1, r.complete])).toEqual([[POOL_ID, a0 + 1_000n, a1 - 990n, true]]);
    expect(poolPoints(run)).toMatchObject([{ scopeKey: `1:${POOL_ID}`, values: { tvl0: (a0 + 1_000n).toString(), tvl1: (a1 - 990n).toString() } }]);
  });

  it("marks a listed pool first seen after its Initialize incomplete and exports no amounts", async () => {
    const run = new Run();
    await run.deliverAll([...listedLogs(POOL_ID), modify(POOL_ID, 11n, 0, 10n ** 18n), swap(POOL_ID, 11n, 1, -1_000n, 990n, 0)]);
    expect(run.store.rows(schema.v4PoolTvl).map((r) => r.complete)).toEqual([false]);
    expect(poolPoints(run).every((p) => (p.values as Record<string, string>).tvl0 === undefined)).toBe(true);
  });
});
