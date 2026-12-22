#!/usr/bin/env node
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Test networks only: registers each CDP Spoke with its right kind and lists a new Custom range market, with that kind's
// width, for every pool whose current Custom range has another width. Same calls and values as 09_ListMarkets,
// 05_ExecuteOperations and 10_AaveListingPayload, for pools that are listed already (09 skips those).
//
// Why: a Spoke registered as Volatile gives a stable pair a 0.345x to 2.898x band. `registerSpoke` may be called again
// with another kind while the Hub and the reference Spoke stay; `listPool` on a listed pool adds a Custom range market
// only; `activateMarket` then moves the pool's route to it. The old market keeps its positions and stays active.
//
// Steps, each skipped for what is on chain already (a second run sends nothing):
//   1 kinds and listPool     governance (schedule, wait the role's delay, execute)
//   2 VaultToken, LPOracle   deployer (its CREATE3 namespace, 09's names)
//   3 vault token roles      controller, through the governance executor (the AccessManager's admin)
//   4 Hub asset and reserve  controller, through the governance executor (Aave's configurators)
//   5 activateMarket         governance (schedule, wait, execute)
//
// Usage, from the repository root:
//   node contracts/script/deploy/relist-custom-ranges.ts --deployment <deploy output dir> --artifacts <contracts/out>
//        [--only <market name,…>] [--send | --fork] [--write-manifest <file>]
//   default          dry run: prints every call, its target, its signer and whether it is done. Sends nothing.
//   --send           sends. Keystores: AVANA_KEYSTORE_PATHS (`;`-separated files) and AVANA_KEYSTORE_PASSWORD_FILE, as in
//                    step.sh; they must hold the three signers the dry run prints.
//   --fork           sends on a local anvil fork as impersonated signers (refused on any other node).
//   --only           only these pools, by market name.
//   --write-manifest the deployment's manifest.json with a row for each new market appended, once all are active.
// RPC: AVANA_RPC_URL (read from the environment, never printed).

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Address, type Hex, concatHex, createPublicClient, createWalletClient, encodeAbiParameters,
  encodeFunctionData, formatEther, getAddress, http, keccak256, parseAbi, parseAbiParameters, stringToHex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { decryptKeystore } from "../../../services/common/src/keystore.ts";

type Json = Record<string, any>;

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
};
const flag = (name: string) => process.argv.includes(`--${name}`);
const fail = (m: string): never => {
  throw new Error(m);
};

const DIR = arg("deployment") ?? fail("--deployment <deploy output dir> (avana.json, aave.json, manifest.json)");
const OUT = arg("artifacts") ?? fail("--artifacts <contracts/out>");
const RPC = process.env.AVANA_RPC_URL ?? fail("set AVANA_RPC_URL");
const ONLY = arg("only")?.split(",").map((x) => x.trim()).filter(Boolean);
const FORK = flag("fork");
const SEND = flag("send") || FORK;
if (flag("send") && FORK) fail("--send or --fork, not both");
const read = (f: string): Json => JSON.parse(readFileSync(join(DIR, f), "utf8"));

const KIND = { stable: 1, correlated: 2, volatile: 3 } as const;
const KIND_NAME = ["None", "Stable", "Correlated", "Volatile"];
/** The kind of a CDP Spoke by its label. A label this list does not know stops the run. */
function kindOf(label: string): number {
  // LoopSmart holds the stable pairs of the smart loop (USDC with USDT, DAI, USDS, USDe).
  if (/(Stable|LoopSmart)$/.test(label)) return KIND.stable;
  if (/Correlated(Eth|Btc)?$/.test(label)) return KIND.correlated;
  if (/(Volatile|BlueChip|GovDefi)$/.test(label)) return KIND.volatile;
  return fail(`Spoke ${label}: no kind known for this label`);
}
/** Tokens a Stable Spoke may hold: another one in a pool of such a Spoke stops the run. */
const STABLE_TOKENS = new Set(["USDC", "USDT", "DAI", "GHO", "USDS", "USDe"]);

// A transaction may use 2^24 gas at most (EIP-7825); batches stay under this estimate.
const MAX_BATCH_GAS = 13_000_000n;

