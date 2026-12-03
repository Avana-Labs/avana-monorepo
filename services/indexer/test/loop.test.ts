// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// LoopHook, LoopExecutor and Uniswap v4 LPVault events: a registered pool's log carries the hook read from its key, an
// approved hook's executor is read and confirmed, a loop or unwind from that executor (and no other address) writes
// its execution and one-time costs (its own swaps' fees, gas) into the NFT's `nft` series. The interim ABIs match the
// Solidity sources they were written from.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AbiEvent } from "viem";
import schema from "ponder:schema";
import { loopExecutorAbi, loopHookStableAbi, loopHookVolatileAbi, uniswapV4IntegrationAbi } from "../src/config/loopAbis.ts";
import { type LogSpec, Run, addr, eventOf, registered } from "./harness/run.ts";
import { V4 } from "./harness/manifest.ts";

const MANAGER = addr(0x4444);
const HOOK = addr(0x20c0);
const EXECUTOR = addr(0x20e0);
const POOL_ID = `0x${"7c".repeat(32)}` as const;
const KEY = `0x${"00".repeat(31)}2a` as const;
const ZERO_TOTALS = { borrowed: 0n, swappedIn: 0n, swappedOut: 0n, repaid: 0n, refundedDebt: 0n, refundedOther: 0n, liquidityAdded: 0n, finalDebt: 0n, healthFactor: 0n, routedIn: [0n, 0n], routedOut: [0n, 0n], routedRefunded: [0n, 0n] };

const listed: LogSpec[] = [
  { source: "RiskModule", event: "MarketListed", args: { marketId: 1n, pool: POOL_ID, kind: 0, bandLower: -887_220, bandUpper: 887_220, unitDecimals: 18 }, address: V4.riskModule, block: 10n, logIndex: 0 },
  { source: "RiskModule", event: "MarketListed", args: { marketId: 2n, pool: POOL_ID, kind: 1, bandLower: -60, bandUpper: 60, unitDecimals: 18 }, address: V4.riskModule, block: 10n, logIndex: 1 },
  { source: "RiskModule", event: "PoolListed", args: { pool: POOL_ID, spoke: addr(0xb0), fullRange: 1n, customRange: 2n, listingTick: 0, ltvBps: 9_000 }, address: V4.riskModule, block: 10n, logIndex: 2 },
];
const pledge: LogSpec = { source: "LPVault", event: "PositionPledged", args: { positionKey: KEY, account: addr(0xc1), marketId: 2n, from: addr(0xc0), liquidity: 10n ** 17n, credit: 1n }, address: V4.lpVault, block: 11n, logIndex: 0 };
const swap = (block: bigint, logIndex: number, amount0: bigint, amount1: bigint): LogSpec => ({
  source: "UniswapV4PoolManager",
  event: "Swap",
  args: { id: POOL_ID, sender: addr(0xc0), amount0, amount1, sqrtPriceX96: 79228162514264337593543950336n, liquidity: 10n ** 18n, tick: 0, fee: 100 },
  address: MANAGER,
  block,
  logIndex,
});
const loopExecuted = (block: bigint, logIndex: number, address: `0x${string}` = EXECUTOR): LogSpec => ({
  source: "LoopExecutor",
  event: "LoopExecuted",
  args: { wallet: addr(0xc0), positionKey: KEY, marketId: 2n, reserveId: 1n, totals: { ...ZERO_TOTALS, borrowed: 1_000_000n, swappedIn: 500_000n, liquidityAdded: 7n, finalDebt: 1_000_000n, healthFactor: 2n * 10n ** 18n } },
  address,
  block,
  logIndex,
});
const nftPoints = (run: Run) => run.store.rows(schema.seriesPoint).filter((r) => r.scopeKind === "nft" && r.resolution === "hour");

