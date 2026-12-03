// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The faucet of the small local Anvil stack (avana-ops local-anvil/faucet.ps1, `--network umbrella-local`). Each first
// grant gives the wallet:
// - gas and the world's test tokens;
// - per AMM venue of the deployment, a free and a pledged LP position (faucet-lp.ts chooses the market);
// - one free LoopHook position when no venue's market is a Loop market;
// - two starter loans against the pledged positions;
// - the Lend positions.
// The faucet core (grant store, server, token strategy, Lend positions) is the local-anvil tier's own copy in
// avana-ops (local-anvil/faucet/src; AVANA_OPS_ROOT names another avana-ops folder).

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseAbi, parseEventLogs, toHex, type Address, type Hex } from "viem";
import { aaveAdapterAbi } from "../../../packages/protocol/src/abis/index.ts";
import { chooseLpMarkets } from "./faucet-lp.ts";
import { CONTRACTS, ctx, rpc } from "./scenarios/context.ts";
import { Env, type Market } from "./scenarios/market.ts";

const chainId = 31337;
const rpcUrl = new URL(rpc);
if (rpcUrl.protocol !== "http:" || rpcUrl.hostname !== "127.0.0.1" || await ctx.client.getChainId() !== chainId ||
    !/^anvil\//i.test(await ctx.client.request({ method: "web3_clientVersion" }))) {
  throw new Error("The rehearsal faucet requires local Anvil on chain 31337.");
}

/** The faucet core this script runs: the local-anvil tier's copy. */
export const FAUCET_SRC = resolve(process.env.AVANA_OPS_ROOT ?? resolve(CONTRACTS, "../../avana-ops"), "local-anvil/faucet/src");
const MODULES = ["faucet", "store", "server", "setup", "positions"];
const missing = MODULES.filter((name) => !existsSync(resolve(FAUCET_SRC, `${name}.ts`)));
if (missing.length) throw new Error(`The faucet core is missing ${missing.map((n) => `${n}.ts`).join(", ")} in ${FAUCET_SRC}: set AVANA_OPS_ROOT to the avana-ops folder`);
const load = (name: string) => import(pathToFileURL(resolve(FAUCET_SRC, `${name}.ts`)).href);
const [{ Faucet }, { GrantStore }, { faucetServer }, { forkStrategy }, { openStartingPositions, STARTING_POSITIONS }] = await Promise.all(MODULES.map(load));
const dataDir = process.env.FAUCET_DATA_DIR;
if (!dataDir) throw new Error("Set FAUCET_DATA_DIR to the local operator grant store.");

const external = ctx.manifest.external;
for (const symbol of ["GHO", "USDC", "USDT"]) {
  if (!external.some((entry: { group: string; name: string }) => entry.group === "token" && entry.name === symbol)) {
    throw new Error(`The local Umbrella faucet requires ${symbol} in the deployment manifest.`);
  }
}
const base = forkStrategy(ctx.client, [chainId], external);
const env = new Env(ctx);
// The operator strategy already funds each wallet's gas. Preserve that allocation.
env.gasFor = async () => {};

const hubCapacityAbi = parseAbi([
  "function getAssetId(address underlying) view returns (uint256)",
  "function getSpokeAddedAssets(uint256 assetId,address spoke) view returns (uint256)",
  "function getSpokeConfig(uint256 assetId,address spoke) view returns ((uint40 addCap,uint40 drawCap,uint24 riskPremiumThreshold,bool active,bool halted))",
]);
const hubConfiguratorAbi = parseAbi([
  "function updateSpokeAddCap(address hub,uint256 assetId,address spoke,uint256 addCap)",
]);