const RISK = parseAbi([
  "struct Market { bytes32 pool; address spoke; address vaultToken; address lpOracle; uint256 reserveId; uint256 priceReserveId0; uint256 priceReserveId1; int24 bandLower; int24 bandUpper; uint16 ltvBps; uint8 unitDecimals; uint8 kind; bool active; }",
  "struct SpokeConfig { address hub; uint8 kind; address referenceSpoke; }",
  "struct Width { uint24 below; uint24 above; }",
  "struct ListPoolParams { bytes32 pool; address spoke; int24 tickSpacing; int24 listingTick; uint16 ltvBps; Width width; uint256 reserveId0; uint256 reserveId1; }",
  "struct PoolMarkets { uint256 fullRange; uint256 customRange; }",
  "function getMarket(uint256 marketId) view returns (Market)",
  "function getSpoke(address spoke) view returns (SpokeConfig)",
  "function spokeWidth(uint8 kind) view returns (Width)",
  "function marketsOf(bytes32 pool) view returns (PoolMarkets)",
  "function registerSpoke(address spoke, address hub, uint8 kind, address referenceSpoke)",
  "function listPool(ListPoolParams p) returns (uint256 fullRange, uint256 customRange)",
  "function activateMarket(uint256 marketId, address vaultToken, address lpOracle)",
]);
const VAULT = parseAbi([
  "function tickSpacing(bytes32 pool) view returns (int24)",
]);
const MANAGER = parseAbi([
  "function canCall(address caller, address target, bytes4 selector) view returns (bool allowed, uint32 delay)",
  "function getTargetFunctionRole(address target, bytes4 selector) view returns (uint64)",
  "function hashOperation(address caller, address target, bytes data) view returns (bytes32)",
  "function getSchedule(bytes32 id) view returns (uint48)",
  "function schedule(address target, bytes data, uint48 when) returns (bytes32 id, uint32 nonce)",
  "function execute(address target, bytes data) payable returns (uint32)",
  "function multicall(bytes[] data) returns (bytes[])",
  "function setTargetFunctionRole(address target, bytes4[] selectors, uint64 roleId)",
]);
const EXECUTOR = parseAbi([
  "function owner() view returns (address)",
  "function executeTransaction(address target, uint256 value, string signature, bytes data, bool withDelegatecall) payable returns (bytes)",
]);
const TOKEN = parseAbi([
  "function name() view returns (string)", "function symbol() view returns (string)", "function decimals() view returns (uint8)",
  "function description() view returns (string)",
]);
const SPOKE = parseAbi([
  "struct Reserve { address underlying; address hub; uint16 assetId; uint8 decimals; uint24 collateralRisk; uint8 flags; uint32 dynamicConfigKey; }",
  "struct ReserveConfig { uint24 collateralRisk; bool paused; bool frozen; bool borrowable; bool receiveSharesEnabled; }",
  "struct DynamicReserveConfig { uint16 collateralFactor; uint32 maxLiquidationBonus; uint16 liquidationFee; }",
  "function ORACLE() view returns (address)",
  "function getReserve(uint256 reserveId) view returns (Reserve)",
  "function getReserveConfig(uint256 reserveId) view returns (ReserveConfig)",
  "function getDynamicReserveConfig(uint256 reserveId, uint32 key) view returns (DynamicReserveConfig)",
]);
const ORACLE = parseAbi(["function getReservePrice(uint256 reserveId) view returns (uint256)"]);
const HUB = parseAbi([
  "struct AssetConfig { address feeReceiver; uint16 liquidityFee; address irStrategy; address reinvestmentController; }",
  "struct SpokeConfig { uint40 addCap; uint40 drawCap; uint24 riskPremiumThreshold; bool active; bool halted; }",
  "function getAssetCount() view returns (uint256)",
  "function isUnderlyingListed(address underlying) view returns (bool)",
  "function getAssetId(address underlying) view returns (uint256)",
  "function isSpokeListed(uint256 assetId, address spoke) view returns (bool)",
  "function getAssetConfig(uint256 assetId) view returns (AssetConfig)",
  "function getSpokeConfig(uint256 assetId, address spoke) view returns (SpokeConfig)",
]);
const RATES = parseAbi([
  "struct InterestRateData { uint16 optimalUsageRatio; uint32 baseDrawnRate; uint32 rateGrowthBeforeOptimal; uint32 rateGrowthAfterOptimal; }",
  "function getInterestRateData(uint256 assetId) view returns (InterestRateData)",
]);
const CONFIGURATORS = parseAbi([
  "struct SpokeConfig { uint40 addCap; uint40 drawCap; uint24 riskPremiumThreshold; bool active; bool halted; }",
  "struct ReserveConfig { uint24 collateralRisk; bool paused; bool frozen; bool borrowable; bool receiveSharesEnabled; }",
  "struct DynamicReserveConfig { uint16 collateralFactor; uint32 maxLiquidationBonus; uint16 liquidationFee; }",
  "function addAssetWithDecimals(address hub, address underlying, uint8 decimals, address feeReceiver, uint256 liquidityFee, address irStrategy, bytes irData) returns (uint256)",
  "function addSpoke(address hub, address spoke, uint256 assetId, SpokeConfig config)",
  "function addReserve(address spoke, address hub, uint256 assetId, address priceSource, ReserveConfig config, DynamicReserveConfig dynamicConfig) returns (uint256)",
]);
const CREATE3 = parseAbi([
  "function deploy(bytes32 salt, bytes initCode) returns (address)",
  "function predict(address caller, bytes32 salt) view returns (address)",
  "event Deployed(address indexed caller, bytes32 indexed salt, address deployed)",
]);
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11" as Address;
const AGGREGATE = parseAbi([
  "struct Call3 { address target; bool allowFailure; bytes callData; }",
  "struct Result { bool success; bytes returnData; }",
  "function aggregate3(Call3[] calls) payable returns (Result[] returnData)",
]);
const VAULT_TOKEN_CALLS = parseAbi(["function mint(address to, uint256 amount)", "function burn(address from, uint256 amount)", "function addValidProxy(address proxy)"]);

const pub = createPublicClient({ transport: http(RPC, { retryCount: 6, retryDelay: 700, timeout: 90_000 }) });
const chainId = await pub.getChainId();
const chain = { id: chainId, name: "relist", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [] } }, contracts: { multicall3: { address: MULTICALL3 } } } as const;
const call = <T>(address: Address, abi: readonly unknown[], functionName: string, args: readonly unknown[] = []) =>
  pub.readContract({ address, abi, functionName, args } as never) as Promise<T>;
