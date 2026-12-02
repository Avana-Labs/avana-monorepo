// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
//
// The small local Anvil stack's world (avana-ops local-anvil): one market per product, generated from
// script/deploy/config/anvil.json. The fewer tokens and pools 02_DeployWorld builds, the faster the stack deploys;
// each world token costs about 27 transactions (the token, its four feeds, its Aave V3 and reference-Spoke
// reserves), each pool about 8 to 10. What it keeps covers the whole app:
// - Lend: GHO, USDC and USDT on the Hub's Lend Spoke.
// - Borrow: USDC/USDT on Uniswap v3 (a Full range and a Custom range market), GHO, USDC and USDT borrowable.
// - Loop: the Stable USDC/USDT LoopHook pool on Uniswap v4 with GHO debt, routed through the hookless GHO/USDC and
//   GHO/USDT v4 pools (create, increase, deleverage, close).
// - Umbrella: the first GHO debt reserve (umbrella.ps1, 12-umbrella-local).
// - The faucet's LP: one Loop and one Borrow position (webapp-faucet.ts, faucet-lp.ts).
// Cut from the full world: the other tokens (DAI, wstETH, WBTC, cbBTC, LINK as a world token), the Slipstream and
// Uniswap v2 integrations and their markets (02 still deploys Slipstream's contracts, which it always does), the
// other Borrow and Loop pools. The test networks keep the full world (avana-ops testnet tier).
//
// Usage: node webapp-world.mjs <output config>
import { readFileSync, writeFileSync } from "node:fs";

const [configPath] = process.argv.slice(2);
if (!configPath) throw new Error("Usage: node webapp-world.mjs <output config>");

/** The kept world, by name. */
export const KEEP = {
  tokens: ["GHO", "USDC", "USDT", "WETH"],
  uniswapPools: ["USDC-USDT-100", "GHO-USDC-100"],
  uniswapV4Pools: ["GHO-USDC-v4-100", "GHO-USDT-v4-100"],
  loopPools: ["USDC-USDT-v4-loop"],
  markets: ["uni-USDC-USDT-100", "univ4-loop-USDC-USDT"],
  integrations: [1, 3],
  cdpSpokes: ["uniV3Stable", "uniV4Stable"],
  debtAssets: ["GHO", "USDC", "USDT"],
};

const template = new URL("../deploy/config/anvil.json", import.meta.url);
const config = JSON.parse(readFileSync(template, "utf8"));
const hub = "avanaEthereum";
const lendSpoke = "lendAvana";
const keep = (list, names, key = "name") => list.filter((x) => names.includes(x[key]));

config.release = "v0.1.2-local";
// One Hub, its Lend Spoke and the two CDP Spokes.
config.aaveLocal.hubs = [hub];
config.aaveLocal.spokes = [...keep(config.aaveLocal.spokes, KEEP.cdpSpokes, "label"), { label: lendSpoke, userReservesLimit: 65535 }];
config.aave.hubs = [{ hub: `$aave:.hubs.${hub}.proxy`, tier: 1, label: hub }];
config.aave.irStrategies = { [hub]: `$aave:.hubs.${hub}.irStrategy` };
config.aave.spokes = Object.fromEntries(config.aaveLocal.spokes.map(({ label }) => [label, `$aave:.spokes.${label}.proxy`]));
config.listing.spokes = keep(config.listing.spokes, KEEP.cdpSpokes, "label").map((spoke) => ({ ...spoke, hub }));
config.aavePayload.hubs = [{ label: hub, lendSpoke, cdpSpokes: KEEP.cdpSpokes }];
config.integrations = config.integrations.filter(({ integrationId }) => KEEP.integrations.includes(integrationId));

