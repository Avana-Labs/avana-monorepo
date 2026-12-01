// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
//
// Product rehearsal. The older multi-Hub fixture remains available for the
// deployment regression scenarios that exercise adding a new Hub.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

const [configPath, archivePath, factoryPath] = process.argv.slice(2);
if (!configPath || !archivePath || !factoryPath) {
  throw new Error("Usage: node webapp-world.mjs <output config> <v2-core 1.0.1 archive> <extracted factory artifact>");
}

const integrity = createHash("sha512").update(readFileSync(archivePath)).digest("base64");
if (integrity !== "MtybtkUPSyysqLY2U210NBDeCHX+ltHt3oADGdjqoThZaFRDKwM6k1Nb3F0A3hk5hwuQvytFWhrWHOEq6nVJ8Q==") {
  throw new Error("Uniswap v2-core archive does not match the pinned npm release");
}
const { bytecode } = JSON.parse(readFileSync(factoryPath, "utf8"));
if (typeof bytecode !== "string" || !/^[0-9a-f]+$/i.test(bytecode)) {
  throw new Error("The Uniswap v2 factory artifact has no creation bytecode");
}
const factoryArtifact = configPath.replace(/[^/\\]+$/, "uniswap-v2-factory.json");
writeFileSync(factoryArtifact, JSON.stringify({ bytecode: `0x${bytecode}` }));

const template = new URL("../deploy/config/anvil.json", import.meta.url);
const config = JSON.parse(readFileSync(template, "utf8"));
const hub = "avanaEthereum";
const lendSpoke = "lendAvana";
const v2Spoke = "uniV2Volatile";
config.release = "v0.1.1-local";
config.aaveLocal.hubs = [hub];
config.aaveLocal.spokes = config.aaveLocal.spokes.filter(({ label }) => !label.startsWith("lend"));
config.aaveLocal.spokes.push({ label: lendSpoke, userReservesLimit: 65535 }, { label: v2Spoke, userReservesLimit: 8 });
config.aave.hubs = [{ hub: `$aave:.hubs.${hub}.proxy`, tier: 1, label: hub }];
config.aave.irStrategies = { [hub]: `$aave:.hubs.${hub}.irStrategy` };
config.aave.spokes = Object.fromEntries(config.aaveLocal.spokes.map(({ label }) => [label, `$aave:.spokes.${label}.proxy`]));
config.listing.spokes = config.listing.spokes.map((spoke) => ({ ...spoke, hub }));
config.listing.spokes.push({
  label: v2Spoke,
  hub,
  integrationId: 4,
  tier: 3,
  spoke: config.aave.spokes[v2Spoke],
  referenceSpoke: "$world:.aaveV4ReferenceSpoke",
});
config.aavePayload.hubs = [{ label: hub, lendSpoke, cdpSpokes: config.listing.spokes.map(({ label }) => label) }];