/** Many reads in chunks through Multicall3; a failed read stops the run. */
async function reads<T>(list: { address: Address; abi: readonly unknown[]; functionName: string; args?: readonly unknown[] }[]): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < list.length; i += 100) {
    const part = list.slice(i, i + 100);
    out.push(...((await pub.multicall({ contracts: part as never, multicallAddress: MULTICALL3, allowFailure: false })) as T[]));
  }
  return out;
}

const avana = read("avana.json");
const aave = read("aave.json");
const manifest = read("manifest.json");
if (chainId === 1 || chainId === 8453) fail("test networks only: on a mainnet the governance Safe and the Aave DAO sign these calls");
if (manifest.chainId !== avana.chainId || (!FORK && chainId !== avana.chainId)) fail(`the RPC is chain ${chainId}, the deployment is chain ${avana.chainId}`);
if (FORK) {
  const version = (await pub.request({ method: "web3_clientVersion" as never })) as unknown as string;
  if (!/^anvil/i.test(version)) fail("--fork needs a local anvil node");
}

const manager = getAddress(avana.accessManager);
const governance = getAddress(manifest.roles.governanceSafe);
const executor = getAddress(manifest.roles.aaveGovernanceExecutor);
const controller = await call<Address>(executor, EXECUTOR, "owner");
const deployer = getAddress(avana.deployer);
const factory = getAddress(avana.create3Factory);
const treasurySpoke = getAddress(aave.treasurySpoke);

// ─── Signers ───

const ROLE = new Map<Address, string>([[governance, "governance"], [controller, "controller"], [deployer, "deployer"]]);
const accounts = new Map<Address, ReturnType<typeof privateKeyToAccount>>();
if (SEND && !FORK) {
  const paths = (process.env.AVANA_KEYSTORE_PATHS ?? fail("--send needs AVANA_KEYSTORE_PATHS")).split(";").filter(Boolean);
  const password = readFileSync(process.env.AVANA_KEYSTORE_PASSWORD_FILE ?? fail("--send needs AVANA_KEYSTORE_PASSWORD_FILE"), "utf8").trim();
  for (const p of paths) {
    const a = privateKeyToAccount(await decryptKeystore(readFileSync(p, "utf8"), password));
    accounts.set(a.address, a);
  }
  for (const [a, role] of ROLE) if (!accounts.has(a)) fail(`no keystore holds the ${role} signer ${a}`);
}

const gasUsed = new Map<string, bigint>();
let sent = 0;
async function send(from: Address, to: Address, data: Hex, label: string): Promise<void> {
  const estimate = await pub.estimateGas({ account: from, to, data });
  const gas = (estimate * 125n) / 100n;
  let hash: Hex;
  if (FORK) {
    await pub.request({ method: "anvil_impersonateAccount" as never, params: [from] as never });
    hash = (await pub.request({ method: "eth_sendTransaction" as never, params: [{ from, to, data, gas: `0x${gas.toString(16)}` }] as never })) as Hex;
  } else {
    const wallet = createWalletClient({ account: accounts.get(from)!, chain, transport: http(RPC, { timeout: 90_000 }) });
    hash = await wallet.sendTransaction({ to, data, gas });
  }
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 300_000 });
  if (r.status !== "success") fail(`${label}: reverted in ${hash}`);
  const role = ROLE.get(from)!;
  gasUsed.set(role, (gasUsed.get(role) ?? 0n) + r.gasUsed);
  sent += 1;
  console.log(`  sent ${label}: gas ${r.gasUsed} ${hash}`);
}
/** Sends `items` as few transactions as fit the gas bound, in order. `encode` makes one transaction of a slice. */
async function sendBatches<T>(from: Address, to: Address, items: readonly T[], encode: (part: readonly T[]) => Hex, label: string): Promise<void> {
  if (items.length === 0) return;
  const data = encode(items);
  if (items.length > 1 && data.length / 2 > 100_000) return halves();
  let estimate: bigint;
  try {
    estimate = await pub.estimateGas({ account: from, to, data });
  } catch (e) {
    // A batch over the node's gas limit does not estimate: a smaller one does, or shows the real error.
    if (items.length === 1) throw e;
    return halves();
  }
  if (estimate > MAX_BATCH_GAS && items.length > 1) return halves();
  return send(from, to, data, `${label} (${items.length} calls)`);
  async function halves() {
    const mid = Math.ceil(items.length / 2);
    await sendBatches(from, to, items.slice(0, mid), encode, label);
    await sendBatches(from, to, items.slice(mid), encode, label);
  }
}

interface Call { readonly target: Address; readonly data: Hex; readonly label: string }
const multicallData = (calls: readonly Hex[]) => encodeFunctionData({ abi: MANAGER, functionName: "multicall", args: [calls] });