/** Contract reads: the NFT's pool and ticks, the hook's executor and the executor's hook. */
const reads = (executorHook: `0x${string}` = HOOK) => async ({ functionName }: { functionName: string }) => {
  if (functionName === "positionInfo") return [POOL_ID, -60, 60, 0n];
  if (functionName === "EXECUTOR") return EXECUTOR;
  if (functionName === "HOOK") return executorHook;
  throw new Error(`unexpected read ${functionName}`);
};
const approval = (approved = true): LogSpec => ({ source: "UniswapV4Integration", event: "HookApprovalSet", args: { hook: HOOK, approved }, address: V4.lpVault, block: 9n, logIndex: 0 });

async function pledgedRun(): Promise<Run> {
  const run = new Run();
  run.client.readContract = reads() as never;
  await run.deliverAll([approval(), ...listed, pledge]);
  return run;
}

describe("Uniswap v4 LPVault events", () => {
  it("stores a registered pool's hook, read from its key, with the log", async () => {
    const run = new Run();
    run.client.readContract = async () => ({ currency0: addr(1), currency1: addr(2), fee: 0x800000, tickSpacing: 1, hooks: HOOK });
    await run.deliver({ source: "UniswapV4Integration", event: "PoolRegistered", args: { poolId: POOL_ID, currency0: addr(1), currency1: addr(2), fee: 0x800000, tickSpacing: 1 }, address: V4.lpVault, block: 9n, logIndex: 0 });
    expect(run.store.rows(schema.eventLog)).toMatchObject([{ kind: "UniswapV4Integration.PoolRegistered", args: { poolId: POOL_ID, fee: 8388608, hooks: HOOK.toLowerCase() } }]);
  });

  it("records an approved hook's executor once the executor names the hook back", async () => {
    const run = new Run();
    run.client.readContract = reads() as never;
    await run.deliver(approval());
    expect(run.store.rows(schema.loopExecutor)).toMatchObject([{ executor: EXECUTOR.toLowerCase(), hook: HOOK.toLowerCase(), lpVault: V4.lpVault.toLowerCase() }]);
  });

  it("records no executor for a removal, an executor of another hook, or a hook without one", async () => {
    for (const [spec, read] of [
      [approval(false), reads()],
      [approval(), reads(addr(0x999))],
      [approval(), async () => { throw new Error("no EXECUTOR()"); }],
    ] as const) {
      const run = new Run();
      run.client.readContract = read as never;
      await run.deliver(spec);
      expect(run.store.rows(schema.loopExecutor)).toEqual([]);
      expect(run.store.rows(schema.eventLog).map((l) => l.kind)).toEqual(["UniswapV4Integration.HookApprovalSet"]);
    }
  });

  it("logs a pool's StablePair or VolatilePair fee configuration and VolatilePair's fee state", async () => {
    const run = new Run();
    await run.deliverAll([
      { source: "LoopHookStable", event: "FeeConfigUpdated", args: { poolId: POOL_ID, feeConfig: { k: 16_000_000, optimalFeeE6: 100, targetMultiplier: 50, referenceSqrtPriceX96: 79228162514264337593543950336n } }, address: HOOK, block: 9n, logIndex: 0 },
      { source: "LoopHookVolatile", event: "FeeConfigUpdated", args: { poolId: POOL_ID, feeConfig: { restingSpreadE6: 3_000, backrunCaptureFractionE6: 0, midFadeRateE6: 0, maxMidFadeE6: 0, skewRateE6: 0, maxSkewStepE6: 0, maxSkewE6: 3_000, backrunThresholdE6: 0, restoreFractionE6: 0, restoreThresholdE6: 0 } }, address: HOOK, block: 9n, logIndex: 1 },
      { source: "LoopHookVolatile", event: "FeeStateUpdated", args: { poolId: POOL_ID, blockNumber: 12, sqrtPriceTopX96: 1n, askPermFeeE6: 1_500, bidPermFeeE6: 1_500, tempFeeE6: 0, tempOnBid: false }, address: HOOK, block: 12n, logIndex: 0 },
    ]);
    expect(run.store.rows(schema.eventLog).map((l) => [l.kind, (l.args as { feeConfig?: Record<string, unknown> }).feeConfig ? Object.keys((l.args as { feeConfig: Record<string, unknown> }).feeConfig)[0] : null]).sort()).toEqual([
      ["LoopHookStable.FeeConfigUpdated", "k"],
      ["LoopHookVolatile.FeeConfigUpdated", "restingSpreadE6"],
      ["LoopHookVolatile.FeeStateUpdated", null],
    ]);
  });
});

