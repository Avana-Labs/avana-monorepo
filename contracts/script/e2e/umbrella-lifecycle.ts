// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Local transactions prove a new market borrows before coverage, then settle all three debt assets after enabling it.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodeFunctionData, erc20Abi, isAddressEqual, parseAbi, zeroAddress, type Address } from "viem";
import { aaveV4HubAbi, accessManagerAbi, riskModuleAbi } from "../../../packages/protocol/src/abis/index.ts";
import { buildUmbrellaPlan, type UmbrellaRecord } from "../../../packages/protocol/src/umbrella/operations.ts";
import { executeLocalUmbrellaPlan } from "../../../packages/protocol/src/umbrella/execute-local.ts";
import { arg, CONTRACTS, ctx, out, rpc } from "./scenarios/context.ts";
import { Env } from "./scenarios/market.ts";

if (!['localhost', '127.0.0.1'].includes(new URL(rpc).hostname) || await ctx.client.getChainId() !== 31337 || !/^anvil\//i.test(await ctx.client.request({ method: "web3_clientVersion" }))) throw new Error("This rehearsal requires local Anvil");
if (!out.endsWith("umbrella-lifecycle")) throw new Error("Use the isolated umbrella-lifecycle deployment copy");
const e = new Env(ctx);
const factoryAbi = parseAbi(["function getPool(address,address,uint24) view returns(address)", "function createPool(address,address,uint24) returns(address)"]);
const poolAbi = parseAbi(["function initialize(uint160)", "function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)"]);
const artifact = (name: string) => JSON.parse(readFileSync(join(CONTRACTS, 'out', `${name}.sol`, `${name}.json`), 'utf8')).abi;
const umbrellaAbi = artifact("AvanaUmbrella");
const stakeAbi = artifact("UmbrellaStakeToken");
const [admin] = await ctx.wallet.getAddresses();
assert(admin);
const name = "uni-WETH-USDC-10000-later";
const poolName = "WETH-USDC-10000";

if (arg("phase") === "prepare") {
  const base = e.markets.find(m => m.integrationKind === 'uniswap-v3' && m.name.includes('WETH-USDC'));
  assert(base, 'Existing WETH/USDC pool missing');
  const factory = ctx.world.uniswapV3Factory;
  let pool = await e.read(factory, factoryAbi, 'getPool', [base.token0, base.token1, 10000]);
  if (isAddressEqual(pool, zeroAddress)) pool = (await e.must('create fresh pool', admin, factory, factoryAbi, 'createPool', [base.token0, base.token1, 10000])).result;
  const [price] = await e.read(base.pool, poolAbi, 'slot0');
  const [existing] = await e.read(pool, poolAbi, 'slot0');
  if (existing === 0n) await e.must('initialize fresh pool', admin, pool, poolAbi, 'initialize', [price]);
  ctx.world.uniswapPools[poolName] = pool;
  writeFileSync(join(out, 'world.json'), JSON.stringify(ctx.world, null, 2) + '\n');
  console.log('PASS fresh pool prepared on the isolated Anvil node', pool);
} else if (arg("phase") === "verify") {
  await e.settle();
  const market = e.market(name);
  const templates = JSON.parse(readFileSync(join(out, 'umbrella.json'), 'utf8')) as (UmbrellaRecord & { debtReserveId: number; riskModule: Address })[];
  const funder = '0x100000000000000000000000000000000000bc00' as Address;
  const liquidator = '0x100000000000000000000000000000000000bcff' as Address;
  await e.gasFor(funder, liquidator);
  const loans = [];
  let index = 0;
  for (const symbol of ['GHO', 'USDC', 'USDT']) {
    const asset = e.token(symbol);
    const reserve = ctx.manifest.debtReserves.find((d: any) => isAddressEqual(d.spoke, market.spoke) && isAddressEqual(d.asset, asset));
    const template = templates.find(r => isAddressEqual(r.asset, asset));
    assert(reserve && template, `${symbol} deployment missing`);
    const m = { ...market, debtAsset: asset, debtReserveId: BigInt(reserve.debtReserveId) };
    const r = { ...template, spoke: m.spoke, riskModule: m.riskModule, debtReserveId: Number(m.debtReserveId) };
    assert.equal(await e.read(r.umbrella, umbrellaAbi, 'isSpokeCovered', [r.hub, BigInt(r.assetId), r.spoke]), false);
    const debtConfig = await e.read(m.riskModule, riskModuleAbi, 'getDebtReserve', [m.spoke, m.debtReserveId]);
    assert(isAddressEqual(debtConfig.firstLossReserve, zeroAddress), 'Launch required a legacy reserve');
    const owner = `0x${(0xbc01n + BigInt(index++)).toString(16).padStart(40, '0')}` as Address;
    const position = await e.mintPosition(m, owner, 50_000n);
    const account = await e.pledge(m, owner, position);
    const unit = 10n ** BigInt(e.dec(asset));
    await e.ensureLiquidity(m, 100_000n * unit, asset);
    await e.borrow(m, owner, account, 1000n * unit);
    assert(await e.debt(m, account) >= 1000n * unit);
    console.log(`PASS ${symbol}: new market active, pledged and borrowed while its Spoke has no Umbrella coverage`);
    loans.push({ symbol, m, r, owner, account, position, unit });
  }
  for (const loan of loans) {
    const { symbol, m, r, owner, account, unit } = loan;
    await e.must('enable later coverage', admin, r.umbrella, umbrellaAbi, 'addCoveredSpokes', [[{ hub: r.hub, assetId: BigInt(r.assetId), spoke: r.spoke }]]);
    // Stakers already hold stake for this asset, so the new Spoke is not slashable before the 22-day notice ends.
    const [noticeSlashable] = await e.read(r.umbrella, umbrellaAbi, 'isSpokeSlashable', [r.hub, BigInt(r.assetId), r.spoke]) as [boolean, bigint];
    assert.equal(noticeSlashable, false);
    await e.mint(r.asset, funder, 1000n * unit);
    const escrowBefore = await e.read(r.umbrella, umbrellaAbi, 'getEscrowAssets', [r.hub, BigInt(r.assetId)]) as bigint;
    await executeLocalUmbrellaPlan(rpc, await buildUmbrellaPlan(ctx.client, r, 'fund', funder, 1000n * unit));
    const escrowAfter = await e.read(r.umbrella, umbrellaAbi, 'getEscrowAssets', [r.hub, BigInt(r.assetId)]) as bigint;
    assert(escrowAfter + 1n >= escrowBefore + 1000n * unit, 'escrow funded');
    await executeLocalUmbrellaPlan(rpc, await buildUmbrellaPlan(ctx.client, r, 'allocate', admin, 500n * unit));
    const safe = ctx.actors.governanceSafe!;
    for (const [label, data] of [
      ['fee route', encodeFunctionData({ abi: riskModuleAbi, functionName: 'setLiquidationFeeRecipient', args: [r.spoke, BigInt(r.debtReserveId), r.offsetWallet] })],
      ['deficit settler', encodeFunctionData({ abi: riskModuleAbi, functionName: 'setDeficitSettler', args: [r.spoke, BigInt(r.debtReserveId), r.umbrella] })],
    ] as const) {
      const scheduled = await e.must(`schedule ${label}`, safe, e.accessManager, accessManagerAbi, 'schedule', [m.riskModule, data, 0]);
      const when = await e.read(e.accessManager, artifact('AccessManager'), 'getSchedule', [scheduled.result[0]]) as bigint;
      const now = await e.now(); if (when > now) await e.advance(Number(when - now) + 1);
      await e.must(`execute ${label}`, safe, e.accessManager, accessManagerAbi, 'execute', [m.riskModule, data]);
    }
    assert(isAddressEqual(await e.read(m.riskModule, riskModuleAbi, 'liquidationFeeRecipient', [m.spoke, m.debtReserveId]), r.offsetWallet));
    assert(isAddressEqual(await e.read(m.riskModule, riskModuleAbi, 'deficitSettler', [m.spoke, m.debtReserveId]), r.umbrella));
    const pointer = account.proxy;
    await e.borrow(m, owner, account, 20_000n * unit);
    assert.equal(account.proxy, pointer);
    assert(await e.debt(m, account) >= 21_000n * unit);
    console.log(`PASS ${symbol}: enabled coverage, escrow, fee and settlement routes later; original position borrowed again`);
  }
  await e.advance(22 * 86400 + 1);
  await e.setWeth(100n);
  for (const { symbol, m, r, account } of loans) {
    const scope = [r.hub, BigInt(r.assetId), r.spoke];
    const staked = await e.read(r.stakeToken, stakeAbi, 'totalAssets') as bigint;
    const feeBefore = await e.balance(m.token0, r.offsetWallet) + await e.balance(m.token1, r.offsetWallet);
    const liquidated = await e.liquidate(m, account, liquidator, symbol);
    assert(liquidated.ok, liquidated.error);
    assert(await e.balance(m.token0, r.offsetWallet) + await e.balance(m.token1, r.offsetWallet) > feeBefore, 'Liquidation fee was not routed');
    // The liquidation itself covered the offset from escrow, slashed the stakers and settled their shares.
    assert.equal(await e.read(r.hub, aaveV4HubAbi, 'getSpokeDeficitRay', [BigInt(r.assetId), r.spoke]), 0n, 'deficit left on the Hub');
    assert.equal(await e.read(r.umbrella, umbrellaAbi, 'getDeficitOffset', scope), 0n, 'offset not spent first');
    assert.equal(await e.read(r.umbrella, umbrellaAbi, 'getPendingDeficit', scope), 0n, 'slash left pending');
    assert(await e.read(r.stakeToken, stakeAbi, 'totalAssets') < staked, 'stakers were not slashed above the offset');
    console.log(`PASS ${symbol}: one liquidation paid the escrowed offset first, slashed stake for the rest and cleared the Hub deficit`);
  }
  await e.settle();
  console.log('PASS fresh launch before coverage, later activation and complete GHO/USDC/USDT settlement');
} else throw new Error('Use --phase prepare or --phase verify');