/** Schedules `calls` as the governance account, waits the longest delay and executes them in order. */
async function govern(calls: readonly Call[], label: string): Promise<void> {
  let ready = 0n;
  const missing: Call[] = [];
  for (const c of calls) {
    const [allowed, delay] = await call<readonly [boolean, number]>(manager, MANAGER, "canCall", [governance, c.target, c.data.slice(0, 10)]);
    if (!allowed && delay === 0) fail(`${governance} holds no role for ${c.label}`);
    const id = await call<Hex>(manager, MANAGER, "hashOperation", [governance, c.target, c.data]);
    if ((await call<number>(manager, MANAGER, "getSchedule", [id])) === 0) missing.push(c);
  }
  await sendBatches(governance, manager, missing, (p) => multicallData(p.map((c) => encodeFunctionData({ abi: MANAGER, functionName: "schedule", args: [c.target, c.data, 0] }))), `schedule ${label}`);
  for (const c of calls) {
    const id = await call<Hex>(manager, MANAGER, "hashOperation", [governance, c.target, c.data]);
    const at = BigInt(await call<number>(manager, MANAGER, "getSchedule", [id]));
    if (at > ready) ready = at;
  }
  for (;;) {
    const now = (await pub.getBlock()).timestamp;
    if (now >= ready) break;
    if (FORK) {
      await pub.request({ method: "evm_increaseTime" as never, params: [Number(ready - now)] as never });
      await pub.request({ method: "evm_mine" as never, params: [] as never });
    } else await new Promise((r) => setTimeout(r, 3_000));
  }
  await sendBatches(governance, manager, calls, (p) => multicallData(p.map((c) => encodeFunctionData({ abi: MANAGER, functionName: "execute", args: [c.target, c.data] }))), `execute ${label}`);
}

/** Runs `calls` from the governance executor's own account, as few transactions as fit. */
const asExecutor = (calls: readonly Call[], label: string) =>
  sendBatches(controller, executor, calls, (p) => encodeFunctionData({
    abi: EXECUTOR, functionName: "executeTransaction",
    // A delegatecall into Multicall3, as an AIP payload runs: each inner call comes from the executor.
    args: [MULTICALL3, 0n, "", encodeFunctionData({ abi: AGGREGATE, functionName: "aggregate3", args: [p.map((c) => ({ target: c.target, allowFailure: false, callData: c.data }))] }), true],
  }), label);

// ─── State ───

const spokeLabel = new Map<string, string>();
for (const e of manifest.external as Json[]) if (e.group === "aave-v4" && e.name.startsWith("Spoke ")) spokeLabel.set(e.address.toLowerCase(), e.name.slice(6));
const symbols = new Map<string, string>();
for (const e of manifest.external as Json[]) if (e.group === "token") symbols.set(e.address.toLowerCase(), e.name);
const stacks = new Map<number, { risk: Address; vault: Address; liquidation: Address }>();
(avana.integrationIds as number[]).forEach((id, i) => stacks.set(id, { risk: getAddress(avana.riskModules[i]), vault: getAddress(avana.lpVaults[i]), liquidation: getAddress(avana.liquidationModules[i]) }));

interface Market { pool: Hex; spoke: Address; vaultToken: Address; lpOracle: Address; reserveId: bigint; priceReserveId0: bigint; priceReserveId1: bigint; bandLower: number; bandUpper: number; ltvBps: number; unitDecimals: number; kind: number; active: boolean }
const ZERO_POOL = `0x${"0".repeat(64)}`;

/** Every market of an integration's RiskModule, by id (they are numbered from 1). */
async function marketsOfModule(risk: Address): Promise<Map<bigint, Market>> {
  const out = new Map<bigint, Market>();
  for (let from = 1n; ; from += 100n) {
    const ids = Array.from({ length: 100 }, (_, i) => from + BigInt(i));
    const rows = await reads<Market>(ids.map((id) => ({ address: risk, abi: RISK, functionName: "getMarket", args: [id] })));
    rows.forEach((m, i) => m.pool !== ZERO_POOL && out.set(ids[i]!, m));
    if (rows.some((m) => m.pool === ZERO_POOL)) return out;
  }
}

interface Pool {
  readonly name: string; readonly integrationId: number; readonly id: Hex; readonly spoke: Address; readonly hub: Address; readonly label: string;
  readonly kind: number; readonly tokens: readonly [Address, Address]; readonly spacing: number; readonly old: Market; readonly oldId: bigint;
  /** The Custom range market of the right width, once listed. */
  next?: Market; nextId?: bigint;
}

const customRows = (manifest.markets as Json[]).filter((m) => m.kind === "custom-range" && stacks.has(m.integrationId));
const widths = new Map<Address, readonly { below: number; above: number }[]>();
for (const s of stacks.values()) widths.set(s.risk, await reads(([1, 2, 3] as const).map((k) => ({ address: s.risk, abi: RISK, functionName: "spokeWidth", args: [k] }))));

/** Whether a band has the width `listPool` gives this kind: the width, rounded out to the pool's spacing. */
function hasWidth(m: Market, risk: Address, kind: number, spacing: number): boolean {
  const w = widths.get(risk)![kind - 1]!;
  const span = m.bandUpper - m.bandLower;
  return span >= w.below + w.above && span < w.below + w.above + 2 * spacing;
}

const spacings = await reads<number>(customRows.map((m) => ({ address: stacks.get(m.integrationId)!.vault, abi: VAULT, functionName: "tickSpacing", args: [m.pool] })));

