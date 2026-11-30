// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Configures the pinned Umbrella deployment with real GHO, USDC and USDT fixtures on local Anvil only.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  encodeFunctionData,
  erc20Abi,
  isAddressEqual,
  parseAbi,
  type Address,
  type Hex,
} from "viem";
import {
  accessManagerAbi,
  riskModuleAbi,
} from "../../../packages/protocol/src/abis/index.ts";
import { CONTRACTS, ctx, out, rpc } from "./scenarios/context.ts";
import { Env } from "./scenarios/market.ts";

const url = new URL(rpc);
if (
  url.hostname !== "127.0.0.1" ||
  url.protocol !== "http:" ||
  (await ctx.client.getChainId()) !== 31337 ||
  !/^anvil\//i.test(await ctx.client.request({ method: "web3_clientVersion" }))
) {
  throw new Error("Umbrella fixtures require local Anvil on chain 31337.");
}
const env = new Env(ctx);
if (ctx.manifest.aave.hubs.length !== 1)
  throw new Error("These fixtures require the single-Hub local world");
const raw = JSON.parse(readFileSync(join(out, "umbrella.json"), "utf8"));
const base = Array.isArray(raw) ? raw[0] : raw;
if (base.version !== "b973d4fa8aafb048ee9023ffc6ecfcf7c4773c75")
  throw new Error("Unexpected Umbrella revision");
const artifact = (name: string) =>
  JSON.parse(
    readFileSync(join(CONTRACTS, "out", `${name}.sol`, `${name}.json`), "utf8"),
  ).abi;
const umbrellaAbi = artifact("UmbrellaSpoke");
const rewardsAbi = artifact("RewardsController");
const stakeAbi = artifact("UmbrellaStakeToken");
const hubAbi = parseAbi([
  "function getSpokeConfig(uint256,address) view returns ((uint40 addCap,uint40 drawCap,uint24 riskPremiumThreshold,bool active,bool halted))",
]);
const configureHubAbi = parseAbi([
  "function addSpoke(address hub,address spoke,uint256 assetId,(uint40 addCap,uint40 drawCap,uint24 riskPremiumThreshold,bool active,bool halted) config)",
]);
const oracleAbi = parseAbi([
  "function ORACLE() view returns (address)",
  "function getReserveSource(uint256) view returns (address)",
]);
const accessAbi = artifact("AccessManager");
const [admin, , , , , , , , staker, payer] = await ctx.wallet.getAddresses();
for (const contract of [base.umbrella, base.rewardsController]) {
  if (
    !(await env.read(contract, umbrellaAbi, "hasRole", [
      `0x${"00".repeat(32)}`,
      admin,
    ]))
  ) {
    throw new Error("The unlocked local deployer does not administer Umbrella");
  }
}
const safe = ctx.manifest.roles.governanceSafe;
const manager = ctx.manifest.avana.accessManager.address;
const records: Record<string, unknown>[] = [];
const feeChanges: { target: Address; data: Hex; operation: Hex }[] = [];

