// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Release manifest producer: reads what the step 9 deploy scripts wrote (contracts/deployments-local/<network>/:
// avana.json from 03_DeployAvana, markets.json from 09_ListMarkets, routers.json from 13_DeployRouters when it has run,
// and aave.json / world.json on test networks), the network's inputs (contracts/script/deploy/config/<network>.json) and
// the Foundry broadcast receipts, then reads every code hash, the tokens, reserve IDs and feeds of each market and the
// keeper registry from the chain, and writes a manifest that validates against schema.ts.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Address, type Hex, type PublicClient, getAddress, parseAbi, zeroAddress } from "viem";
import { ABI_HASH, lpOracleAbi, lpVaultAbi, riskModuleAbi } from "../abis/index.ts";
import { broadcastBlocks, codeHash, firstBlockWithCode, implementationOf, poolManagerStartBlock } from "./chain.ts";
import { validate } from "./schema.ts";
import type { DebtReserve, External, FlashLiquidator, Immutable, Integration, Market, Pool, ReleaseManifest, Routers, Upgradeable } from "./types.ts";

export interface ProduceOptions {
  readonly client: PublicClient;
  /** contracts/ of the checkout that ran the deployment. */
  readonly contractsDir: string;
  readonly network: string;
  /** Reads from an isolated local rehearsal instead of the default network directory. */
  readonly deploymentDir?: string;
  readonly commit: string;
  /** Overrides the release of the deploy output. */
  readonly release?: string;
}

const art = (name: string) => `${name}.sol:${name}`;

/** The LPVault artifact each integration kind deploys (`03_DeployAvana._lpVaultCode`). */
export function integrationArtifacts(kind: string): { lpVault: string } {
  switch (kind) {
    case "uniswap-v2":
      return { lpVault: art("UniswapV2Integration") };
    case "uniswap-v3":
      return { lpVault: art("UniswapV3Integration") };
    case "slipstream":
      return { lpVault: art("SlipstreamIntegration") };
    case "uniswap-v4":
      return { lpVault: art("UniswapV4Integration") };
    default:
      throw new Error(`unknown integration kind ${kind}`);
  }
}

type Json = Record<string, unknown>;

function readJson(path: string): Json {
  if (!existsSync(path)) throw new Error(`missing ${path}: run the deploy step that writes it`);
  return JSON.parse(readFileSync(path, "utf8")) as Json;
}

function at(obj: Json, path: string): unknown {
  return path.split(".").reduce<unknown>((o, k) => (o as Json | undefined)?.[k], obj);
}

/** Resolves a config address, literal or a `$<file>:<path>` reference to a deploy output (DeployInputs.sol). */
function resolveAddress(value: unknown, outputs: (file: string) => Json): Address {
  if (typeof value !== "string") throw new Error(`not an address: ${JSON.stringify(value)}`);
  if (!value.startsWith("$")) return getAddress(value);
  const [file, path] = value.slice(1).split(":");
  return getAddress(at(outputs(file!), path!.replace(/^\./, "")) as string);
}

/** One column of a deploy output, checked to be an array of `n` entries. */
function column<T>(out: Json, key: string, n?: number): T[] {
  const v = out[key];
  if (!Array.isArray(v)) throw new Error(`deploy output has no array ${key}`);
  if (n !== undefined && v.length !== n) throw new Error(`deploy output ${key} has ${v.length} entries, expected ${n}`);
  return v as T[];
}

const ERC20 = parseAbi(["function decimals() view returns (uint8)"]);
const FLASH = parseAbi(["function OPERATOR() view returns (address)", "function LIQUIDATION_MODULE() view returns (address)"]);
const aaveOracleSourceAbi = parseAbi(["function getReserveSource(uint256 reserveId) view returns (address)"]);

