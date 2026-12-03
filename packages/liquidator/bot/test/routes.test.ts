// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Route finding: a set route first, else the best V4Quoter path, direct or through one connector, over the hookless
// v4 fee tiers and the market's own pool; kept for its time to live.

import { describe, expect, it } from "vitest";
import { type Address, getAddress, zeroAddress } from "viem";
import type { ReadCall } from "../src/chain.ts";
import { RouteFinder } from "../src/routes.ts";
import type { Route } from "../src/swaps.ts";

const addr = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const QUOTER = addr(0x9a);
const USDC = addr(0xc0);
const USDT = addr(0xc2);
const GHO = addr(0xc4);
const CBBTC = addr(0xb7);
const WBTC = addr(0xb8);
const HOOK = addr(0x5080);

type Path = { intermediateCurrency: Address; fee: number; tickSpacing: number; hooks: Address }[];

/** A V4Quoter stand-in: `pools` answers a rate per (from, to, fee, hooks); a path through a missing pool reverts. */
function quoter(pools: Record<string, number>) {
  const calls: Path[] = [];
  const read = async <T>(c: ReadCall): Promise<T> => {
    if (c.functionName === "decimals") return 18 as T;
    if (c.functionName !== "quoteExactInput") throw new Error(`unexpected read ${c.functionName}`);
    const [{ exactCurrency, path, exactAmount }] = c.args as [{ exactCurrency: Address; path: Path; exactAmount: bigint }];
    calls.push(path);
    let amount = Number(exactAmount);
    let from = exactCurrency;
    for (const hop of path) {
      const rate = pools[`${from}>${hop.intermediateCurrency}:${hop.fee}:${hop.hooks}`];
      if (rate === undefined) throw new Error("no pool");
      amount *= rate;
      from = hop.intermediateCurrency;
    }
    return [BigInt(Math.floor(amount)), 0n] as T;
  };
  return { read, calls };
}

describe("RouteFinder", () => {
  const ctx = { connectors: [USDT, USDC, GHO], marketPool: null };

  it("uses a set route for the pair before quoting", async () => {
    const set: Route = { tokenIn: USDT, hops: [{ kind: "v3", tokenOut: GHO, fee: 100 }] };
    const q = quoter({});
    expect(await new RouteFinder(q, [set], QUOTER).route(USDT, GHO, ctx)).toBe(set);
    expect(q.calls).toHaveLength(0);
  });

  it("finds GHO through the GHO/USDC v4 pool when it beats the direct pool", async () => {
    const q = quoter({
      [`${USDT}>${GHO}:3000:${zeroAddress}`]: 0.97,
      [`${USDT}>${USDC}:100:${zeroAddress}`]: 0.9999,
      [`${USDC}>${GHO}:100:${zeroAddress}`]: 0.9995,
    });
    const route = await new RouteFinder(q, [], QUOTER).route(USDT, GHO, ctx);
    expect(route).toEqual({
      tokenIn: USDT,
      hops: [
        { kind: "v4", tokenOut: USDC, fee: 100, tickSpacing: 1, hooks: zeroAddress },
        { kind: "v4", tokenOut: GHO, fee: 100, tickSpacing: 1, hooks: zeroAddress },
      ],
    });
  });

  it("tries the market's own hooked pool between its two tokens", async () => {
    const q = quoter({ [`${CBBTC}>${WBTC}:100:${HOOK}`]: 0.999, [`${CBBTC}>${WBTC}:500:${zeroAddress}`]: 0.99 });
    const marketPool = { currency0: CBBTC, currency1: WBTC, fee: 100, tickSpacing: 1, hooks: HOOK };
    const route = await new RouteFinder(q, [], QUOTER).route(CBBTC, WBTC, { connectors: [CBBTC, WBTC], marketPool });
    expect(route?.hops).toEqual([{ kind: "v4", tokenOut: WBTC, fee: 100, tickSpacing: 1, hooks: HOOK }]);
  });

  it("keeps a found route for its time to live, and answers null when nothing quotes", async () => {
    let now = 0;
    const q = quoter({ [`${USDT}>${GHO}:500:${zeroAddress}`]: 1 });
    const finder = new RouteFinder(q, [], QUOTER, 1_000, () => now);
    await finder.route(USDT, GHO, ctx);
    const n = q.calls.length;
    await finder.route(USDT, GHO, ctx);
    expect(q.calls.length).toBe(n);
    now = 1_001;
    await finder.route(USDT, GHO, ctx);
    expect(q.calls.length).toBe(2 * n);
    expect(await finder.route(USDC, GHO, ctx)).toBeNull();
  });

  it("finds nothing without a quoter", async () => {
    expect(await new RouteFinder(quoter({}), [], undefined).route(USDT, GHO, ctx)).toBeNull();
  });
});
