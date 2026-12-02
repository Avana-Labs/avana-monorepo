// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The faucet of the small local Anvil stack (avana-ops local-anvil/faucet.ps1, `--network umbrella-local`). Each first
// grant gives the wallet:
// - gas and the world's test tokens;
// - the Lend positions;
// - two LP positions, left unpledged in the wallet so the user pledges them in the app (faucet-lp.ts): one LoopHook
//   Uniswap v4 position for a Loop market, and one collateral position for a Borrow market.
// The faucet core (grant store, server, token strategy, Lend positions) is the local-anvil tier's own copy in
// avana-ops (local-anvil/faucet/src; AVANA_OPS_ROOT names another avana-ops folder).

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseAbi, type Address, type Hex } from "viem";
import { LP_USD_EACH, chooseLpMarkets } from "./faucet-lp.ts";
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

// The Loop and Borrow markets of this deployment: Loop on a LoopHook pool of loop-hook.json, Borrow on any other.
const loopHook = ctx.file("loop-hook.json") as { pools?: Record<string, { poolId: string }> } | undefined;
const loopPoolIds = Object.values(loopHook?.pools ?? {}).map((p) => p.poolId);
const chosen = chooseLpMarkets(env.markets, loopPoolIds, (token) => env.sym(token as Address));

type Step = { step: string; detail: string; txHash?: Hex; failed?: true };

/** Mints the Loop and the Borrow position to the wallet, unpledged. Each line fails on its own. */
async function openLpPositions(wallet: Address): Promise<Step[]> {
  const steps: Step[] = [];
  await env.rpc("anvil_impersonateAccount", [wallet]);
  try {
    for (const [role, market] of [["Loop", chosen.loop], ["Borrow", chosen.borrow]] as const) {
      try {
        if (!market) throw new Error(`no ${role} market in this deployment`);
        const p = await env.mintPosition(market as Market, wallet, LP_USD_EACH);
        steps.push({
          step: `${role} LP`,
          detail: `${market.name} (${market.kind}, market ${market.key}): token ${p.tokenId} in the wallet, unpledged, ` +
            `${p.amounts[0]} ${env.sym(market.token0)} + ${p.amounts[1]} ${env.sym(market.token1)}`,
        });
      } catch (error) {
        steps.push({ step: `${role} LP`, detail: error instanceof Error ? error.message : String(error), failed: true });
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
    const lp = await openLpPositions(wallet);
    // The operator's Lend positions; its LP and loan lines are replaced by the unpledged positions above.
    const lend = await openStartingPositions(ctx.client, wallet, { ...ctx.manifest, markets: [] }, external) as Step[];
    return [...tokens, ...lp, ...lend.filter(({ step }) => step.startsWith("lend "))];
  },
};
const server = faucetServer(new Faucet({ ethereum: strategy }, new GrantStore(resolve(dataDir))));
server.listen(Number(process.env.FAUCET_PORT ?? "42080"), "127.0.0.1", () =>
  console.log(`faucet ready: Loop LP ${chosen.loop?.name ?? "none"}, Borrow LP ${chosen.borrow?.name ?? "none"}`));