export async function produceManifest(o: ProduceOptions): Promise<ReleaseManifest> {
  const { client, contractsDir, network } = o;
  const outDir = o.deploymentDir ?? join(contractsDir, "deployments-local", network);
  const cache = new Map<string, Json>();
  const outputs = (file: string) => {
    if (!cache.has(file)) cache.set(file, readJson(join(outDir, `${file}.json`)));
    return cache.get(file)!;
  };
  const has = (file: string) => existsSync(join(outDir, `${file}.json`));
  const config = readJson(join(contractsDir, process.env.AVANA_CONFIG ?? `script/deploy/config/${network}.json`));
  const cfgAddr = (path: string) => resolveAddress(at(config, path), outputs);
  const avana = outputs("avana");
  const chainId = await client.getChainId();
  if (chainId !== Number(avana.chainId)) throw new Error(`RPC chain ${chainId} is not the deployment's ${String(avana.chainId)}`);

  const blocks = broadcastBlocks(contractsDir, chainId);
  const startBlock = async (a: Address) => blocks.get(a.toLowerCase()) ?? (await firstBlockWithCode(client, a));
  const imm = async (a: unknown, artifact: string | null): Promise<Immutable> => {
    const address = getAddress(a as string);
    return { address, codeHash: await codeHash(client, address), startBlock: await startBlock(address), artifact };
  };
  const external: External[] = [];
  const ext = async (name: string, group: string, a: unknown, standIn: boolean) => {
    const address = getAddress(a as string);
    external.push({ name, group, address, codeHash: await codeHash(client, address), implementation: await implementationOf(client, address), standIn });
  };
  const thirdPartyUpg = async (a: Address): Promise<Upgradeable> => {
    const implementation = (await implementationOf(client, a)) ?? a;
    return { address: a, codeHash: await codeHash(client, a), implementation, implementationCodeHash: await codeHash(client, implementation), startBlock: await startBlock(a) };
  };
  const read = <T>(address: Address, abi: readonly unknown[], functionName: string, args: readonly unknown[] = []) =>
    client.readContract({ address, abi: abi as never, functionName: functionName as never, args: args as never }) as Promise<T>;

  // Aave V4: the network's own deployment (aave.json) on test networks, the config's literal addresses otherwise.
  const aaveOut = has("aave") ? outputs("aave") : null;
  const hubCfg = (at(config, "aave.hubs") as { hub: string; tier: number; label?: string }[]) ?? [];
  const hubs: (Upgradeable & { label: string; tier: number })[] = [];
  for (const h of hubCfg) {
    const a = resolveAddress(h.hub, outputs);
    const label = h.label ?? Object.entries((aaveOut?.hubs as Record<string, { proxy: string }>) ?? {}).find(([, v]) => getAddress(v.proxy) === a)?.[0] ?? a;
    hubs.push({ ...(await thirdPartyUpg(a)), label, tier: h.tier });
  }
  const borrowSpokes: (Upgradeable & { label: string })[] = [];
  const lendSpokes: (Upgradeable & { label: string })[] = [];
  // Every network names its Spokes in the config (`aave.spokes`): test networks point at aave.json, mainnet holds the
  // addresses Aave deployed. Each Spoke's oracle is read on chain.
  const spokeAbi = parseAbi(["function ORACLE() view returns (address)"]);
  for (const label of Object.keys((at(config, "aave.spokes") as Record<string, unknown>) ?? {})) {
    const proxy = cfgAddr(`aave.spokes.${label}`);
    const u = { ...(await thirdPartyUpg(proxy)), label };
    (label.startsWith("lend") ? lendSpokes : borrowSpokes).push(u);
    await ext(`Spoke ${label}`, "aave-v4", proxy, false);
    await ext(`AaveOracle ${label}`, "aave-v4", await read<string>(proxy, spokeAbi, "ORACLE"), false);
  }
  if (aaveOut) {
    for (const k of ["accessManager", "hubConfigurator", "spokeConfigurator", "treasurySpoke", "liquidationLogic"]) await ext(k, "aave-v4", aaveOut[k], false);
    for (const [label, h] of Object.entries(aaveOut.hubs as Record<string, { proxy: string; irStrategy: string }>)) {
      await ext(`Hub ${label}`, "aave-v4", h.proxy, false);
      await ext(`Interest-rate strategy ${label}`, "aave-v4", h.irStrategy, false);
    }
  }
  const world = has("world") ? outputs("world") : null;
  if (world) {
    for (const [group, entries] of Object.entries((world.external as Record<string, Record<string, { address: string; standIn: boolean }>>) ?? {})) {
      for (const [name, e] of Object.entries(entries)) await ext(name, group, e.address, e.standIn);
    }
    for (const [sym, f] of Object.entries((world.feeds as Record<string, Record<string, string>>) ?? {})) {
      for (const [role, a] of Object.entries(f)) await ext(`${sym} / USD (${role})`, "feed", a, false);
    }
  }

  // The core stacks, aligned by integration (DeploymentOutput.sol).
  const ids = column<number>(avana, "integrationIds").map(Number);
  const n = ids.length;
  const kinds = column<string>(avana, "integrationKinds", n);
  const cols = (k: string) => column<string>(avana, k, n);
  const [lpVaults, riskModules, liquidationModules, aaveAdapters, flashloanRepays] = ["lpVaults", "riskModules", "liquidationModules", "aaveAdapters", "flashloanRepays"].map(cols) as [string[], string[], string[], string[], string[]];
  const integrations: Integration[] = [];
  for (let i = 0; i < n; i++) {
    integrations.push({
      integrationId: ids[i]!,
      kind: kinds[i]!,
      lpVault: await imm(lpVaults[i], integrationArtifacts(kinds[i]!).lpVault),
      riskModule: await imm(riskModules[i], art("RiskModule")),
      liquidationModule: await imm(liquidationModules[i], art("LiquidationModule")),
      aaveAdapter: await imm(aaveAdapters[i], art("AaveAdapter")),
      flashloanRepay: await imm(flashloanRepays[i], art("FlashloanRepay")),
    });
    if (kinds[i] === "uniswap-v2") {
      const wrapperAbi = parseAbi(["function POSITIONS() view returns (address)"]);
      await ext("UniswapV2Positions", "uniswap-v2", await read<Address>(getAddress(lpVaults[i]!), wrapperAbi, "POSITIONS"), false);
    }
  }
  const integrationOfModule = new Map(integrations.map((x) => [x.liquidationModule.address.toLowerCase(), x.integrationId]));
  const flashLiquidators: FlashLiquidator[] = [];
  for (const a of column<string>(avana, "flashLiquidators")) {
    const address = getAddress(a);
    const module = await read<Address>(address, FLASH, "LIQUIDATION_MODULE");
    const integrationId = integrationOfModule.get(module.toLowerCase());
    if (integrationId === undefined) throw new Error(`FlashLiquidator ${address} serves LiquidationModule ${module}, which no integration lists`);
    flashLiquidators.push({ ...(await imm(address, "liquidator:FlashLiquidator.sol:FlashLiquidator")), integrationId, operator: getAddress(await read<Address>(address, FLASH, "OPERATOR")) });
  }

  const heartbeat = feedHeartbeats(config, outputs);
  const markets = has("markets") ? await listedMarkets(outputs("markets"), integrations, heartbeat, imm, read) : [];
  const debtReserves = has("markets") ? await listedDebtReserves(config, outputs, heartbeat, read) : [];

  // The keeper registry of every RiskModule; the manifest records the keepers registered in all of them.
  const registries = await Promise.all(integrations.map((x) => read<readonly Address[]>(x.riskModule.address, riskModuleAbi, "getKeepers")));
  const keepers = (registries[0] ?? []).map((k) => getAddress(k)).filter((k) => registries.every((r) => r.some((x) => getAddress(x) === k)));
  // The top-up wallet as 11_FundKeepers reads it: KEEPER_TOPUP_WALLET when set, else the config's keeperTopUp.wallet.
  const topUpWallet = process.env.KEEPER_TOPUP_WALLET || (at(config, "keeperTopUp.wallet") as string | undefined);
  const uniswapV4 = await uniswapV4PoolManager(client, integrations, imm, blocks);
  const routers = has("routers") ? await deployedRouters(outputs("routers"), imm) : null;
  const pools = world ? worldPools(config, world, has("loop-hook") ? outputs("loop-hook") : null) : [];
  const gov = (k: string) => cfgAddr(`governance.${k}`);

  const manifest: ReleaseManifest = {
    schemaVersion: 2,
    chainId,
    network,
    release: o.release ?? (avana.release as string),
    commit: o.commit,
    abiHash: ABI_HASH,
    deployer: getAddress(avana.deployer as string),
    create3Factory: getAddress(avana.create3Factory as string),
    feeRecipient: cfgAddr("parameters.globals.feeRecipient"),
    sequencerFeed: at(config, "chain.hasSequencer") ? cfgAddr("chain.sequencerFeed") : null,
    avana: {
      accessManager: await imm(avana.accessManager, art("AccessManager")),
      integrations,
      flashLiquidators,
    },
    markets,
    debtReserves,
    aave: {
      hubs,
      borrowSpokes,
      lendSpokes,
      v3Pool: await thirdPartyUpg(cfgAddr("aave.v3Pool")),
      accessManager: cfgAddr("aave.accessManager"),
    },
    roles: {
      aaveGovernanceExecutor: gov("aaveGovernanceExecutor"),
      governanceSafe: gov("governanceSafe"),
      emergencyGuardian: gov("emergencyGuardian"),
      aaveProtocolGuardian: gov("aaveProtocolGuardian"),
      jointConfigSafe: gov("jointConfigSafe"),
      keepers,
      keeperTopUp: topUpWallet
        ? {
            wallet: resolveAddress(topUpWallet, outputs),
            minBalanceWei: BigInt(String(at(config, "keeperTopUp.minBalanceWei") ?? "0")).toString(),
            targetBalanceWei: BigInt(String(at(config, "keeperTopUp.targetBalanceWei") ?? "0")).toString(),
          }
        : null,
    },
    external,
    ...(uniswapV4 ? { uniswapV4 } : {}),
    ...(routers ? { routers } : {}),
    ...(pools.length ? { pools } : {}),
  };
  const errors = validate(manifest);
  if (errors.length > 0) throw new Error(`produced manifest fails the schema:\n${errors.map((e) => `  ${e.path}: ${e.message}`).join("\n")}`);
  return manifest;
}

