// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Run from contracts/: node --test script/e2e/faucet-lp.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import { type LpMarket, chooseLpMarkets } from "./faucet-lp.ts";

const SYM: Record<string, string> = { "0xc": "USDC", "0xt": "USDT", "0xe": "WETH", "0xb": "WBTC" };
const sym = (t: string) => SYM[t]!;
const LOOP_STABLE = "0x" + "11".repeat(32);
const LOOP_WETH = "0x" + "22".repeat(32);
const V4_HOOKLESS = "0x" + "33".repeat(32);
const m = (name: string, kind: string, integrationKind: string, poolId: string, token0: string, token1: string): LpMarket => ({ name, kind, integrationKind, poolId, token0, token1 });
const both = (name: string, integrationKind: string, poolId: string, token0: string, token1: string) =>
  ["full-range", "custom-range"].map((kind) => m(name, kind, integrationKind, poolId, token0, token1));

/** The full local world: every venue. */
const FULL = [
  ...both("uni-WETH-USDC-500", "uniswap-v3", "0xpool1", "0xe", "0xc"),
  ...both("uni-USDC-USDT-100", "uniswap-v3", "0xpool2", "0xc", "0xt"),
  ...both("slip-USDC-USDT-cl1", "slipstream", "0xpool3", "0xc", "0xt"),
  ...both("univ4-USDC-USDT-100", "uniswap-v4", V4_HOOKLESS, "0xc", "0xt"),
  ...both("univ4-loop-WETH-USDC", "uniswap-v4", LOOP_WETH, "0xe", "0xc"),
  ...both("univ4-loop-USDC-USDT", "uniswap-v4", LOOP_STABLE, "0xc", "0xt"),
  m("WBTC/USDC", "full-range", "uniswap-v2", "0xpool4", "0xb", "0xc"),
];
const names = (list: LpMarket[]) => list.map((x) => `${x.name} ${x.kind}`);

test("the full world keeps the faucet's markets: one Full range market per venue, USDC/USDT first", () => {
  const { venues, loop } = chooseLpMarkets(FULL, [LOOP_STABLE, LOOP_WETH], sym);
  assert.deepEqual(names(venues), [
    "uni-USDC-USDT-100 full-range",
    "slip-USDC-USDT-cl1 full-range",
    "univ4-USDC-USDT-100 full-range",
    "WBTC/USDC full-range",
  ]);
  // No venue pick is a Loop market, so the grant adds one free LoopHook position.
  assert.deepEqual([loop?.name, loop?.kind], ["univ4-loop-USDC-USDT", "custom-range"]);
});

test("the small world: Uniswap v3 and the LoopHook pool, which is already a venue pick, so no extra Loop position", () => {
  const slim = FULL.filter((x) => x.name === "uni-USDC-USDT-100" || x.name === "univ4-loop-USDC-USDT");
  const { venues, loop } = chooseLpMarkets(slim, [LOOP_STABLE], sym);
  assert.deepEqual(names(venues), ["uni-USDC-USDT-100 full-range", "univ4-loop-USDC-USDT full-range"]);
  assert.equal(loop, undefined);
});

test("a hookless v4 pool comes before a LoopHook pool for the v4 pick; a venue without markets gives no pick", () => {
  const { venues } = chooseLpMarkets(FULL.filter((x) => x.integrationKind === "uniswap-v4"), [LOOP_STABLE, LOOP_WETH], sym);
  assert.deepEqual(names(venues), ["univ4-USDC-USDT-100 full-range"]);
  assert.deepEqual(chooseLpMarkets([], [LOOP_STABLE], sym), { venues: [] });
});

test("no LoopHook pool in loop-hook.json: no Loop position, and PoolIds compare case-insensitively", () => {
  assert.equal(chooseLpMarkets(FULL, [], sym).loop, undefined);
  const upper = chooseLpMarkets(FULL.filter((x) => x.poolId === LOOP_WETH), [LOOP_WETH.toUpperCase().replace("0X", "0x")], sym);
  assert.equal(upper.venues[0]?.poolId, LOOP_WETH);
  assert.equal(upper.loop, undefined);
});