/** Replenishes local headroom for 1,000 starter grants with an accrual margin. */
async function ensureLendFixtureCapacity() {
  for (const symbol of STARTING_POSITIONS.lendSymbols as readonly string[]) {
    const token = external.find(
      (entry: { group: string; name: string }) => entry.group === "token" && entry.name === symbol,
    )?.address as Address | undefined;
    if (!token) continue;
    for (const hub of ctx.manifest.aave.hubs) {
      const assetId = await env.read(hub.address, hubCapacityAbi, "getAssetId", [token])
        .catch(() => null) as bigint | null;
      if (assetId === null) continue;
      for (const spoke of ctx.manifest.aave.lendSpokes) {
        const config = await env.read(hub.address, hubCapacityAbi, "getSpokeConfig", [assetId, spoke.address]) as {
          addCap: number;
          active: boolean;
          halted: boolean;
        };
        if (!config.active || config.halted) continue;
        const units = 10n ** BigInt(env.dec(token));
        const grant = env.amountForUsd(token, BigInt(STARTING_POSITIONS.lendUsdEach));
        const supplied = await env.read(
          hub.address, hubCapacityAbi, "getSpokeAddedAssets", [assetId, spoke.address],
        ) as bigint;
        // Keep a one-percent accrual margin even when the last grant fits exactly.
        const cap = BigInt(config.addCap);
        if (cap === (1n << 40n) - 1n || cap * units >= supplied + grant * 101n / 100n) continue;
        const required = (supplied + grant * 1_010n + units - 1n) / units;
        if (required >= (1n << 40n) - 1n) throw new Error(`Local ${symbol} fixture capacity exceeds the finite Hub cap.`);
        await env.must(
          `Replenish local ${symbol} fixture capacity`,
          ctx.aave.aaveDao,
          ctx.aave.hubConfigurator,
          hubConfiguratorAbi,
          "updateSpokeAddCap",
          [hub.address, assetId, spoke.address, required],
        );
      }
    }
  }
}

// The markets of this deployment: one per AMM venue, and a Loop market when no venue pick is one (faucet-lp.ts).
const loopHook = ctx.file("loop-hook.json") as { pools?: Record<string, { poolId: string }> } | undefined;
const chosen = chooseLpMarkets(env.markets, Object.values(loopHook?.pools ?? {}).map((p) => p.poolId), (token) => env.sym(token as Address));

const pairAbi = parseAbi([
  "function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)",
  "function mint(address to) returns (uint256 liquidity)",
  "function transfer(address to, uint256 amount) returns (bool)",
]);
const wrapperAbi = parseAbi([
  "function wrap(address pair, uint256 amount, address to) returns (uint256 tokenId)",
  "function approve(address to, uint256 tokenId)",
  "event Wrapped(uint256 indexed tokenId,address indexed pair,address indexed to,uint256 lpAmount)",
]);
// A Uniswap v2 market needs the position wrapper; a deployment without v2 (the small world) has neither.
const wrapper = external.find((entry: { group: string; name: string }) =>
  entry.group === "uniswap-v2" && entry.name === "UniswapV2Positions")?.address as Address | undefined;
if (chosen.venues.some((m) => m.integrationKind === "uniswap-v2") && (!wrapper || !await ctx.client.getCode({ address: wrapper }))) {
  throw new Error("The v2 position wrapper is missing from the rehearsal.");
}

async function v2Lp(market: Market, wallet: Address) {
  const [reserve0, reserve1] = await env.read(market.pool, pairAbi, "getReserves") as readonly [bigint, bigint, number];
  if (reserve0 === 0n || reserve1 === 0n) throw new Error("The v2 fixture pair has no reserves.");
  const amount0 = env.amountForUsd(market.token0, 65_625n);
  const amount1 = amount0 * reserve1 / reserve0;
  const before = await env.balance(market.pool, wallet);
  for (const [token, amount] of [[market.token0, amount0], [market.token1, amount1]] as const) {
    await env.mint(token, wallet, amount);
    await env.must("Transfer fixture tokens to v2 pair", wallet, token, pairAbi, "transfer", [market.pool, amount]);
  }
  await env.must("Mint v2 LP tokens", wallet, market.pool, pairAbi, "mint", [wallet]);
  return (await env.balance(market.pool, wallet)) - before;
}

async function wrapV2(market: Market, wallet: Address, amount: bigint) {
  await env.approve(wallet, market.pool, wrapper!, amount);
  const result = await env.must("Wrap v2 fixture LP", wallet, wrapper!, wrapperAbi, "wrap", [market.pool, amount, wallet]);
  const token = parseEventLogs({ abi: wrapperAbi, eventName: "Wrapped", logs: result.receipt!.logs })[0];
  if (!token || token.args.lpAmount !== amount) throw new Error("The v2 fixture wrapper receipt did not match the LP amount.");
  await env.must("Approve v2 vault", wallet, wrapper!, wrapperAbi, "approve", [market.lpVault, token.args.tokenId]);
  return { tokenId: token.args.tokenId, key: toHex(token.args.tokenId, { size: 32 }) };
}