/**
 * Every Uniswap pool of the test world, for the app's swap route: the v2 pairs and v3 pools step 02 recorded in
 * world.json (tokens from the config's world lists, sorted), the v4 pools with their PoolKey and ID, and the LoopHook pools
 * of loop-hook.json. A pool the config lists but world.json lacks (its step has not run) is left out. Slipstream pools
 * are not Uniswap's and are left out.
 */
export function worldPools(config: Json, world: Json, loopHook: Json | null): Pool[] {
  const tokens = (world.tokens ?? {}) as Record<string, string>;
  const token = (sym: string, pool: string) => {
    const t = tokens[sym];
    if (!t) throw new Error(`world.json has no token ${sym} for pool ${pool}`);
    return getAddress(t);
  };
  const sorted = (a: Address, b: Address): [Address, Address] => (a.toLowerCase() < b.toLowerCase() ? [a, b] : [b, a]);
  const out: Pool[] = [];
  const cfgWorld = (at(config, "world") ?? {}) as Json;
  const listed = (key: string) => (cfgWorld[key] ?? []) as { name: string; a: string; b: string; fee?: number }[];
  for (const [key, venue] of [["uniswapV2Pools", "uniswap-v2"], ["uniswapPools", "uniswap-v3"]] as const) {
    const recorded = (world[key] ?? {}) as Record<string, string>;
    for (const p of listed(key)) {
      const address = recorded[p.name];
      if (!address) continue;
      const [currency0, currency1] = sorted(token(p.a, p.name), token(p.b, p.name));
      out.push({ name: p.name, venue, address: getAddress(address), currency0, currency1, fee: venue === "uniswap-v2" ? 3000 : Number(p.fee), tickSpacing: null, hooks: null, poolId: null, loop: false });
    }
  }
  const v4 = (entries: Record<string, Json>, loop: boolean) => {
    for (const [name, k] of Object.entries(entries)) {
      out.push({
        name,
        venue: "uniswap-v4",
        address: null,
        currency0: getAddress(k.currency0 as string),
        currency1: getAddress(k.currency1 as string),
        fee: Number(k.fee),
        tickSpacing: Number(k.tickSpacing),
        hooks: getAddress(k.hooks as string),
        poolId: k.poolId as Hex,
        loop,
      });
    }
  };
  v4((world.uniswapV4Pools ?? {}) as Record<string, Json>, false);
  if (loopHook) v4((loopHook.pools ?? {}) as Record<string, Json>, true);
  return out;
}

