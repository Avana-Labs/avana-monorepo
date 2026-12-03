// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The state floor of a restored development node: reads pinned before it are made at it, only development nodes take
// one, and a log handler's read before the floor goes to the floor while the log itself is indexed.

import { beforeAll, describe, expect, it } from "vitest";
import { parseStateFloors, stateFloor, stateReadBlock } from "../src/lib/stateFloor.ts";

const BASE_DEV = 31338;

describe("state floor", () => {
  it("parses one floor per development chain", () => {
    const f = parseStateFloors("31337:5294, 31338:17882");
    expect([...f]).toEqual([
      [31337, 5294n],
      [31338, 17882n],
    ]);
    expect(stateFloor(31337, f)).toBe(5294n);
    expect(stateFloor(1, f)).toBe(0n);
  });

  it("is empty when unset, so a network's reads stay at their block", () => {
    const f = parseStateFloors(undefined);
    expect(f.size).toBe(0);
    expect(stateReadBlock(8453, 1462n, f)).toBe(1462n);
  });

  it("moves a read before the floor to the floor and leaves a later read", () => {
    const f = parseStateFloors("31338:17882");
    expect(stateReadBlock(BASE_DEV, 1462n, f)).toBe(17882n);
    expect(stateReadBlock(BASE_DEV, 17900n, f)).toBe(17900n);
  });

  it("refuses a floor on a network and a malformed entry", () => {
    expect(() => parseStateFloors("8453:100")).toThrow(/not a development node/);
    expect(() => parseStateFloors("31337")).toThrow(/<chainId>:<block>/);
  });
});

describe("a log handler on a restored node", () => {
  let harness: typeof import("./harness/run.ts");
  beforeAll(async () => {
    // Read when the handlers load.
    process.env.INDEXER_STATE_FLOOR = `${BASE_DEV}:17882`;
    harness = await import("./harness/run.ts");
  });

  it("indexes a market listed before the floor and reads its pool's fee at the floor", async () => {
    const { Run, addr } = harness;
    const run = new Run(BASE_DEV);
    const reads: unknown[] = [];
    run.client.readContract = (async (req: { blockNumber?: bigint }) => {
      reads.push(req.blockNumber);
      return 500;
    }) as never;
    const pool = `0x${"00".repeat(12)}${addr(0xf5).slice(2)}` as const;
    const riskModule = addr(0x101);
    await run.deliverAll([
      { source: "RiskModule", event: "MarketListed", args: { marketId: 1n, pool, kind: 0, bandLower: -887_220, bandUpper: 887_220, unitDecimals: 18 }, address: riskModule, block: 1462n, logIndex: 0 },
      { source: "RiskModule", event: "MarketListed", args: { marketId: 2n, pool, kind: 1, bandLower: -60, bandUpper: 60, unitDecimals: 18 }, address: riskModule, block: 1462n, logIndex: 1 },
      { source: "RiskModule", event: "PoolListed", args: { pool, spoke: addr(0xf9), fullRange: 1n, customRange: 2n, listingTick: 0, ltvBps: 9_000 }, address: riskModule, block: 1462n, logIndex: 2 },
    ]);
    expect(reads).toEqual([17882n]);
    const schema = (await import("./harness/schema.ts")).default;
    expect(run.store.rows(schema.ammPool)).toMatchObject([{ pool: addr(0xf5), feePips: 500, listedBlock: 1462n }]);
  });

  it("reads a hooked pool's key, an approved hook's executor and a pledged v4 NFT's range at the floor", async () => {
    const { Run, addr } = harness;
    const run = new Run(BASE_DEV);
    const reads: [string, unknown][] = [];
    const HOOK = addr(0x20c0);
    const EXECUTOR = addr(0x20e0);
    const POOL_ID = `0x${"7c".repeat(32)}` as const;
    run.client.readContract = (async (req: { functionName: string; blockNumber?: bigint }) => {
      reads.push([req.functionName, req.blockNumber]);
      if (req.functionName === "poolKey") return { currency0: addr(1), currency1: addr(2), fee: 0x800000, tickSpacing: 1, hooks: HOOK };
      if (req.functionName === "EXECUTOR") return EXECUTOR;
      if (req.functionName === "HOOK") return HOOK;
      return [POOL_ID, -60, 60, 0n];
    }) as never;
    const vault = addr(0x300);
    await run.deliverAll([
      { source: "UniswapV4Integration", event: "HookApprovalSet", args: { hook: HOOK, approved: true }, address: vault, block: 552n, logIndex: 0 },
      { source: "UniswapV4Integration", event: "PoolRegistered", args: { poolId: POOL_ID, currency0: addr(1), currency1: addr(2), fee: 0x800000, tickSpacing: 1 }, address: vault, block: 557n, logIndex: 0 },
      { source: "LPVault", event: "PositionPledged", args: { positionKey: `0x${"00".repeat(31)}2a`, account: addr(0xc1), marketId: 2n, from: addr(0xc0), liquidity: 1n, credit: 1n }, address: vault, block: 600n, logIndex: 0 },
    ]);
    expect(reads).toEqual([["EXECUTOR", 17882n], ["HOOK", 17882n], ["poolKey", 17882n], ["positionInfo", 17882n]]);
  });
});
