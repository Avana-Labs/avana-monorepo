// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The manifest's `pools`: every Uniswap pool of a test world, for the app's swap route (v2 and v3 by address, v4 by
// PoolKey and ID, LoopHook pools flagged), and the schema accepting a manifest with or without them.

import { getAddress } from "viem";
import { describe, expect, it } from "vitest";
import { worldPools } from "../src/manifest/produce.ts";
import { validate } from "../src/manifest/schema.ts";
import { sampleManifest } from "./fixtures/manifest.ts";

const T = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const config = {
  world: {
    uniswapV2Pools: [{ name: "WBTC-USDC-v2", a: "WBTC", b: "USDC" }],
    uniswapPools: [{ name: "USDC-USDT-100", a: "USDC", b: "USDT", fee: 100 }, { name: "LINK-WETH-3000", a: "LINK", b: "WETH", fee: 3000 }],
  },
};
const world = {
  tokens: { USDC: T(0x30), USDT: T(0x20), WBTC: T(0x10), LINK: T(0x40), WETH: T(0x50) },
  uniswapV2Pools: { "WBTC-USDC-v2": T(0xa1) },
  uniswapPools: { "USDC-USDT-100": T(0xa2) },
  uniswapV4Pools: { "USDC-USDT-v4-100": { currency0: T(0x20), currency1: T(0x30), fee: 100, tickSpacing: 1, hooks: T(0), poolId: `0x${"11".repeat(32)}`, referencePool: T(0xa2) } },
};
const loopHook = { pools: { "USDC-GHO-v4-loop": { currency0: T(0x30), currency1: T(0x60), fee: 8388608, tickSpacing: 1, hooks: T(0xbb), poolId: `0x${"22".repeat(32)}`, mode: "stable" } } };

describe("worldPools", () => {
  const pools = worldPools(config, world, loopHook);

  it("lists each recorded pool once: v2 and v3 by address with sorted tokens, v4 by PoolKey, LoopHook pools flagged", () => {
    expect(pools.map((p) => [p.name, p.venue, p.loop])).toEqual([
      ["WBTC-USDC-v2", "uniswap-v2", false],
      ["USDC-USDT-100", "uniswap-v3", false],
      ["USDC-USDT-v4-100", "uniswap-v4", false],
      ["USDC-GHO-v4-loop", "uniswap-v4", true],
    ]);
    const v2 = pools[0]!;
    expect([v2.currency0, v2.currency1, v2.fee, v2.tickSpacing, v2.poolId]).toEqual([T(0x10), T(0x30), 3000, null, null]);
    const v3 = pools[1]!;
    expect([v3.address, v3.currency0, v3.currency1, v3.fee]).toEqual([T(0xa2), T(0x20), T(0x30), 100]);
    const loop = pools[3]!;
    expect([loop.address, loop.fee, loop.tickSpacing, loop.hooks]).toEqual([null, 8388608, 1, T(0xbb)]);
  });

  it("leaves out a pool the config lists but world.json lacks", () => {
    expect(pools.some((p) => p.name === "LINK-WETH-3000")).toBe(false);
  });

  it("is accepted by the schema, and a manifest without pools still is", () => {
    const m = sampleManifest();
    expect(validate({ ...m, pools })).toEqual([]);
    expect(validate(m)).toEqual([]);
    expect(validate({ ...m, pools: [{ ...pools[0], venue: "slipstream" }] }).length).toBeGreaterThan(0);
  });
});