/**
 * Each feed's heartbeat for the manifest, seconds: `listing.feed.heartbeats` names a feed's own (by address or deployment
 * reference, as a test network on real Chainlink feeds beside its own mirrored ones does), else `listing.feed.heartbeat`.
 */
export function feedHeartbeats(config: Json, outputs: (file: string) => Json): (feed: Address) => number {
  const fallback = Number(at(config, "listing.feed.heartbeat") ?? 0);
  const own = new Map<string, number>();
  for (const [ref, seconds] of Object.entries((at(config, "listing.feed.heartbeats") as Record<string, number> | undefined) ?? {})) {
    if (!(Number.isInteger(seconds) && seconds > 0)) throw new Error(`listing.feed.heartbeats ${ref}: ${String(seconds)} is not a whole number of seconds`);
    own.set(resolveAddress(ref, outputs).toLowerCase(), seconds);
  }
  return (feed) => own.get(feed.toLowerCase()) ?? fallback;
}

const heartbeatOf = (h: number | ((feed: Address) => number), feed: Address) => (typeof h === "number" ? h : h(feed));

type Read = <T>(address: Address, abi: readonly unknown[], functionName: string, args?: readonly unknown[]) => Promise<T>;

/**
 * The markets 09_ListMarkets wrote (markets.json, aligned arrays), with the tokens from the LPVault, the vault token's
 * reserve from the RiskModule and every price-feed leg from the LPOracle.
 */