async function loadPools(): Promise<Pool[]> {
  const byModule = new Map<number, Map<bigint, Market>>();
  for (const [id, s] of stacks) byModule.set(id, await marketsOfModule(s.risk));
  const pools: Pool[] = [];
  const seen = new Set<string>();
  customRows.forEach((row, i) => {
    const label = spokeLabel.get(row.spoke.toLowerCase()) ?? fail(`market ${row.name}: its Spoke is not in the manifest`);
    const kind = kindOf(label);
    const key = `${row.integrationId}:${row.pool}`;
    if (seen.has(key)) return;
    seen.add(key);
    const markets = byModule.get(row.integrationId)!;
    const { risk } = stacks.get(row.integrationId)!;
    const custom = [...markets].filter(([, m]) => m.pool.toLowerCase() === row.pool.toLowerCase() && m.kind === 1);
    const [oldId, old] = custom[0] ?? fail(`${row.name}: no Custom range market on chain`);
    if (kind === KIND.stable) for (const t of row.tokens as string[]) if (!STABLE_TOKENS.has(symbols.get(t.toLowerCase()) ?? "")) fail(`${row.name}: ${t} is no known stablecoin, on the Stable Spoke ${label}`);
    const right = custom.filter(([, m]) => hasWidth(m, risk, kind, spacings[i]!)).at(-1);
    pools.push({
      name: row.name, integrationId: row.integrationId, id: row.pool, spoke: getAddress(row.spoke), hub: getAddress(row.hub), label, kind,
      tokens: row.tokens, spacing: spacings[i]!, old, oldId, ...(right ? { nextId: right[0], next: right[1] } : {}),
    });
  });
  const unknown = ONLY?.filter((n) => !pools.some((p) => p.name === n)) ?? [];
  if (unknown.length) fail(`--only: no market ${unknown.join(", ")}`);
  return pools.filter((p) => (!ONLY || ONLY.includes(p.name)) && p.next !== p.old);
}

/** The tick of Aave's prices on the reference Spoke, as 09's `_listingTick`. The band centres on it. */
async function listingTick(p: Pool): Promise<number> {
  const { risk } = stacks.get(p.integrationId)!;
  const cfg = await call<{ referenceSpoke: Address }>(risk, RISK, "getSpoke", [p.spoke]);
  const oracle = await call<Address>(cfg.referenceSpoke, SPOKE, "ORACLE");
  const [p0, p1] = await reads<bigint>([p.old.priceReserveId0, p.old.priceReserveId1].map((r) => ({ address: oracle, abi: ORACLE, functionName: "getReservePrice", args: [r] })));
  const [d0, d1] = await reads<number>(p.tokens.map((t) => ({ address: t, abi: TOKEN, functionName: "decimals" })));
  return Math.floor(Math.log((Number(p0) / Number(p1)) * 10 ** (d1! - d0!)) / Math.log(1.0001));
}

// ─── Vault token and LPOracle ───

const creationCode = (name: string): Hex => {
  const file = join(OUT, `${name}.sol`, `${name}.json`);
  if (!existsSync(file)) fail(`no artifact ${file}: build the contracts first`);
  return JSON.parse(readFileSync(file, "utf8")).bytecode.object;
};
const salt = (integrationId: number, name: string, id: bigint) => keccak256(stringToHex(`avana.${avana.release}.I${integrationId}.${name}.${id}`));
const predict = (integrationId: number, name: string, id: bigint) => call<Address>(factory, CREATE3, "predict", [deployer, salt(integrationId, name, id)]);

/** The constructor arguments of a market's vault token and LPOracle, as 09's `_marketRow` builds them. */
async function initCodes(p: Pool, id: bigint, m: Market): Promise<{ token: Hex; oracle: Hex }> {
  const stack = stacks.get(p.integrationId)!;
  const cfg = await call<{ referenceSpoke: Address }>(stack.risk, RISK, "getSpoke", [p.spoke]);
  // The old market's own texts: the new one takes the same names, as 09 would give it.
  const [name, symbol, description] = await reads<string>([
    { address: p.old.vaultToken, abi: TOKEN, functionName: "name" },
    { address: p.old.vaultToken, abi: TOKEN, functionName: "symbol" },
    { address: p.old.lpOracle, abi: TOKEN, functionName: "description" },
  ]);
  return {
    token: concatHex([creationCode("VaultToken"), encodeAbiParameters(
      parseAbiParameters(["Params p", "struct Params { string name; string symbol; uint8 decimals; uint256 marketId; address hub; address liquidationModule; address authority; }"]),
      [{ name: name!, symbol: symbol!, decimals: m.unitDecimals, marketId: id, hub: p.hub, liquidationModule: stack.liquidation, authority: manager }],
    )]),
    oracle: concatHex([creationCode("LPOracle"), encodeAbiParameters(
      parseAbiParameters(["Params p", "struct Params { address lpVault; uint256 marketId; uint8 unitDecimals; address referenceSpoke; uint256 reserveId0; uint256 reserveId1; string description; }"]),
      [{ lpVault: stack.vault, marketId: id, unitDecimals: m.unitDecimals, referenceSpoke: cfg.referenceSpoke, reserveId0: m.priceReserveId0, reserveId1: m.priceReserveId1, description: description! }],
    )]),
  };
}

/** The build and the arguments above must reproduce a deployed market's code byte for byte before anything is sent. */
async function checkBuild(p: Pool): Promise<void> {
  const codes = await initCodes(p, p.oldId, p.old);
  for (const [name, init, at] of [["VaultToken", codes.token, p.old.vaultToken], ["LPOracle", codes.oracle, p.old.lpOracle]] as const) {
    const { data } = await pub.call({ data: init });
    const deployed = await pub.getCode({ address: at });
    if (!data || data !== deployed) fail(`${name}: this build does not reproduce the deployed ${at} (${p.name})`);
    if ((await predict(p.integrationId, name, p.oldId)).toLowerCase() !== at.toLowerCase()) fail(`${name}: the CREATE3 name does not lead to ${at}`);
  }
}