// The world: four tokens, the Borrow pool and the GHO routes.
config.world.tokens = keep(config.world.tokens, KEEP.tokens, "symbol");
config.world.uniswapPools = keep(config.world.uniswapPools, KEEP.uniswapPools);
config.world.slipstreamPools = [];
config.world.uniswapV4Pools = keep(config.world.uniswapV4Pools, KEEP.uniswapV4Pools);
delete config.world.uniswapV2Pools;
delete config.world.uniswapV2FactoryArtifact;

// The Stable Loop pool and the two markets.
config.loopHook.pools = keep(config.loopHook.pools, KEEP.loopPools);
config.listing.markets = keep(config.listing.markets, KEEP.markets);
const listedPools = new Set(config.listing.markets.map(({ pool }) => pool));
config.listing.pools = Object.fromEntries(Object.entries(config.listing.pools).filter(([name]) => listedPools.has(name)));
config.listing.uniswapV4Pools = Object.fromEntries(Object.entries(config.listing.uniswapV4Pools).filter(([name]) => listedPools.has(name)));
const listedSymbols = new Set(config.listing.markets.flatMap(({ pool }) => pool.split("-").slice(0, 2)));
config.listing.tokens = config.listing.tokens.filter(({ symbol }) => listedSymbols.has(symbol));

// GHO, USDC and USDT: lent on the Lend Spoke and borrowable on both CDP Spokes.
const capAndSupply = {
  GHO: [200_000, 2_500_000, 5_000_000],
  USDC: [100_000, 1_250_000, 2_500_000],
  USDT: [50_000, 750_000, 1_500_000],
};
config.aavePayload.debtAssets = keep(config.aavePayload.debtAssets, KEEP.debtAssets, "symbol");
for (const asset of config.aavePayload.debtAssets) {
  const [drawCap, supply, supplyCap] = capAndSupply[asset.symbol];
  Object.assign(asset, { drawCap, supplyCap, bootstrapSupply: (BigInt(supply) * 10n ** BigInt(asset.decimals)).toString() });
}
config.listing.debtAssets = KEEP.debtAssets.map((symbol) => ({
  symbol,
  address: `$world:.tokens.${symbol}`,
  feeds: { primary: `$world:.feeds.${symbol}.primary` },
}));
config.listing.debtReserves = KEEP.cdpSpokes.flatMap((spoke) => KEEP.debtAssets.map((symbol) => ({ spoke, symbol })));

// Every reference the kept config makes must be to something it keeps.
const problems = [];
const tokens = new Set(config.world.tokens.map(({ symbol }) => symbol));
for (const ref of JSON.stringify(config).matchAll(/\$world:\.tokens\.([A-Za-z0-9]+)/g)) if (!tokens.has(ref[1])) problems.push(`token ${ref[1]}`);
const pools = new Set([...config.world.uniswapPools.map(({ name }) => name), ...config.loopHook.pools.map(({ name }) => name)]);
for (const { name, pool, spoke, integrationId } of config.listing.markets) {
  if (!pools.has(pool)) problems.push(`market ${name} pool ${pool}`);
  if (!KEEP.cdpSpokes.includes(spoke)) problems.push(`market ${name} spoke ${spoke}`);
  if (!KEEP.integrations.includes(integrationId)) problems.push(`market ${name} integration ${integrationId}`);
}
for (const k of ["markets", "loopPools", "uniswapPools", "uniswapV4Pools", "tokens", "cdpSpokes"]) {
  const have = {
    markets: config.listing.markets.map(({ name }) => name),
    loopPools: config.loopHook.pools.map(({ name }) => name),
    uniswapPools: config.world.uniswapPools.map(({ name }) => name),
    uniswapV4Pools: config.world.uniswapV4Pools.map(({ name }) => name),
    tokens: [...tokens],
    cdpSpokes: config.listing.spokes.map(({ label }) => label),
  }[k];
  for (const want of KEEP[k]) if (!have.includes(want)) problems.push(`${k} lacks ${want} (anvil.json changed)`);
}
if (problems.length) throw new Error(`webapp-world: ${problems.join("; ")}`);
writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");