export async function listedMarkets(
  out: Json,
  integrations: readonly Integration[],
  heartbeatSeconds: number | ((feed: Address) => number),
  imm: (a: unknown, artifact: string | null) => Promise<Immutable>,
  read: Read,
): Promise<Market[]> {
  const ids = column<number | string>(out, "marketIds");
  const n = ids.length;
  const c = <T>(k: string) => column<T>(out, k, n);
  const [names, integrationIds, pools, kinds, spokes, hubs, vaultTokens, lpOracles, unitDecimals, ltvBps, lowers, uppers] = [
    c<string>("names"),
    c<number>("integrationIds"),
    c<string>("pools"),
    c<number>("kinds"),
    c<string>("spokes"),
    c<string>("hubs"),
    c<string>("vaultTokens"),
    c<string>("lpOracles"),
    c<number>("unitDecimals"),
    c<number>("ltvBps"),
    c<number>("bandLowers"),
    c<number>("bandUppers"),
  ];
  const markets: Market[] = [];
  for (let i = 0; i < n; i++) {
    const marketId = BigInt(ids[i]!);
    const integration = integrations.find((x) => x.integrationId === Number(integrationIds[i]));
    if (!integration) throw new Error(`market ${marketId} names integration ${integrationIds[i]}, which avana.json does not list`);
    const v = await read<{ token0: Address; token1: Address }>(integration.lpVault.address, lpVaultAbi, "getMarket", [marketId]);
    const rm = await read<{ reserveId: bigint }>(integration.riskModule.address, riskModuleAbi, "getMarket", [marketId]);
    const lpOracle = getAddress(lpOracles[i]!);
    // The sources Aave's oracle reads for both tokens' reserves on the market's reference Spoke, as set now (Aave
    // governance may swap a source; the next manifest records the new one).
    const feeds: Address[] = [];
    if (lpOracle !== zeroAddress) {
      const aaveOracle = await read<Address>(lpOracle, lpOracleAbi, "aaveOracle", []);
      const reserveIds = await read<readonly [bigint, bigint]>(lpOracle, lpOracleAbi, "reserveIds", []);
      for (const id of reserveIds) feeds.push(await read<Address>(aaveOracle, aaveOracleSourceAbi, "getReserveSource", [id]));
    }
    markets.push({
      marketId: marketId.toString(),
      name: names[i]!,
      integrationId: integration.integrationId,
      kind: Number(kinds[i]) === 0 ? "full-range" : "custom-range",
      pool: pools[i]!.toLowerCase() as Hex,
      spoke: getAddress(spokes[i]!),
      hub: getAddress(hubs[i]!),
      vaultToken: await imm(vaultTokens[i], art("VaultToken")),
      lpOracle: await imm(lpOracle, art("LPOracle")),
      reserveId: rm.reserveId.toString(),
      tokens: [getAddress(v.token0), getAddress(v.token1)],
      bandLower: Number(lowers[i]),
      bandUpper: Number(uppers[i]),
      ltvBps: Number(ltvBps[i]),
      unitDecimals: Number(unitDecimals[i]),
      feeds: [...new Set(feeds.map((f) => getAddress(f)))].map((feed) => ({ feed, heartbeatSeconds: heartbeatOf(heartbeatSeconds, feed) })),
    });
  }
  return markets;
}