// ─── Run ───

const target = SEND ? (FORK ? "anvil fork" : "SEND") : "dry run";
console.log(`Relist Custom ranges: chain ${chainId}, ${target}`);
for (const [a, role] of ROLE) console.log(`  ${role.padEnd(10)} ${a} ${formatEther(await pub.getBalance({ address: a }))} ETH`);

let pools = await loadPools();
const wrongSpokes = await (async () => {
  const all = new Map<Address, { risk: Address; label: string }>();
  for (const m of manifest.markets as Json[]) all.set(getAddress(m.spoke), { risk: stacks.get(m.integrationId)!.risk, label: spokeLabel.get(m.spoke.toLowerCase())! });
  const wanted = ONLY ? new Set(pools.map((p) => p.spoke)) : undefined;
  const list = [...all].filter(([s]) => !wanted || wanted.has(s));
  const now = await reads<{ hub: Address; kind: number; referenceSpoke: Address }>(list.map(([s, x]) => ({ address: x.risk, abi: RISK, functionName: "getSpoke", args: [s] })));
  return list.flatMap(([spoke, x], i) => {
    const kind = kindOf(x.label);
    console.log(`  Spoke ${x.label.padEnd(20)} ${spoke} is ${KIND_NAME[now[i]!.kind]}${kind === now[i]!.kind ? "" : `, needs ${KIND_NAME[kind]}`}`);
    return kind === now[i]!.kind ? [] : [{ spoke, ...x, kind, hub: now[i]!.hub, referenceSpoke: now[i]!.referenceSpoke }];
  });
})();

if (pools.length) await checkBuild(pools[0]!);

// 1. Kinds, then listPool: one operation, in this order.
const govCalls: Call[] = wrongSpokes.map((s) => ({
  target: s.risk, label: `registerSpoke ${s.label} ${KIND_NAME[s.kind]}`,
  data: encodeFunctionData({ abi: RISK, functionName: "registerSpoke", args: [s.spoke, s.hub, s.kind, s.referenceSpoke] }),
}));
for (const p of pools.filter((x) => !x.next)) {
  const tick = await listingTick(p);
  const w = widths.get(stacks.get(p.integrationId)!.risk)![p.kind - 1]!;
  if (w.below + w.above + p.spacing * 2 < p.spacing * 4) fail(`${p.name}: the ${KIND_NAME[p.kind]} width spans fewer than 4 spacings of ${p.spacing}`);
  govCalls.push({
    target: stacks.get(p.integrationId)!.risk, label: `listPool ${p.name} at tick ${tick}`,
    data: encodeFunctionData({ abi: RISK, functionName: "listPool", args: [{ pool: p.id, spoke: p.spoke, tickSpacing: p.spacing, listingTick: tick, ltvBps: p.old.ltvBps, width: { below: 0, above: 0 }, reserveId0: p.old.priceReserveId0, reserveId1: p.old.priceReserveId1 }] }),
  });
}
let unlisted = 0;
const print = (step: string, signer: string, calls: readonly { target: Address; label: string }[]) => {
  const none = unlisted ? "nothing for the listed pools; the rest waits for step 1" : "done, nothing to send";
  console.log(`\n${step}: ${calls.length ? `${calls.length} calls, signer ${signer}` : none}`);
  for (const c of calls) console.log(`  ${c.target} ${c.label}`);
};
print("1 kinds and listPool", `governance ${governance}`, govCalls);
if (SEND && govCalls.length) {
  // The kinds first and alone: `listPool` reads the kind when it executes.
  await govern(govCalls.slice(0, wrongSpokes.length), "kinds");
  await govern(govCalls.slice(wrongSpokes.length), "listPool");
  pools = await loadPools();
}

// The rest needs each new market's id. A dry run before step 1 names the steps by pool.
const listed = pools.filter((p) => p.next);
unlisted = pools.length - listed.length;
if (unlisted) console.log(`\n${unlisted} pools are not listed yet: steps 2 to 5 follow for each (2 deployments, 2 roles, 3 Aave calls, 1 activation)`);

// 2. Vault token and LPOracle.
const addresses = new Map<Pool, { token: Address; oracle: Address }>();
for (const p of listed) addresses.set(p, { token: await predict(p.integrationId, "VaultToken", p.nextId!), oracle: await predict(p.integrationId, "LPOracle", p.nextId!) });
const hasCode = async (a: Address) => ((await pub.getCode({ address: a })) ?? "0x") !== "0x";
const deployments: { target: Address; label: string; data: Hex }[] = [];
for (const p of listed) {
  const a = addresses.get(p)!;
  const need = { token: !(await hasCode(a.token)), oracle: !(await hasCode(a.oracle)) };
  if (!need.token && !need.oracle) continue;
  const codes = await initCodes(p, p.nextId!, p.next!);
  if (need.token) deployments.push({ target: factory, label: `VaultToken ${p.name} market ${p.nextId} at ${a.token}`, data: encodeFunctionData({ abi: CREATE3, functionName: "deploy", args: [salt(p.integrationId, "VaultToken", p.nextId!), codes.token] }) });
  if (need.oracle) deployments.push({ target: factory, label: `LPOracle ${p.name} market ${p.nextId} at ${a.oracle}`, data: encodeFunctionData({ abi: CREATE3, functionName: "deploy", args: [salt(p.integrationId, "LPOracle", p.nextId!), codes.oracle] }) });
}
print("2 vault tokens and LPOracles", `deployer ${deployer}`, deployments);
if (SEND) for (const d of deployments) await send(deployer, d.target, d.data, d.label);

