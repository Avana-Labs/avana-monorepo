// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Configures the AvanaUmbrella deployment with real GHO, USDC and USDT fixtures on local Anvil only: one Aave V4
// TokenizationSpoke per asset whose supply shares stakers stake, a funded offset escrow, and fee and settlement routes.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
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
if (base.version !== "avana-umbrella-1") throw new Error("Unexpected Umbrella revision");
// A source compiled under more than one compiler profile gets one artifact per profile (`<name>.<profile>.json`), all
// with the same ABI, so any of them serves.
const artifact = (name: string) => {
  const dir = join(CONTRACTS, "out", `${name}.sol`);
  const file = readdirSync(dir).find((f) => f === `${name}.json`) ?? readdirSync(dir).find((f) => f.startsWith(`${name}.`) && f.endsWith(".json"));
  if (!file) throw new Error(`no artifact for ${name}: build first`);
  return JSON.parse(readFileSync(join(dir, file), "utf8")).abi;
};
const umbrellaAbi = artifact("AvanaUmbrella");
const aaveArtifact = (name: string) =>
  JSON.parse(readFileSync(join(CONTRACTS, "out-aave", `${name}.sol`, `${name}.json`), "utf8"));
const sharesAbi = parseAbi([
  "function deposit(uint256 assets, address receiver) returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "function convertToAssets(uint256) view returns (uint256)",
]);
const deployed = async (abi: unknown, bytecode: Hex, args: readonly unknown[], from: Address) => {
  const hash = await ctx.wallet.deployContract({ abi: abi as never, bytecode, args: args as never, account: from, chain: null });
  const receipt = await ctx.client.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success" || !receipt.contractAddress) throw new Error(`deployment failed: ${hash}`);
  return receipt.contractAddress;
};
/** Aave V4's TokenizationSpokeInstance for `asset` behind a transparent proxy, listed on the Hub with no draw. */
async function tokenizationSpoke(hub: Address, asset: Address, assetId: bigint, symbol: string): Promise<Address> {
  const instance = aaveArtifact("TokenizationSpokeInstance");
  const proxy = aaveArtifact("TransparentUpgradeableProxy");
  const implementation = await deployed(instance.abi, instance.bytecode.object, [hub, asset], admin);
  const init = encodeFunctionData({ abi: instance.abi, functionName: "initialize", args: [`Avana Umbrella ${symbol} supply`, `avUmb${symbol}`] });
  const shares = await deployed(proxy.abi, proxy.bytecode.object, [implementation, admin, init], admin);
  await listOnHub(hub, shares, assetId, `list ${symbol} TokenizationSpoke`);
  return shares;
}
async function listOnHub(hub: Address, spoke: Address, assetId: bigint, step: string) {
  const registered = await env.read(hub, hubAbi, "getSpokeConfig", [assetId, spoke]).catch(() => null);
  if (registered?.active) return;
  await env.must(step, ctx.aave.aaveDao, ctx.aave.hubConfigurator, configureHubAbi, "addSpoke", [
    hub,
    spoke,
    assetId,
    { addCap: (1n << 40n) - 1n, drawCap: 0n, riskPremiumThreshold: (1 << 24) - 1, active: true, halted: false },
  ]);
}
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
  await listOnHub(hub, base.umbrella, assetId, `register Umbrella for ${symbol}`);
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
  const shares: Address = stakeToken
    ? ((await env.read(stakeToken, stakeAbi, "asset", [])) as Address)
    : isAddressEqual(base.asset, asset)
      ? base.tokenizationSpoke
      : await tokenizationSpoke(hub, asset, assetId, symbol);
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
            underlying: shares,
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
  // Cover every Spoke before any stake exists, so none waits for the 22-day notice that protects existing stakers.
  for (const { spoke } of reserves) {
    if (!(await env.read(base.umbrella, umbrellaAbi, "isSpokeCovered", [hub, assetId, spoke]))) {
      await env.must(`cover ${symbol} Spoke`, admin, base.umbrella, umbrellaAbi, "addCoveredSpokes", [[{ hub, assetId, spoke }]]);
    }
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
  const stakedShares = (await env.read(stakeToken, stakeAbi, "convertToAssets", [
    await env.read(stakeToken, erc20Abi, "balanceOf", [staker]),
  ])) as bigint;
  const currentStake = (await env.read(shares, sharesAbi, "convertToAssets", [stakedShares])) as bigint;
  if (currentStake < seededStake) {
    const amount = seededStake - currentStake;
    const available = await env.balance(asset, staker);
    if (available < amount) await env.mint(asset, staker, amount - available);
    // Supplied to Aave V4 through the TokenizationSpoke, then the shares are staked.
    await env.approve(staker, asset, shares, amount);
    const sharesBefore = (await env.read(shares, sharesAbi, "balanceOf", [staker])) as bigint;
    await env.must(`supply ${symbol} for stake`, staker, shares, sharesAbi, "deposit", [amount, staker]);
    const minted = ((await env.read(shares, sharesAbi, "balanceOf", [staker])) as bigint) - sharesBefore;
    await env.approve(staker, shares, stakeToken, minted);
    await env.must(`seed ${symbol} stake`, staker, stakeToken, stakeAbi, "deposit", [minted, staker]);
  }
  // Avana's first loss is held by the Umbrella itself as Hub supply; offsets can never exceed it.
  const budget = 25_000n * unit;
  const escrow = (await env.read(base.umbrella, umbrellaAbi, "getEscrowAssets", [hub, assetId])) as bigint;
  if (escrow < budget) {
    const amount = budget - escrow;
    const held = await env.balance(asset, admin);
    if (held < amount) await env.mint(asset, admin, amount - held);
    await env.approve(admin, asset, base.umbrella, amount);
    await env.must(`fund ${symbol} offset escrow`, admin, base.umbrella, umbrellaAbi, "fundDeficitOffset", [hub, assetId, amount]);
  }
  // The escrow is priced down, so it can be a wei short of the amount funded.
  const funded = (await env.read(base.umbrella, umbrellaAbi, "getEscrowAssets", [hub, assetId])) as bigint;
  const offset = funded < budget ? funded : budget;
  for (const [index, reserve] of reserves.entries()) {
    const spoke = reserve.spoke;
    const riskModule = riskFor(spoke);
    // Allocate one funded budget across the covered Spokes, instead of counting it in full for each.
    const allocated =
      offset / BigInt(reserves.length) +
      (index === 0 ? offset % BigInt(reserves.length) : 0n);
    const current = (await env.read(base.umbrella, umbrellaAbi, "getDeficitOffset", [hub, assetId, spoke])) as bigint;
    if (current < allocated) await env.must(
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
    if (!isAddressEqual(await env.read(riskModule, riskModuleAbi, "deficitSettler", [spoke, reserveId]), base.umbrella)) {
      const data = encodeFunctionData({ abi: riskModuleAbi, functionName: "setDeficitSettler", args: [spoke, reserveId, base.umbrella] });
      const scheduled = await env.must("schedule deficit settler", safe, manager, accessManagerAbi, "schedule", [riskModule, data, 0]);
      feeChanges.push({ target: riskModule, data, operation: scheduled.result[0] });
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
      tokenizationSpoke: shares,
    });
  }
  console.log(
    `${symbol}: 250,000 supplied and staked; 500,000 reward target; 25,000 escrowed offset across ${reserves.length} Spokes`,
  );
}
if (feeChanges.length) {
  let latest = await env.now();
  for (const change of feeChanges) {
    // getSchedule returns a uint48, which viem decodes as a number.
    const when = BigInt(await env.read(manager, accessAbi, "getSchedule", [
      change.operation,
    ]));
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