const v2Pool = "WBTC-USDC-v2";
config.world.uniswapV2FactoryArtifact = factoryArtifact.replaceAll("\\", "/");
config.world.uniswapV2Pools = [{ name: v2Pool, a: "WBTC", b: "USDC", usd: 1_000_000 }];
config.integrations.push({ integrationId: 4, kind: "uniswap-v2", positionManagers: [], factories: ["$world:.uniswapV2Factory"] });
config.listing.pools[v2Pool] = `$world:.uniswapV2Pools.${v2Pool}`;
config.listing.markets.push({
  name: "WBTC/USDC",
  integrationId: 4,
  spoke: v2Spoke,
  pool: v2Pool,
  marketUsdCap: "5000000",
  content: {
    slug: "uniswap-v2-wbtc-usdc",
    name: "WBTC/USDC",
    category: "volatile",
    venueLabel: "Uniswap v2",
    description: "Borrow stablecoins against a full-range WBTC/USDC liquidity position.",
  },
});
// Loop mirrors Borrow: every Borrow pair gets one Avana Loop pool (dynamic fee, LoopHook) from 04-loop-hook, and its
// Loop market. WBTC/USDC is volatile, so it takes Uniswap Labs' VolatilePair defaults, as WETH/USDC does.
const loopTemplate = config.loopHook.pools.find(({ name }) => name === "WETH-USDC-v4-loop");
const wbtc = config.world.tokens.find(({ symbol }) => symbol === "WBTC");
config.loopHook.pools.push({
  ...loopTemplate,
  name: "WBTC-USDC-v4-loop",
  tokens: ["$world:.tokens.WBTC", "$world:.tokens.USDC"],
  prices: [wbtc.price8, 100_000_000],
});
config.listing.uniswapV4Pools["WBTC-USDC-v4-loop"] = {
  ...config.listing.uniswapV4Pools["WETH-USDC-v4-loop"],
  currency0: "$loop-hook:.pools['WBTC-USDC-v4-loop'].currency0",
  currency1: "$loop-hook:.pools['WBTC-USDC-v4-loop'].currency1",
};
config.listing.markets.push({
  name: "univ4-loop-WBTC-USDC",
  integrationId: 3,
  spoke: "uniV4Volatile",
  pool: "WBTC-USDC-v4-loop",
  marketUsdCap: "5000000",
  content: {
    slug: "uniswap-v4-loop-wbtc-usdc",
    name: "WBTC/USDC Uniswap v4 Loop",
    category: "volatile",
    venueLabel: "Uniswap v4",
    description: "Borrow GHO against a WBTC/USDC liquidity position in the Uniswap v4 LoopHook pool with a dynamic fee.",
  },
});
// Every Borrow pair must have its Loop pool: a pair is the first two symbols of a pool name, native ETH as WETH.
const pairOf = (a, b) => [a === "ETH" ? "WETH" : a, b === "ETH" ? "WETH" : b].sort().join("/");
const symbolOf = (ref) => ref.replace("$world:.tokens.", "");
const loopPairs = new Set(config.loopHook.pools.map(({ tokens }) => pairOf(symbolOf(tokens[0]), symbolOf(tokens[1]))));
for (const { pool } of config.listing.markets) {
  if (pool.includes("-loop")) continue;
  const [a, b] = pool.split("-");
  if (!loopPairs.has(pairOf(a, b))) throw new Error(`Borrow pair ${pairOf(a, b)} has no Loop pool in loopHook.pools`);
}
const listedPools = new Set(config.listing.markets.map(({ pool }) => pool));
const rehearsalPools = new Set([...listedPools, "LINK-USDC-3000", "GHO-USDC-100"]);
config.world.uniswapPools = config.world.uniswapPools.filter(({ name }) => rehearsalPools.has(name));
config.world.slipstreamPools = config.world.slipstreamPools.filter(({ name }) => listedPools.has(name));
config.listing.pools = Object.fromEntries(Object.entries(config.listing.pools).filter(([name]) => listedPools.has(name)));
const supported = new Set(["USDC", "USDT", "DAI", "GHO", "WETH", "wstETH", "WBTC", "LINK"]);
config.world.tokens = config.world.tokens.filter(({ symbol }) => supported.has(symbol));

config.listing.tokens = [...new Set([...config.listing.tokens.map(({ symbol }) => symbol), "WBTC"])].map((symbol) => ({
  symbol,
  address: `$world:.tokens.${symbol}`,
}));
const capAndSupply = {
  GHO: [200_000, 2_500_000, 5_000_000],
  USDC: [100_000, 1_250_000, 2_500_000],
  USDT: [50_000, 750_000, 1_500_000],
};
for (const asset of config.aavePayload.debtAssets) {
  const [drawCap, supply, supplyCap] = capAndSupply[asset.symbol];
  Object.assign(asset, {
    drawCap,
    supplyCap,
    bootstrapSupply: (BigInt(supply) * 10n ** BigInt(asset.decimals)).toString(),
  });
}
for (const [symbol, supply, supplyCap] of [["WBTC", 100, 500], ["DAI", 250_000, 1_000_000], ["LINK", 10_000, 50_000]]) {
  const { decimals } = config.world.tokens.find((token) => token.symbol === symbol);
  config.aavePayload.debtAssets.push({
    symbol,
    decimals,
    token: `$world:.tokens.${symbol}`,
    priceSource: `$world:.feeds.${symbol}.primary`,
    lendOnly: true,
    drawCap: 0,
    supplyCap,
    bootstrapSupply: (BigInt(supply) * 10n ** BigInt(decimals)).toString(),
  });
}
config.listing.debtAssets = Object.keys(capAndSupply).map((symbol) => ({
  symbol,
  address: `$world:.tokens.${symbol}`,
  feeds: { primary: `$world:.feeds.${symbol}.primary` },
}));
config.listing.debtReserves = config.listing.spokes.flatMap(({ label }) =>
  Object.keys(capAndSupply).map((symbol) => ({ spoke: label, symbol })),
);
writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");