describe("loop executions", () => {
  it("record the execution with the fees of its own swaps in the NFT's pool", async () => {
    const run = await pledgedRun();
    // Another transaction's swap first; then the loop's swap (1,000,000 in at 100 pips) and its LoopExecuted in one transaction.
    await run.deliver(swap(12n, 0, -9_000_000n, 8_999_000n));
    const first = swap(13n, 0, -1_000_000n, 999_000n);
    await run.deliver(first);
    await run.deliverIn(eventOf(first).transaction.hash, loopExecuted(13n, 3));
    expect(run.store.rows(schema.eventLog).map((l) => l.kind)).toContain("LoopExecutor.LoopExecuted");
    expect(nftPoints(run)).toMatchObject([{ scopeKey: `1:${V4.lpVault}:${KEY}`, values: { loops: "1", executionSwapFees0: "100", executionSwapFees1: "0" } }]);
  });

  it("count no swap fees when the transaction did not swap in the pool, and add the gas from the receipt", async () => {
    const run = await pledgedRun();
    await run.deliver(swap(12n, 0, -1_000_000n, 999_000n));
    const spec = loopExecuted(13n, 0);
    const event = { ...eventOf(spec), transactionReceipt: { gasUsed: 300_000n, effectiveGasPrice: 2_000_000_000n } };
    await registered.get("LoopExecutor:LoopExecuted")!({ event, context: { db: run.store.api(), chain: { id: 1, name: "test" }, client: run.client } });
    expect(nftPoints(run)).toMatchObject([{ values: { loops: "1", executionSwapFees0: "0", executionGasWei: "600000000000000" } }]);
  });

  it("ignore the same events from an address that is no approved hook's executor", async () => {
    const run = await pledgedRun();
    await run.deliver(loopExecuted(13n, 0, addr(0xbad)));
    expect(nftPoints(run)).toEqual([]);
    expect(run.store.rows(schema.eventLog).map((l) => l.kind)).not.toContain("LoopExecutor.LoopExecuted");
  });

  it("record an unwind and stop on a position never pledged", async () => {
    const run = await pledgedRun();
    const unwind: LogSpec = {
      source: "LoopExecutor",
      event: "UnwindExecuted",
      args: { wallet: addr(0xc0), positionKey: KEY, marketId: 2n, reserveId: 1n, totals: { flashed: 1n, premium: 0n, repaid: 1n, liquidityRemoved: 1n, swappedIn: 0n, swappedOut: 0n, refundedDebt: 0n, refundedOther: 0n, finalDebt: 0n, healthFactor: 0n, closed: true, routedIn: [0n, 0n], routedOut: [0n, 0n], routedRefunded: [0n, 0n] } },
      address: EXECUTOR,
      block: 14n,
      logIndex: 0,
    };
    await run.deliver(unwind);
    expect(nftPoints(run)).toMatchObject([{ values: { unwinds: "1" } }]);
    const empty = new Run();
    empty.client.readContract = reads() as never;
    await empty.deliver(approval());
    await expect(empty.deliver(loopExecuted(15n, 0))).rejects.toThrow(/without its PositionPledged/);
  });
});

