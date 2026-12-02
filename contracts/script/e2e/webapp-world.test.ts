// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The small local world (webapp-world.mjs) still covers the whole app with one market per product, and stays small.
// Run from contracts/: node --test script/e2e/webapp-world.test.ts

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chooseLpMarkets } from "./faucet-lp.ts";

const dir = mkdtempSync(join(tmpdir(), "webapp-world-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const out = join(dir, "webapp-world.json");
const gen = spawnSync(process.execPath, [fileURLToPath(new URL("./webapp-world.mjs", import.meta.url)), out], { encoding: "utf8" });
assert.equal(gen.status, 0, gen.stderr);
const c = JSON.parse(readFileSync(out, "utf8"));
const sym = (ref: string) => ref.replace("$world:.tokens.", "");
const markets = c.listing.markets as { name: string; integrationId: number; spoke: string; pool: string }[];
const loopPools = new Set((c.loopHook.pools as { name: string }[]).map(({ name }) => name));
const loopMarkets = markets.filter(({ pool }) => loopPools.has(pool));
const borrowMarkets = markets.filter(({ pool }) => !loopPools.has(pool));
const reserves = c.listing.debtReserves as { spoke: string; symbol: string }[];
const kindOf = (id: number) => (c.integrations as { integrationId: number; kind: string }[]).find((i) => i.integrationId === id)?.kind;

test("Lend: GHO, USDC and USDT on the Hub's Lend Spoke", () => {
  assert.deepEqual(c.aavePayload.debtAssets.map((a: { symbol: string }) => a.symbol).sort(), ["GHO", "USDC", "USDT"]);
  assert.equal(c.aavePayload.hubs.length, 1);
  assert.ok(c.aaveLocal.spokes.some((s: { label: string }) => s.label === c.aavePayload.hubs[0].lendSpoke));
});

test("Borrow: one market on a Uniswap v3 pool, its Spoke lending GHO, USDC and USDT", () => {
  assert.deepEqual(borrowMarkets.map(({ name }) => name), ["uni-USDC-USDT-100"]);
  const [m] = borrowMarkets;
  assert.equal(kindOf(m!.integrationId), "uniswap-v3");
  assert.deepEqual(reserves.filter(({ spoke }) => spoke === m!.spoke).map(({ symbol }) => symbol).sort(), ["GHO", "USDC", "USDT"]);
  assert.ok(c.world.uniswapPools.some((p: { name: string }) => p.name === m!.pool));
});

test("Loop: the Stable USDC/USDT LoopHook market with GHO debt, routed through the GHO/USDC and GHO/USDT v4 pools", () => {
  assert.deepEqual(loopMarkets.map(({ name }) => name), ["univ4-loop-USDC-USDT"]);
  const [m] = loopMarkets;
  assert.equal(kindOf(m!.integrationId), "uniswap-v4");
  assert.equal(c.loopHook.integrationId, m!.integrationId);
  assert.deepEqual(c.loopHook.routedDebtAssets.map(sym), ["GHO"]);
  assert.ok(reserves.some(({ spoke, symbol }) => spoke === m!.spoke && symbol === "GHO"));
  const v4 = c.world.uniswapV4Pools.map((p: { a: string; b: string }) => [p.a, p.b].sort().join("/"));
  assert.ok(v4.includes("GHO/USDC") && v4.includes("GHO/USDT"));
  // The LoopExecutor's router stand-in needs the v3 factory, and flash loans the Aave V3 pool.
  assert.ok(c.loopHook.v3Factory && c.loopHook.flashPool);
});

test("Umbrella: the first GHO debt reserve's Spoke has a market (umbrella.ps1 takes its RiskModule)", () => {
  const gho = reserves.find(({ symbol }) => symbol === "GHO");
  assert.ok(gho && markets.some(({ spoke }) => spoke === gho.spoke));
});

test("the faucet gives LP on a Borrow market and on the Loop market in this world", () => {
  const token = (s: string) => `0x${s}`;
  const listed = markets.flatMap((m) => ["full-range", "custom-range"].map((kind) => {
    const [a, b] = m.pool.split("-");
    return { name: m.name, kind, integrationKind: kindOf(m.integrationId)!, poolId: m.pool, token0: token(a!), token1: token(b!) };
  }));
  const { venues, loop } = chooseLpMarkets(listed, [...loopPools], (t) => t.slice(2));
  // A free and a pledged position on each venue's market: Uniswap v3 Borrow and the v4 Loop market; no extra Loop one.
  assert.deepEqual(venues.map((m) => m.name), ["uni-USDC-USDT-100", "univ4-loop-USDC-USDT"]);
  assert.equal(loop, undefined);
});

test("the world is small: four tokens, four Uniswap pools, no Slipstream or v2 pool, two integrations", () => {
  assert.deepEqual(c.world.tokens.map((t: { symbol: string }) => t.symbol).sort(), ["GHO", "USDC", "USDT", "WETH"]);
  assert.equal(c.world.uniswapPools.length + c.world.uniswapV4Pools.length, 4);
  assert.equal(c.world.slipstreamPools.length, 0);
  assert.equal(c.world.uniswapV2Pools, undefined);
  assert.deepEqual(c.integrations.map((i: { integrationId: number }) => i.integrationId), [1, 3]);
  assert.equal(c.listing.spokes.length, 2);
  // No reference to a token the world no longer deploys.
  for (const ref of JSON.stringify(c).matchAll(/\$world:\.(?:tokens|feeds)\.([A-Za-z0-9]+)/g)) {
    assert.ok(["GHO", "USDC", "USDT", "WETH"].includes(ref[1]!), ref[0]);
  }
});