// 3. Vault token roles, as AvanaAccess: mint and addValidProxy to the adapter's core role, burn to the burn role.
const selector = (name: "mint" | "burn" | "addValidProxy") => {
  const args = name === "addValidProxy" ? [executor] : [executor, 1n];
  return encodeFunctionData({ abi: VAULT_TOKEN_CALLS, functionName: name, args } as never).slice(0, 10) as Hex;
};
const roleCalls: Call[] = [];
for (const p of listed) {
  const { token } = addresses.get(p)!;
  const adapterRole = 100n * BigInt(p.integrationId) + 2n;
  const burnRole = 100n * BigInt(p.integrationId) + 4n;
  const [mint, proxy, burn, oldMint, oldBurn] = await reads<bigint>([
    [token, "mint"], [token, "addValidProxy"], [token, "burn"], [p.old.vaultToken, "mint"], [p.old.vaultToken, "burn"],
  ].map(([t, s]) => ({ address: manager, abi: MANAGER, functionName: "getTargetFunctionRole", args: [t, selector(s as "mint")] })));
  if (oldMint !== adapterRole || oldBurn !== burnRole) fail(`${p.name}: the old vault token's roles are ${oldMint} and ${oldBurn}, not ${adapterRole} and ${burnRole}`);
  const set = (selectors: Hex[], role: bigint, label: string) =>
    roleCalls.push({ target: manager, label: `${label} ${p.name} market ${p.nextId}`, data: encodeFunctionData({ abi: MANAGER, functionName: "setTargetFunctionRole", args: [token, selectors, role] }) });
  if (mint !== adapterRole || proxy !== adapterRole) set([selector("mint"), selector("addValidProxy")], adapterRole, "mint, addValidProxy role");
  if (burn !== burnRole) set([selector("burn")], burnRole, "burn role");
}
print("3 vault token roles", `controller ${controller} through the executor ${executor}`, roleCalls);
if (SEND) await asExecutor(roleCalls, "vault token roles");

// 4. The Aave side, with the settings the old market's vault token has on the Hub and the Spoke.
const hubConfigurator = getAddress(aave.hubConfigurator);
const spokeConfigurator = getAddress(aave.spokeConfigurator);
const nextAsset = new Map<Address, bigint>();
const aaveCalls: Call[] = [];
for (const p of listed) {
  const { token, oracle } = addresses.get(p)!;
  if (await call<boolean>(p.hub, HUB, "isUnderlyingListed", [token])) continue;
  const oldAsset = await call<bigint>(p.hub, HUB, "getAssetId", [p.old.vaultToken]);
  const asset = await call<{ feeReceiver: Address; liquidityFee: number; irStrategy: Address }>(p.hub, HUB, "getAssetConfig", [oldAsset]);
  const slice = await call<{ addCap: number; drawCap: number; riskPremiumThreshold: number; active: boolean; halted: boolean }>(p.hub, HUB, "getSpokeConfig", [oldAsset, p.spoke]);
  const rates = await call<{ optimalUsageRatio: number; baseDrawnRate: number; rateGrowthBeforeOptimal: number; rateGrowthAfterOptimal: number }>(asset.irStrategy, RATES, "getInterestRateData", [oldAsset]);
  const reserve = await call<{ dynamicConfigKey: number }>(p.spoke, SPOKE, "getReserve", [p.old.reserveId]);
  const config = await call<{ collateralRisk: number; paused: boolean; frozen: boolean; borrowable: boolean; receiveSharesEnabled: boolean }>(p.spoke, SPOKE, "getReserveConfig", [p.old.reserveId]);
  const dynamic = await call<{ collateralFactor: number; maxLiquidationBonus: number; liquidationFee: number }>(p.spoke, SPOKE, "getDynamicReserveConfig", [p.old.reserveId, reserve.dynamicConfigKey]);
  if (slice.drawCap !== 0 || !slice.active || slice.halted || config.paused || config.frozen || config.borrowable || getAddress(asset.feeReceiver) !== treasurySpoke) fail(`${p.name}: the old market's Aave settings changed since listing; check them by hand`);
  const assetId = nextAsset.get(p.hub) ?? (await call<bigint>(p.hub, HUB, "getAssetCount"));
  nextAsset.set(p.hub, assetId + 1n);
  const irData = encodeAbiParameters(parseAbiParameters(["Data d", "struct Data { uint16 a; uint32 b; uint32 c; uint32 d; }"]), [{ a: rates.optimalUsageRatio, b: rates.baseDrawnRate, c: rates.rateGrowthBeforeOptimal, d: rates.rateGrowthAfterOptimal }]);
  aaveCalls.push(
    { target: hubConfigurator, label: `Hub asset ${assetId}: ${p.name} market ${p.nextId}`, data: encodeFunctionData({ abi: CONFIGURATORS, functionName: "addAssetWithDecimals", args: [p.hub, token, p.next!.unitDecimals, asset.feeReceiver, BigInt(asset.liquidityFee), asset.irStrategy, irData] }) },
    { target: hubConfigurator, label: `Spoke ${p.label} on asset ${assetId}, add cap ${slice.addCap}, no draw`, data: encodeFunctionData({ abi: CONFIGURATORS, functionName: "addSpoke", args: [p.hub, p.spoke, assetId, slice] }) },
    { target: spokeConfigurator, label: `reserve on ${p.label}, collateral factor ${p.next!.ltvBps}, max bonus ${dynamic.maxLiquidationBonus}`, data: encodeFunctionData({ abi: CONFIGURATORS, functionName: "addReserve", args: [p.spoke, p.hub, assetId, oracle, config, { ...dynamic, collateralFactor: p.next!.ltvBps }] }) },
  );
}
print("4 Aave listing", `controller ${controller} through the executor ${executor}`, aaveCalls);
if (SEND) await asExecutor(aaveCalls, "Aave listing");