describe("interim ABIs", () => {
  /** `name(type a, type b)` of each Solidity event, struct parameters expanded to tuples, whitespace collapsed. */
  function solidityEvents(file: string): Map<string, string> {
    const path = join(import.meta.dirname, "../../../contracts", file);
    const dir = dirname(path);
    const read = (p: string) => readFileSync(p, "utf8").replace(/\/\/[^\n]*/g, "");
    const src = read(path);
    // Structs of the file and of every file it imports by a relative path (Uniswap's fee configurations live in
    // contracts/dependencies); `PoolId` is a bytes32 value type.
    const imports = [...src.matchAll(/import\s*\{[^}]*\}\s*from\s*"([^"]+)"/g)].map(([, rel]) => rel!).filter((rel) => rel.startsWith("."));
    const sources = [src, ...imports.map((rel) => read(join(dir, rel)))];
    const structs = new Map<string, string>([["PoolId", "bytes32"]]);
    for (const text of sources) {
      for (const [, name, body] of text.matchAll(/struct\s+(\w+)\s*\{([^}]*)\}/g)) {
        structs.set(name!, `(${body!.split(";").map((f) => f.trim().replace(/\s+/g, " ")).filter(Boolean).join(",")})`);
      }
    }
    const out = new Map<string, string>();
    for (const [, name, params] of src.matchAll(/event\s+(\w+)\s*\(([^)]*)\)\s*;/g)) {
      const list = params!.split(",").map((p) => p.trim().replace(/\s+/g, " ")).filter(Boolean).map((p) => {
        const [type, ...rest] = p.split(" ");
        return [structs.get(type!) ?? type, ...rest].join(" ");
      });
      out.set(name!, list.join(","));
    }
    return out;
  }
  const ours = (abi: readonly unknown[]) =>
    new Map(
      (abi as AbiEvent[]).filter((i) => i.type === "event").map((e) => {
        const param = (p: AbiEvent["inputs"][number]): string => {
          const c = (p as { components?: AbiEvent["inputs"] }).components;
          return c ? `(${c.map(param).join(",")})` : p.type;
        };
        return [e.name, e.inputs.map((p) => [param(p), p.indexed ? "indexed" : "", p.name].filter(Boolean).join(" ")).join(",")];
      }),
    );
  /** Drops field names inside tuples, which the Solidity struct text carries and the ABI string does not. */
  const typesOnly = (s: string) => s.replace(/\(([^()]*)\)/g, (_, inner: string) => `(${inner.split(",").map((f) => f.trim().split(" ")[0]).join(",")})`);

  // Reads Uniswap's sources from contracts/dependencies, which only a job that installs the Soldeer packages has.
  const contractDeps = existsSync(join(import.meta.dirname, "../../../contracts/dependencies/uniswap-v4-periphery-ea2bf2e"));
  it.skipIf(!contractDeps)("match ILoopExecutor.sol and IUniswapV4Integration.sol event for event, and the Uniswap events LoopHook emits", () => {
    const uniswap = "dependencies/uniswap-v4-hooks-public-d75a8bf/src";
    const cases = [
      // Every event of the file.
      { files: ["src/interfaces/ILoopExecutor.sol"], abi: loopExecutorAbi, all: true },
      { files: ["src/interfaces/IUniswapV4Integration.sol"], abi: uniswapV4IntegrationAbi, all: true },
      // The events LoopHook emits from Uniswap's interfaces (contracts/src/hooks/LoopHook.sol).
      { files: [`${uniswap}/stable/interfaces/IStableFeeConfiguration.sol`], abi: loopHookStableAbi, all: false },
      { files: [`${uniswap}/volatile/interfaces/IVolatileFeeConfiguration.sol`, `${uniswap}/volatile/interfaces/IVolatilePairHook.sol`], abi: loopHookVolatileAbi, all: false },
    ];
    for (const { files, abi, all } of cases) {
      const sol = new Map(files.flatMap((f) => [...solidityEvents(f)]));
      const mine = ours(abi);
      if (all) expect([...mine.keys()].sort(), files[0]).toEqual([...sol.keys()].sort());
      for (const [name, sig] of mine) expect(typesOnly(sig), `${files[0]} ${name}`).toBe(typesOnly(sol.get(name) ?? "missing"));
    }
    // LoopHook emits exactly these.
    const hook = readFileSync(join(import.meta.dirname, "../../../contracts/src/hooks/LoopHook.sol"), "utf8");
    expect([...hook.matchAll(/emit\s+(\w+)\.(\w+)\(/g)].map(([, iface, event]) => `${iface}.${event}`).sort()).toEqual([
      "IStableFeeConfiguration.FeeConfigUpdated",
      "IVolatileFeeConfiguration.FeeConfigUpdated",
      "IVolatilePairHook.FeeStateUpdated",
    ]);
  });
});
