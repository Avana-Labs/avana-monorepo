// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// What the activity tool acts on, read from the release manifest (packages/protocol/src/manifest) and the chain: the
// routers, every Lend Spoke reserve, every listed market with its integration's contracts, the LoopHook pools (a
// Uniswap v4 market whose hook names a LoopExecutor), the Umbrella stake tokens, and a USD price for every token
// (each Spoke's AaveOracle, and the pools' own prices for a token no Spoke lists).

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type Address, type Hex, encodeAbiParameters, keccak256, parseAbi, zeroAddress } from "viem";
import { ABI_HASH } from "@avana/protocol/abis";
import { type ManifestIntegration, type ServiceManifest, loadManifest } from "@avana/services-common";
import type { Chain } from "./chain.ts";

export const ERC20 = parseAbi([
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address account) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function MINTER() view returns (address)",
  "function mint(address to, uint256 amount)",
]);
const SPOKE = parseAbi([
  "function ORACLE() view returns (address)",
  "function getReserveCount() view returns (uint256)",
  "function getReserve(uint256 reserveId) view returns ((address underlying, address hub, uint16 assetId, uint8 decimals, uint24 collateralRisk, uint8 flags, uint32 dynamicConfigKey))",
  "function getReserveConfig(uint256 reserveId) view returns ((uint24 collateralRisk, bool paused, bool frozen, bool borrowable, bool receiveSharesEnabled))",
]);
const ORACLE = parseAbi(["function getReservePrice(uint256 reserveId) view returns (uint256)"]);
const V4_VAULT = parseAbi([
  "function poolKey(bytes32 poolId) view returns ((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks))",
  "function POSITION_MANAGER() view returns (address)",
]);
const LOOP_HOOK = parseAbi(["function EXECUTOR() view returns (address)"]);
const LOOP_EXECUTOR = parseAbi(["function ROUTER() view returns (address)"]);
const EXTSLOAD = parseAbi(["function extsload(bytes32 slot) view returns (bytes32)"]);
const STAKE_TOKEN = parseAbi(["function asset() view returns (address)"]);

export interface PoolKey {
  readonly currency0: Address;
  readonly currency1: Address;
  readonly fee: number;
  readonly tickSpacing: number;
  readonly hooks: Address;
}

export interface LendReserve {
  readonly spoke: Address;
  readonly reserveId: bigint;
  readonly underlying: Address;
}

export interface Market {
  readonly name: string;
  readonly kind: string;
  readonly marketId: bigint;
  readonly integration: ManifestIntegration;
  readonly spoke: Address;
  readonly pool: Hex;
  readonly tokens: readonly [Address, Address];
  readonly bandLower: number;
  readonly bandUpper: number;
  readonly ltvBps: number;
  /** The debt reserve borrowed: GHO when the Spoke lists it, else the first. */
  readonly debt: { readonly reserveId: bigint; readonly asset: Address } | null;
  /** Uniswap v4 only: the pool key the LPVault registered. */
  readonly v4Key: PoolKey | null;
}

export interface LoopPool {
  readonly name: string;
  readonly poolId: Hex;
  readonly key: PoolKey;
  readonly executor: Address;
  /** The Universal Router the LoopExecutor swaps through; the swaps use it too. */
  readonly universalRouter: Address;
  /** Both pool tokens are dollar-pegged or the pair is correlated: traded around the peg, not an oracle price. */
  readonly stable: boolean;
}

export interface Token {
  readonly address: Address;
  readonly symbol: string;
  readonly decimals: number;
  /** USD price with 8 decimals; 0n when unknown. */
  usd8: bigint;
}

export interface Deployment {
  readonly manifest: ServiceManifest;
  readonly deployer: Address;
  readonly actionRouter: Address;
  readonly borrowRouter: Address;
  readonly permit2: Address;
  readonly poolManager: Address | null;
  readonly lendReserves: readonly LendReserve[];
  readonly markets: readonly Market[];
  readonly loopPools: readonly LoopPool[];
  readonly stakeTokens: readonly Address[];
  readonly tokens: Map<string, Token>;
}

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const Q96 = 2 ** 96;

/** Uniswap v4 `StateLibrary`: the pools mapping's slot and the offset of a pool's active liquidity. */
const POOLS_SLOT = 6n;
const LIQUIDITY_OFFSET = 3n;

function poolStateSlot(poolId: Hex): bigint {
  return BigInt(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [poolId, POOLS_SLOT])));
}