for (const symbol of ["GHO", "USDC", "USDT"]) {
  const asset = env.token(symbol);
  const reserves = ctx.manifest.debtReserves.filter((reserve) =>
    isAddressEqual(reserve.asset, asset),
  );
  if (!reserves.length)
    throw new Error(`No ${symbol} debt reserves in the local manifest`);
  const marketFor = (spoke: Address) =>
    ctx.manifest.markets.find((market) => isAddressEqual(market.spoke, spoke))!;
  const riskFor = (spoke: Address) => {
    const market = marketFor(spoke);
    const integration = ctx.manifest.avana.integrations.find(
      (entry) => entry.integrationId === market.integrationId,
    );
    if (!integration) throw new Error(`Integration missing for ${spoke}`);
    return integration.riskModule.address;
  };
  const first = reserves[0]!;
  const debt = await env.read(
    riskFor(first.spoke),
    riskModuleAbi,
    "getDebtReserve",
    [first.spoke, BigInt(first.debtReserveId)],
  );
  const hub = debt.hub as Address;
  const assetId = debt.assetId as bigint;
  const registered = await env
    .read(hub, hubAbi, "getSpokeConfig", [assetId, base.umbrella])
    .catch(() => null);
  if (!registered?.active) {
    await env.must(
      "register Umbrella asset",
      ctx.aave.aaveDao,
      ctx.aave.hubConfigurator,
      configureHubAbi,
      "addSpoke",
      [
        hub,
        base.umbrella,
        assetId,
        {
          addCap: (1n << 40n) - 1n,
          drawCap: 0n,
          riskPremiumThreshold: (1 << 24) - 1,
          active: true,
          halted: false,
        },
      ],
    );
  }
  const oracle = await env.read(first.spoke, oracleAbi, "ORACLE", []);
  const source = await env.read(oracle, oracleAbi, "getReserveSource", [
    BigInt(first.debtReserveId),
  ]);
  const configs = await env.read(
    base.umbrella,
    umbrellaAbi,
    "getAssetSlashingConfigs",
    [hub, assetId],
  );
  let stakeToken: Address = configs[0]?.umbrellaStake;
  if (!stakeToken) {
    const created = await env.must(
      `create ${symbol} stake token`,
      admin,
      base.umbrella,
      umbrellaAbi,
      "createStakeTokens",
      [
        [
          {
            underlying: asset,
            cooldown: 20n * 86400n,
            unstakeWindow: 2n * 86400n,
            suffix: "Avana",
          },
        ],
      ],
    );
    stakeToken = created.result[0];
    await env.must(
      `configure ${symbol} slashing`,
      admin,
      base.umbrella,
      umbrellaAbi,
      "updateSlashingConfigs",
      [
        [
          {
            hub,
            assetId,
            umbrellaStake: stakeToken,
            liquidationFee: 0n,
            umbrellaStakeUnderlyingOracle: source,
          },
        ],
      ],
    );
  }
  const unit = 10n ** BigInt(env.dec(asset));
  const rewardBudget = 100_000n * unit;
  const payerBalance = await env.balance(asset, payer);
  if (payerBalance < rewardBudget)
    await env.mint(asset, payer, rewardBudget - payerBalance);
  await env.approve(payer, asset, base.rewardsController, rewardBudget);
  const target = 500_000n * unit;
  const reward = {
    reward: asset,
    rewardPayer: payer,
    maxEmissionPerSecond: (target * 640n) / 10_000n / 31_536_000n,
    distributionEnd: (await env.now()) + 365n * 86400n,
  };
  await env.must(
    `configure ${symbol} rewards`,
    admin,
    base.rewardsController,
    rewardsAbi,
    "configureAssetWithRewards",
    [stakeToken, target, [reward]],
  );
  // StakeToken calls the controller during deposit, so its reward asset must be initialized first.
  const seededStake = 250_000n * unit;
  const currentStake = (await env.read(
    stakeToken,
    stakeAbi,
    "convertToAssets",
    [await env.read(stakeToken, erc20Abi, "balanceOf", [staker])],
  )) as bigint;
  if (currentStake < seededStake) {
    const amount = seededStake - currentStake;
    const available = await env.balance(asset, staker);
    if (available < amount) await env.mint(asset, staker, amount - available);
    await env.approve(staker, asset, stakeToken, amount);
    await env.must(
      `seed ${symbol} stake`,
      staker,
      stakeToken,
      stakeAbi,
      "deposit",
      [amount, staker],
    );
  }
  const offset = 25_000n * unit;
  const funded = await env.balance(asset, base.offsetWallet);
  if (funded < offset)
    await env.mint(asset, base.offsetWallet, offset - funded);
  for (const [index, reserve] of reserves.entries()) {
    const spoke = reserve.spoke;
    const riskModule = riskFor(spoke);
    if (
      !(await env.read(base.umbrella, umbrellaAbi, "isSpokeCovered", [
        hub,
        assetId,
        spoke,
      ]))
    ) {
      await env.must(
        `cover ${symbol} Spoke`,
        admin,
        base.umbrella,
        umbrellaAbi,
        "addCoveredSpokes",
        [[{ hub, assetId, spoke }]],
      );
    }
    // Allocate one funded budget across the covered Spokes, instead of counting it in full for each.
    const allocated =
      offset / BigInt(reserves.length) +
      (index === 0 ? offset % BigInt(reserves.length) : 0n);
    await env.must(
      `allocate ${symbol} offset`,
      admin,
      base.umbrella,
      umbrellaAbi,
      "setDeficitOffset",
      [hub, assetId, spoke, allocated],
    );
    const reserveId = BigInt(reserve.debtReserveId);
    const destination = await env.read(
      riskModule,
      riskModuleAbi,
      "liquidationFeeRecipient",
      [spoke, reserveId],
    );
    if (!isAddressEqual(destination, base.offsetWallet)) {
      const data = encodeFunctionData({
        abi: riskModuleAbi,
        functionName: "setLiquidationFeeRecipient",
        args: [spoke, reserveId, base.offsetWallet],
      });
      const scheduled = await env.must(
        "schedule fee destination",
        safe,
        manager,
        accessManagerAbi,
        "schedule",
        [riskModule, data, 0],
      );
      feeChanges.push({
        target: riskModule,
        data,
        operation: scheduled.result[0],
      });
    }
    records.push({
      ...base,
      hub,
      asset,
      assetId: Number(assetId),
      spoke,
      riskModule,
      debtReserveId: Number(reserveId),
      stakeToken,
    });
  }
  console.log(
    `${symbol}: 250,000 staked; 500,000 reward target; 25,000 funded offset across ${reserves.length} Spokes`,
  );
}
if (feeChanges.length) {
  let latest = await env.now();
  for (const change of feeChanges) {
    const when = (await env.read(manager, accessAbi, "getSchedule", [
      change.operation,
    ])) as bigint;
    if (when > latest) latest = when;
  }
  await env.advance(Number(latest - (await env.now())) + 1);
  for (const change of feeChanges)
    await env.must(
      "execute fee destination",
      safe,
      manager,
      accessManagerAbi,
      "execute",
      [change.target, change.data],
    );
}
writeFileSync(
  join(out, "umbrella.json"),
  JSON.stringify(records, null, 2) + "\n",
);
console.log(
  `Umbrella records written: 3 staking assets, ${records.length} covered debt scopes. No public transactions.`,
);
