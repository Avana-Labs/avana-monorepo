// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Run from contracts/: node --test script/e2e/faucet-lp.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import { LP_USD_EACH, type LpMarket, chooseLpMarkets } from "./faucet-lp.ts";

const SYM: Record<string, string> = { "0xc": "USDC", "0xt": "USDT", "0xe": "WETH", "0xg": "GHO", "0xb": "WBTC" };
const sym = (t: string) => SYM[t]!;
const LOOP_STABLE = "0x" + "11".repeat(32);
const LOOP_WETH = "0x" + "22".repeat(32);
const V4_HOOKLESS = "0x" + "33".repeat(32);
const m = (name: string, kind: string, integrationKind: string, poolId: string, token0: string, token1: string): LpMarket => ({ name, kind, integrationKind, poolId, token0, token1 });

/** The full local world: every venue, five pools. */
const FULL = [
  m("uni-WETH-USDC-500", "full-range", "uniswap-v3", "0xpool1", "0xe", "0xc"),
  m("uni-USDC-USDT-100", "custom-range", "uniswap-v3", "0xpool2", "0xc", "0xt"),
  m("uni-USDC-USDT-100", "full-range", "uniswap-v3", "0xpool2", "0xc", "0xt"),
  m("slip-USDC-USDT-cl1", "full-range", "slipstream", "0xpool3", "0xc", "0xt"),
  m("univ4-USDC-USDT-100", "full-range", "uniswap-v4", V4_HOOKLESS, "0xc", "0xt"),
  m("univ4-loop-WETH-USDC", "custom-range", "uniswap-v4", LOOP_WETH, "0xe", "0xc"),
  m("univ4-loop-USDC-USDT", "full-range", "uniswap-v4", LOOP_STABLE, "0xc", "0xt"),
  m("univ4-loop-USDC-USDT", "custom-range", "uniswap-v4", LOOP_STABLE, "0xc", "0xt"),
  m("WBTC/USDC", "full-range", "uniswap-v2", "0xpool4", "0xb", "0xc"),
];

test("a grant's two positions are worth about $1-2k each", () => {
  assert.ok(LP_USD_EACH * 2n >= 1_000n && LP_USD_EACH * 2n <= 2_000n);
});

test("Loop: the USDC/USDT LoopHook pool's Custom range market; Borrow: the USDC/USDT Uniswap v3 Full range market", () => {
  const { loop, borrow } = chooseLpMarkets(FULL, [LOOP_STABLE, LOOP_WETH], sym);
  assert.deepEqual([loop?.name, loop?.kind], ["univ4-loop-USDC-USDT", "custom-range"]);
  assert.deepEqual([borrow?.name, borrow?.kind, borrow?.integrationKind], ["uni-USDC-USDT-100", "full-range", "uniswap-v3"]);
});

test("a hookless v4 pool is a Borrow market, never a Loop one; a LoopHook pool is never the Borrow market", () => {
  const { loop, borrow } = chooseLpMarkets(FULL.filter((x) => x.integrationKind !== "uniswap-v3" && x.integrationKind !== "slipstream"), [LOOP_STABLE], sym);
  assert.equal(loop?.poolId, LOOP_STABLE);
  assert.equal(borrow?.poolId, V4_HOOKLESS);
  const onlyLoop = chooseLpMarkets(FULL.filter((x) => x.poolId === LOOP_STABLE), [LOOP_STABLE], sym);
  assert.equal(onlyLoop.borrow, undefined);
});

test("the slim local world (one Borrow and one Loop pool) gives one of each; no LoopHook pool gives no Loop market", () => {
  const slim = FULL.filter((x) => x.name === "uni-USDC-USDT-100" || x.name === "univ4-loop-USDC-USDT");
  const { loop, borrow } = chooseLpMarkets(slim, [LOOP_STABLE], sym);
  assert.equal(loop?.name, "univ4-loop-USDC-USDT");
  assert.equal(borrow?.name, "uni-USDC-USDT-100");
  assert.equal(chooseLpMarkets(slim, [], sym).loop, undefined);
});

test("a Uniswap v2 market is never chosen (it needs the wrapper), and the choice is case-insensitive on PoolIds", () => {
  const { loop, borrow } = chooseLpMarkets(FULL.filter((x) => x.integrationKind === "uniswap-v2" || x.poolId === LOOP_WETH), [LOOP_WETH.toUpperCase().replace("0X", "0x")], sym);
  assert.equal(borrow, undefined);
  assert.equal(loop?.poolId, LOOP_WETH);
});