const VIEWS = parseAbi([
  "function getAssetId(address underlying) view returns (uint256)",
  "function getReserveId(address hub, uint256 assetId) view returns (uint256)",
]);

/** The debt reserves of the config's `listing.debtReserves`, with their IDs read from the chain. */
async function listedDebtReserves(config: Json, outputs: (file: string) => Json, heartbeatSeconds: number | ((feed: Address) => number), read: Read): Promise<DebtReserve[]> {
  const listing = (at(config, "listing") as Json | undefined) ?? {};
  const debtAssets = (listing.debtAssets as Json[]) ?? [];
  const out: DebtReserve[] = [];
  for (const r of (listing.debtReserves as Json[]) ?? []) {
    const symbol = r.symbol as string;
    const entry = debtAssets.find((a) => a.symbol === symbol);
    const spokeEntry = ((listing.spokes as Json[]) ?? []).find((s) => s.label === r.spoke);
    if (!entry || !spokeEntry) throw new Error(`listing.debtReserves ${String(r.spoke)}/${symbol}: no debt asset or Spoke entry`);
    const spoke = resolveAddress(spokeEntry.spoke, outputs);
    const hubEntry = ((at(config, "aave.hubs") as Json[]) ?? []).find((h) => h.label === spokeEntry.hub);
    if (!hubEntry) throw new Error(`listing.spokes ${String(spokeEntry.label)}: no Hub ${String(spokeEntry.hub)}`);
    const hub = resolveAddress(hubEntry.hub, outputs);
    const asset = resolveAddress(entry.address, outputs);
    const assetId = await read<bigint>(hub, VIEWS, "getAssetId", [asset]);
    const id = await read<bigint>(spoke, VIEWS, "getReserveId", [hub, assetId]);
    out.push({
      spoke,
      debtReserveId: id.toString(),
      asset,
      decimals: Number(await read<number>(asset, ERC20, "decimals")),
      isGho: symbol === "GHO",
      feeds: Object.values((entry.feeds as Record<string, string>) ?? {}).map((f) => {
        const feed = resolveAddress(f, outputs);
        return { feed, heartbeatSeconds: heartbeatOf(heartbeatSeconds, feed) };
      }),
    });
  }
  return out;
}

/** The PoolManager every Uniswap v4 LPVault reads (`POOL_MANAGER()`), or null without a v4 integration. */
async function uniswapV4PoolManager(
  client: PublicClient,
  integrations: readonly Integration[],
  imm: (a: unknown, artifact: string | null) => Promise<Immutable>,
  blocks: ReadonlyMap<string, number>,
): Promise<{ poolManager: Immutable } | null> {
  const abi = parseAbi(["function POOL_MANAGER() view returns (address)"]);
  let poolManager: Address | null = null;
  for (const x of integrations) {
    if (x.kind !== "uniswap-v4") continue;
    const pm = getAddress((await client.readContract({ address: x.lpVault.address, abi, functionName: "POOL_MANAGER" })) as string);
    if (poolManager && pm !== poolManager) throw new Error(`Uniswap v4 LPVaults name two PoolManagers: ${poolManager}, ${pm}`);
    poolManager = pm;
  }
  if (!poolManager) return null;
  // The deploy's own blocks, not an archive search (poolManagerStartBlock); the search only without broadcasts.
  const startBlock = poolManagerStartBlock(blocks, poolManager);
  if (startBlock === undefined) return { poolManager: await imm(poolManager, null) };
  return { poolManager: { address: poolManager, codeHash: await codeHash(client, poolManager), startBlock, artifact: null } };
}

/** Both routers from routers.json (13_DeployRouters), their Permit2 and fee source. */
async function deployedRouters(out: Json, imm: (a: unknown, artifact: string | null) => Promise<Immutable>): Promise<Routers> {
  return {
    borrowRouter: await imm(out.borrowRouter, art("AvanaBorrowRouter")),
    actionRouter: await imm(out.actionRouter, art("AvanaActionRouter")),
    permit2: getAddress(out.permit2 as string),
    feeSource: getAddress(out.feeSource as string),
  };
}