/** A Uniswap v4 pool's sqrtPriceX96 and active liquidity, read from the PoolManager's storage. */
export async function v4PoolState(chain: Chain, poolManager: Address, poolId: Hex): Promise<{ sqrtPriceX96: bigint; liquidity: bigint }> {
  const slot = poolStateSlot(poolId);
  const toHex32 = (n: bigint) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
  const [s0, liq] = await Promise.all([
    chain.read<Hex>(poolManager, EXTSLOAD, "extsload", [toHex32(slot)]),
    chain.read<Hex>(poolManager, EXTSLOAD, "extsload", [toHex32(slot + LIQUIDITY_OFFSET)]),
  ]);
  return { sqrtPriceX96: BigInt(s0) & ((1n << 160n) - 1n), liquidity: BigInt(liq) & ((1n << 128n) - 1n) };
}

/** A Uniswap v3 or Slipstream pool's sqrtPriceX96: the first word of `slot0()`, whose tuples differ. */
async function v3SqrtPrice(chain: Chain, pool: Address): Promise<bigint> {
  const { data } = await chain.client.call({ to: pool, data: "0x3850c7bd" });
  if (!data || data.length < 66) throw new Error(`no slot0 at ${pool}`);
  return BigInt(data.slice(0, 66));
}

/** The pool's price as raw token1 per raw token0, or null for an integration without one here (Uniswap v2). */
export async function poolPrice(chain: Chain, d: Pick<Deployment, "poolManager">, m: Market): Promise<number | null> {
  let sqrtP: bigint;
  if (m.integration.kind === "uniswap-v4") {
    if (!d.poolManager) return null;
    sqrtP = (await v4PoolState(chain, d.poolManager, m.pool)).sqrtPriceX96;
  } else if (m.integration.kind === "uniswap-v3" || m.integration.kind === "slipstream") {
    sqrtP = await v3SqrtPrice(chain, `0x${m.pool.slice(-40)}` as Address);
  } else return null;
  const s = Number(sqrtP) / Q96;
  return s * s;
}

async function tokenInfo(chain: Chain, address: Address): Promise<Token> {
  if (eq(address, zeroAddress)) return { address, symbol: "ETH", decimals: 18, usd8: 0n };
  const [symbol, decimals] = await Promise.all([
    chain.read<string>(address, ERC20, "symbol").catch(() => address.slice(0, 8)),
    chain.read<number>(address, ERC20, "decimals"),
  ]);
  return { address, symbol, decimals: Number(decimals), usd8: 0n };
}

/** A sidecar file beside the manifest, when present. */
function sidecar(manifestPath: string, name: string): unknown {
  const path = join(dirname(manifestPath), name);
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : undefined;
}