// 5. Activation: each pool's route moves to its new market here.
const activations: Call[] = listed.filter((p) => !p.next!.active).map((p) => ({
  target: stacks.get(p.integrationId)!.risk, label: `activateMarket ${p.nextId} (${p.name}) [${p.next!.bandLower}, ${p.next!.bandUpper}]`,
  data: encodeFunctionData({ abi: RISK, functionName: "activateMarket", args: [p.nextId!, addresses.get(p)!.token, addresses.get(p)!.oracle] }),
}));
print("5 activateMarket", `governance ${governance}`, activations);
if (SEND && activations.length) await govern(activations, "activateMarket");

// ─── Result ───

const done = await loadPools();
const pct = (tick: number, at: number) => `${((1.0001 ** (tick - at) - 1) * 100).toFixed(2)}%`;
console.log("\nCustom range markets");
console.table(done.map((p) => {
  const mid = p.next ? (p.next.bandLower + p.next.bandUpper) / 2 : 0;
  return {
    pool: p.name, kind: KIND_NAME[p.kind], old: String(p.oldId), oldBand: `[${p.old.bandLower}, ${p.old.bandUpper}]`, new: p.nextId === undefined ? "-" : String(p.nextId),
    band: p.next ? `[${p.next.bandLower}, ${p.next.bandUpper}]` : "-", around: p.next ? `${pct(p.next.bandLower, mid)} / +${pct(p.next.bandUpper, mid)}` : "-", active: p.next?.active ?? false,
  };
}));
if (SEND) {
  const pointers = await reads<{ customRange: bigint }>(done.map((p) => ({ address: stacks.get(p.integrationId)!.risk, abi: RISK, functionName: "marketsOf", args: [p.id] })));
  done.forEach((p, i) => pointers[i]!.customRange === p.nextId || fail(`${p.name}: the pool still routes to market ${pointers[i]!.customRange}`));
  console.log(sent === 0 ? "nothing to send: every kind and Custom range is in place" : `${sent} transactions; gas ${[...gasUsed].map(([r, g]) => `${r} ${g}`).join(", ")}`);
}

const manifestOut = arg("write-manifest");
if (manifestOut) {
  if (done.some((p) => !p.next?.active)) fail("--write-manifest: some markets are not active yet");
  const have = new Set((manifest.markets as Json[]).map((m) => `${m.integrationId}:${m.marketId}`));
  const fresh = done.filter((p) => !have.has(`${p.integrationId}:${p.nextId}`));
  // Deployment blocks from the factory's Deployed logs, newest first; a node that limits the range gets smaller ones.
  const blocks = new Map<string, number>();
  const wanted = fresh.flatMap((p) => [p.next!.vaultToken, p.next!.lpOracle].map((a) => a.toLowerCase()));
  const first = BigInt(avana.deployedAtBlock);
  let range = 10_000n;
  for (let to = await pub.getBlockNumber(); to >= first && wanted.some((a) => !blocks.has(a)); ) {
    const from = to - range + 1n > first ? to - range + 1n : first;
    try {
      const logs = await pub.getLogs({ address: factory, event: CREATE3[2], args: { caller: deployer }, fromBlock: from, toBlock: to });
      for (const l of logs) blocks.set(l.args.deployed!.toLowerCase(), Number(l.blockNumber));
      to = from - 1n;
    } catch (e) {
      if (range <= 500n) throw e;
      range /= 2n;
    }
  }
  const contract = async (address: Address, artifact: string) => ({ address: getAddress(address), codeHash: keccak256((await pub.getCode({ address }))!), startBlock: blocks.get(address.toLowerCase()) ?? fail(`${address}: no Deployed log`), artifact });
  const added: Json[] = [];
  for (const p of fresh) {
    const old = (manifest.markets as Json[]).find((m) => m.integrationId === p.integrationId && m.marketId === String(p.oldId))!;
    added.push({
      ...old, marketId: String(p.nextId), bandLower: p.next!.bandLower, bandUpper: p.next!.bandUpper, ltvBps: p.next!.ltvBps, unitDecimals: p.next!.unitDecimals, reserveId: String(p.next!.reserveId),
      vaultToken: await contract(p.next!.vaultToken, old.vaultToken.artifact), lpOracle: await contract(p.next!.lpOracle, old.lpOracle.artifact),
    });
  }
  writeFileSync(manifestOut, `${JSON.stringify({ ...manifest, markets: [...manifest.markets, ...added] }, null, 2)}\n`);
  console.log(`${manifestOut}: ${added.length} markets added, ${manifest.markets.length} kept`);
}