type Step = { step: string; detail: string; txHash?: Hex; failed?: true };

async function openLpFixtures(wallet: Address) {
  const steps: Step[] = [];
  const pledged: Market[] = [];
  await env.rpc("anvil_impersonateAccount", [wallet]);
  try {
    for (const market of chosen.venues as Market[]) {
      const name = market.integrationKind;
      try {
        const v2Units = name === "uniswap-v2" ? await v2Lp(market, wallet) / 3n : null;
        const mint = () => v2Units === null
          ? env.mintPosition(market, wallet, 21_875n)
          : wrapV2(market, wallet, v2Units);
        const available = await mint();
        const collateral = await mint();
        const pledge = await env.must("Pledge faucet LP", wallet, market.adapter, aaveAdapterAbi, "pledge", [collateral.key]);
        const [marketId, credit] = pledge.result as readonly [bigint, bigint];
        if (marketId !== market.marketId || credit === 0n) throw new Error("Faucet collateral did not receive credit in its listed market.");
        pledged.push(market);
        steps.push({
          step: `LP fixture ${name}`,
          detail: `Market ${market.key}: token ${available.tokenId} available, token ${collateral.tokenId} pledged`,
          txHash: pledge.receipt!.transactionHash,
        });
      } catch (error) {
        steps.push({ step: `LP fixture ${name}`, detail: error instanceof Error ? error.message : String(error), failed: true });
      }
    }
    if (chosen.loop) {
      // The full world's v4 pick is a hookless pool: one free LoopHook position so the wallet can try Loop.
      const market = chosen.loop as Market;
      try {
        const position = await env.mintPosition(market, wallet, 21_875n);
        steps.push({ step: "LP fixture Loop", detail: `Market ${market.key}: token ${position.tokenId} available` });
      } catch (error) {
        steps.push({ step: "LP fixture Loop", detail: error instanceof Error ? error.message : String(error), failed: true });
      }
    }
    for (const [symbol, usd] of [["USDC", 1_200n], ["USDT", 800n]] as const) {
      const asset = env.token(symbol);
      const reserve = pledged.flatMap((m) => ctx.manifest.debtReserves
        .filter((r: { spoke: string; asset: string }) => r.spoke.toLowerCase() === m.spoke.toLowerCase() &&
          r.asset.toLowerCase() === asset.toLowerCase())
        .map((r: { debtReserveId: string }) => ({ market: m, id: BigInt(r.debtReserveId) })))[0];
      try {
        if (!reserve) throw new Error("No pledged market offers the starter loan.");
        const { market } = reserve;
        const result = await env.must("Open starter loan", wallet, market.adapter, aaveAdapterAbi, "borrow", [
          market.marketId, reserve.id, env.amountForUsd(asset, usd), wallet,
        ]);
        steps.push({ step: `borrow ${symbol}`, detail: `$${usd} ${symbol} against market ${market.key}`, txHash: result.receipt!.transactionHash });
      } catch (error) {
        steps.push({ step: `borrow ${symbol}`, detail: error instanceof Error ? error.message : String(error), failed: true });
      }
    }
  } finally {
    await env.rpc("anvil_stopImpersonatingAccount", [wallet]);
  }
  return steps;
}

const strategy = {
  kind: "fork",
  async run(wallet: Address, grant: { tokens: { symbol: string }[] } & Record<string, unknown>) {
    await ensureLendFixtureCapacity();
    const tokens = await base.run(wallet, {
      ...grant,
      tokens: grant.tokens.filter((line: { symbol: string }) => external.some(
        (entry: { group: string; name: string }) => entry.group === "token" && entry.name === line.symbol,
      )),
    });
    const lp = await openLpFixtures(wallet);
    // Reuse the operator's Lend fixtures. LP and borrow setup are handled above.
    const lend = await openStartingPositions(ctx.client, wallet, { ...ctx.manifest, markets: [] }, external) as Step[];
    return [...tokens, ...lp, ...lend.filter(({ step }) => step.startsWith("lend "))];
  },
};
const server = faucetServer(new Faucet({ ethereum: strategy }, new GrantStore(resolve(dataDir))));
server.listen(Number(process.env.FAUCET_PORT ?? "42080"), "127.0.0.1", () =>
  console.log(`faucet ready: LP on ${chosen.venues.map((m) => m.name).join(", ")}${chosen.loop ? `, Loop ${chosen.loop.name}` : ""}`));