export async function loadDeployment(chain: Chain, manifestPath: string, stakeTokens: readonly string[] | null): Promise<Deployment> {
  const manifest = loadManifest(manifestPath, ABI_HASH);
  if (manifest.chainId !== chain.chainId) throw new Error(`the manifest is chain ${manifest.chainId}, the RPC is chain ${chain.chainId}`);
  const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as { deployer: Address; routers?: { actionRouter: { address: Address } | Address; borrowRouter: { address: Address } | Address; permit2: { address: Address } | Address } };
  if (!raw.routers) throw new Error("the manifest names no routers: the activity tool acts through the AvanaActionRouter and AvanaBorrowRouter only");
  const addr = (x: { address: Address } | Address) => (typeof x === "string" ? x : x.address);
  const tokens = new Map<string, Token>();
  const token = async (a: Address) => {
    const k = a.toLowerCase();
    if (!tokens.has(k)) tokens.set(k, await tokenInfo(chain, a));
    return tokens.get(k)!;
  };

  // Every Spoke's reserves: the Lend reserves to act on, and every listed token's oracle price.
  const lendReserves: LendReserve[] = [];
  const lendSpokes = new Set(manifest.aave.lendSpokes.map((s) => s.address.toLowerCase()));
  const spokes = new Map([...manifest.aave.lendSpokes, ...manifest.aave.borrowSpokes].map((s) => [s.address.toLowerCase(), s.address]));
  for (const spoke of spokes.values()) {
    const [oracle, count] = await Promise.all([chain.read<Address>(spoke, SPOKE, "ORACLE"), chain.read<bigint>(spoke, SPOKE, "getReserveCount")]);
    for (let id = 0n; id < count; id++) {
      const r = await chain.read<{ underlying: Address }>(spoke, SPOKE, "getReserve", [id]);
      const t = await token(r.underlying);
      if (t.usd8 === 0n) t.usd8 = await chain.read<bigint>(oracle, ORACLE, "getReservePrice", [id]).catch(() => 0n);
      if (!lendSpokes.has(spoke.toLowerCase())) continue;
      const cfg = await chain.read<{ paused: boolean; frozen: boolean }>(spoke, SPOKE, "getReserveConfig", [id]);
      if (!cfg.paused && !cfg.frozen) lendReserves.push({ spoke, reserveId: id, underlying: r.underlying });
    }
  }

  const poolManager = manifest.uniswapV4?.poolManager.address ?? null;
  const markets: Market[] = [];
  for (const m of manifest.markets) {
    const integration = manifest.avana.integrations.find((x) => x.integrationId === Number(m.integrationId));
    if (!integration) throw new Error(`market ${m.name} names integration ${m.integrationId}, which the manifest does not list`);
    const debts = manifest.debtReserves.filter((r) => eq(r.spoke, m.spoke));
    const d = debts.find((r) => r.isGho) ?? debts[0];
    const v4Key = integration.kind === "uniswap-v4" ? await chain.read<PoolKey>(integration.lpVault.address, V4_VAULT, "poolKey", [m.pool]) : null;
    await Promise.all(m.tokens.map(token));
    if (v4Key) await token(v4Key.currency0);
    markets.push({
      name: m.name,
      kind: m.kind,
      marketId: BigInt(m.marketId),
      integration,
      spoke: m.spoke,
      pool: m.pool,
      tokens: v4Key ? [v4Key.currency0, v4Key.currency1] : m.tokens,
      bandLower: m.bandLower,
      bandUpper: m.bandUpper,
      ltvBps: m.ltvBps,
      debt: d ? { reserveId: BigInt(d.debtReserveId), asset: d.asset } : null,
      v4Key,
    });
  }

  // A token no Spoke prices (a pool-only token, native ETH) takes its price from a pool with a priced token.
  for (let pass = 0; pass < 3; pass++) {
    for (const m of markets) {
      const [t0, t1] = [tokens.get(m.tokens[0].toLowerCase())!, tokens.get(m.tokens[1].toLowerCase())!];
      if ((t0.usd8 === 0n) === (t1.usd8 === 0n)) continue;
      const p = await poolPrice(chain, { poolManager }, m).catch(() => null);
      if (!p) continue;
      const scale = p * 10 ** (t0.decimals - t1.decimals); // whole token1 per whole token0
      if (t0.usd8 === 0n) t0.usd8 = BigInt(Math.round(Number(t1.usd8) * scale));
      else t1.usd8 = BigInt(Math.round(Number(t0.usd8) / scale));
    }
  }

  // LoopHook pools: a v4 market whose hook answers EXECUTOR(), and that executor's Universal Router.
  const loopPools: LoopPool[] = [];
  for (const m of markets) {
    if (!m.v4Key || eq(m.v4Key.hooks, zeroAddress) || loopPools.some((p) => eq(p.poolId, m.pool))) continue;
    const executor = await chain.read<Address>(m.v4Key.hooks, LOOP_HOOK, "EXECUTOR").catch(() => null);
    if (!executor) continue;
    const universalRouter = await chain.read<Address>(executor, LOOP_EXECUTOR, "ROUTER");
    const [t0, t1] = [tokens.get(m.v4Key.currency0.toLowerCase())!, tokens.get(m.v4Key.currency1.toLowerCase())!];
    const ratio = t0.usd8 && t1.usd8 ? Number(t0.usd8) / Number(t1.usd8) : 0;
    loopPools.push({ name: m.name.replace(/^univ4-loop-/, ""), poolId: m.pool, key: m.v4Key, executor, universalRouter, stable: ratio > 0.97 && ratio < 1.03 });
  }

  // Umbrella stake tokens: the configured list, else umbrella.json beside the manifest (the deploy step's output).
  let stakes = stakeTokens;
  if (!stakes) {
    const file = sidecar(manifestPath, "umbrella.json") as { stakeToken?: Address }[] | undefined;
    stakes = [...new Set((file ?? []).map((u) => u.stakeToken).filter((s): s is Address => Boolean(s)))];
  }
  for (const s of stakes) {
    const asset = await chain.read<Address>(s as Address, STAKE_TOKEN, "asset");
    const inner = await chain.read<Address>(asset, STAKE_TOKEN, "asset").catch(() => asset);
    await token(inner);
  }

  return {
    manifest,
    deployer: raw.deployer,
    actionRouter: addr(raw.routers.actionRouter),
    borrowRouter: addr(raw.routers.borrowRouter),
    permit2: addr(raw.routers.permit2),
    poolManager,
    lendReserves,
    markets,
    loopPools,
    stakeTokens: stakes as Address[],
    tokens,
  };
}

/** The raw amount of `token` worth `usd` dollars; 0n when it has no price. */
export function amountForUsd(t: Token, usd: number): bigint {
  if (t.usd8 === 0n) return 0n;
  return (BigInt(Math.round(usd * 100)) * 1_000_000n * 10n ** BigInt(t.decimals)) / t.usd8;
}

export { V4_VAULT };
