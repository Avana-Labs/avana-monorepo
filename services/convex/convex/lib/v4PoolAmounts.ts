// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Token amounts a Uniswap v4 pool's liquidity is worth at its current price, read from the PoolManager's storage
// (`extsload`) at one block: the pool's slot0 and active liquidity, its initialized ticks from the tick bitmap, and
// each tick's liquidityNet. Between two initialized ticks the liquidity is constant: a segment above the price holds
// only token0, one below only token1, the one holding the price both, each rounded down as SqrtPriceMath rounds.
// Fees not yet collected are not counted. The math is a copy of the indexer's (services/indexer/src/lib/v4Tvl.ts).

import { type Hex, type PublicClient, encodeAbiParameters, keccak256, numberToHex, parseAbi } from "viem";
import { MULTICALL3_ADDRESS } from "@avana/services-common/chains";

const Q96 = 1n << 96n;
const MAX_UINT256 = (1n << 256n) - 1n;
const MASK_128 = (1n << 128n) - 1n;
const MASK_160 = (1n << 160n) - 1n;
export const MIN_TICK = -887_272;
export const MAX_TICK = 887_272;

/** Uniswap's TickMath.getSqrtPriceAtTick (Q64.96), bit for bit. */
export function sqrtPriceAtTick(tick: number): bigint {
  if (!Number.isInteger(tick) || tick < MIN_TICK || tick > MAX_TICK) throw new Error(`tick ${tick} out of range`);
  const abs = BigInt(Math.abs(tick));
  let ratio = (abs & 0x1n) !== 0n ? 0xfffcb933bd6fad37aa2d162d1a594001n : 0x100000000000000000000000000000000n;
  const steps: readonly [bigint, bigint][] = [
    [0x2n, 0xfff97272373d413259a46990580e213an],
    [0x4n, 0xfff2e50f5f656932ef12357cf3c7fdccn],
    [0x8n, 0xffe5caca7e10e4e61c3624eaa0941cd0n],
    [0x10n, 0xffcb9843d60f6159c9db58835c926644n],
    [0x20n, 0xff973b41fa98c081472e6896dfb254c0n],
    [0x40n, 0xff2ea16466c96a3843ec78b326b52861n],
    [0x80n, 0xfe5dee046a99a2a811c461f1969c3053n],
    [0x100n, 0xfcbe86c7900a88aedcffc83b479aa3a4n],
    [0x200n, 0xf987a7253ac413176f2b074cf7815e54n],
    [0x400n, 0xf3392b0822b70005940c7a398e4b70f3n],
    [0x800n, 0xe7159475a2c29b7443b29c7fa6e889d9n],
    [0x1000n, 0xd097f3bdfd2022b8845ad8f792aa5825n],
    [0x2000n, 0xa9f746462d870fdf8a65dc1f90e061e5n],
    [0x4000n, 0x70d869a156d2a1b890bb3df62baf32f7n],
    [0x8000n, 0x31be135f97d08fd981231505542fcfa6n],
    [0x10000n, 0x9aa508b5b7a84e1c677de54f3e99bc9n],
    [0x20000n, 0x5d6af8dedb81196699c329225ee604n],
    [0x40000n, 0x2216e584f5fa1ea926041bedfe98n],
    [0x80000n, 0x48a170391f7dc42444e8fa2n],
  ];
  for (const [bit, mul] of steps) if ((abs & bit) !== 0n) ratio = (ratio * mul) >> 128n;
  if (tick > 0) ratio = MAX_UINT256 / ratio;
  return (ratio >> 32n) + (ratio % (1n << 32n) === 0n ? 0n : 1n);
}

/** SqrtPriceMath.getAmount0Delta rounded down, `lo < hi`. */
function amount0Down(lo: bigint, hi: bigint, liquidity: bigint): bigint {
  return ((liquidity << 96n) * (hi - lo)) / hi / lo;
}

/** SqrtPriceMath.getAmount1Delta rounded down, `lo < hi`. */
function amount1Down(lo: bigint, hi: bigint, liquidity: bigint): bigint {
  return (liquidity * (hi - lo)) / Q96;
}

/** What `liquidity` over [sqrtLower, sqrtUpper) holds at `sqrtPriceX96`: token0 above the price, token1 below. */
export function segmentAmounts(sqrtPriceX96: bigint, sqrtLower: bigint, sqrtUpper: bigint, liquidity: bigint): [bigint, bigint] {
  if (liquidity === 0n || sqrtLower >= sqrtUpper) return [0n, 0n];
  if (sqrtPriceX96 <= sqrtLower) return [amount0Down(sqrtLower, sqrtUpper, liquidity), 0n];
  if (sqrtPriceX96 >= sqrtUpper) return [0n, amount1Down(sqrtLower, sqrtUpper, liquidity)];
  return [amount0Down(sqrtPriceX96, sqrtUpper, liquidity), amount1Down(sqrtLower, sqrtPriceX96, liquidity)];
}

export interface InitializedTick {
  readonly tick: number;
  readonly liquidityNet: bigint;
}

/**
 * The amounts the pool's liquidity holds, summed over the segments between its initialized ticks. Null when the ticks
 * do not add up to the pool's state: the liquidity goes negative, does not return to zero above the last tick, or
 * differs from the pool's active liquidity at its current tick. That is how a tick missed by a bounded read shows.
 */
export function heldAmountsOfTicks(sqrtPriceX96: bigint, currentTick: number, activeLiquidity: bigint, ticks: readonly InitializedTick[]): [bigint, bigint] | null {
  const sorted = [...ticks].sort((a, b) => a.tick - b.tick);
  let liquidity = 0n;
  let active = 0n;
  let amount0 = 0n;
  let amount1 = 0n;
  for (let i = 0; i < sorted.length; i++) {
    const t = sorted[i]!;
    liquidity += t.liquidityNet;
    if (liquidity < 0n) return null;
    if (t.tick <= currentTick) active = liquidity;
    const next = sorted[i + 1];
    if (next && liquidity > 0n) {
      const [a0, a1] = segmentAmounts(sqrtPriceX96, sqrtPriceAtTick(t.tick), sqrtPriceAtTick(next.tick), liquidity);
      amount0 += a0;
      amount1 += a1;
    }
  }
  if (liquidity !== 0n || active !== activeLiquidity) return null;
  return [amount0, amount1];
}

/** TickBitmap's compressed tick: rounded toward negative infinity. */
const compress = (tick: number, spacing: number) => Math.floor(tick / spacing);

/**
 * The tick bitmap words to read, at most `cap`: every word a position can use when they fit; else the two end words
 * (where full-range positions sit) and a window of words centred on the current tick's word.
 */
export function bitmapWords(tickSpacing: number, currentTick: number, cap: number): number[] {
  const lo = compress(Math.trunc(MIN_TICK / tickSpacing) * tickSpacing, tickSpacing) >> 8;
  const hi = compress(Math.trunc(MAX_TICK / tickSpacing) * tickSpacing, tickSpacing) >> 8;
  const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
  if (hi - lo + 1 <= cap) return range(lo, hi);
  const inner = cap - 2;
  const mid = compress(currentTick, tickSpacing) >> 8;
  const to = Math.min(hi - 1, Math.max(lo + 1, mid - Math.floor(inner / 2)) + inner - 1);
  const from = Math.max(lo + 1, to - inner + 1);
  return [lo, ...range(from, to), hi];
}

/** The ticks a bitmap word marks initialized. */
export function ticksOfWord(word: number, bits: bigint, tickSpacing: number): number[] {
  const out: number[] = [];
  for (let b = 0; bits >> BigInt(b) !== 0n && b < 256; b++) if (((bits >> BigInt(b)) & 1n) === 1n) out.push((word * 256 + b) * tickSpacing);
  return out;
}

/** slot0's price (low 160 bits) and tick (the 24-bit two's-complement field above it). */
export function decodeSlot0(word: bigint): { sqrtPriceX96: bigint; tick: number } {
  const raw = Number((word >> 160n) & 0xffffffn);
  return { sqrtPriceX96: word & MASK_160, tick: raw >= 0x800000 ? raw - 0x1000000 : raw };
}

/** A tick's liquidityNet: the signed high 128 bits of its first word. */
export function decodeLiquidityNet(word: bigint): bigint {
  const high = (word >> 128n) & MASK_128;
  return high >= 1n << 127n ? high - (1n << 128n) : high;
}

/** StateLibrary's storage layout: the pools mapping's slot and the offsets inside a pool's state. */
const POOLS_SLOT = 6n;
const LIQUIDITY_OFFSET = 3n;
const TICKS_OFFSET = 4n;
const TICK_BITMAP_OFFSET = 5n;

const hex32 = (n: bigint): Hex => numberToHex(n & MAX_UINT256, { size: 32 });

export function poolStateSlot(poolId: string): bigint {
  return BigInt(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [poolId as Hex, POOLS_SLOT])));
}

const mappingSlot = (key: number, mapping: bigint) => BigInt(keccak256(encodeAbiParameters([{ type: "int256" }, { type: "bytes32" }], [BigInt(key), hex32(mapping)])));

export const liquiditySlot = (state: bigint) => (state + LIQUIDITY_OFFSET) & MAX_UINT256;
export const bitmapSlot = (state: bigint, word: number) => mappingSlot(word, state + TICK_BITMAP_OFFSET);
export const tickSlot = (state: bigint, tick: number) => mappingSlot(tick, state + TICKS_OFFSET);

/** Bitmap words read per pool: all of them fit at tick spacings of 7 and up (694 at 10); below 7 a window is read. */
export const MAX_BITMAP_WORDS = 1_024;
/** Initialized ticks read per pool; a pool with more is skipped. */
export const MAX_TICKS = 1_024;
/** Slots per `extsload` call: about 1.2M gas and 16 KB of calldata each. */
const SLOTS_PER_CALL = 512;
/** Calldata bytes per multicall eth_call, as the sampler's (lib/rpc.ts `MULTICALL_BATCH_BYTES`): each full `extsload` call goes alone. */
const MULTICALL_BATCH_BYTES = 8_192;

const vaultAbi = parseAbi([
  "function POOL_MANAGER() view returns (address)",
  "function poolKey(bytes32 poolId) view returns ((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks))",
]);
const extsloadAbi = parseAbi(["function extsload(bytes32[] slots) view returns (bytes32[])"]);

type Read = { status: string; result?: unknown };

/** Storage words read from each PoolManager, `SLOTS_PER_CALL` per call; null for a read with a failed call. */
async function extsloadMany(client: PublicClient, blockNumber: bigint, reads: readonly { manager: string; slots: readonly bigint[] }[]): Promise<(bigint[] | null)[]> {
  const calls = reads.flatMap((r, read) =>
    Array.from({ length: Math.ceil(r.slots.length / SLOTS_PER_CALL) }, (_, k) => ({ read, manager: r.manager, slots: r.slots.slice(k * SLOTS_PER_CALL, (k + 1) * SLOTS_PER_CALL) })),
  );
  const out: (bigint[] | null)[] = reads.map(() => []);
  if (calls.length === 0) return out;
  const results = (await client.multicall({
    contracts: calls.map((c) => ({ address: c.manager as Hex, abi: extsloadAbi, functionName: "extsload", args: [c.slots.map(hex32)] })) as never,
    allowFailure: true,
    blockNumber,
    multicallAddress: MULTICALL3_ADDRESS,
    batchSize: MULTICALL_BATCH_BYTES,
  })) as unknown as Read[];
  calls.forEach((c, k) => {
    const r = results[k];
    const words = r?.status === "success" && Array.isArray(r.result) ? (r.result as string[]) : null;
    const into = out[c.read];
    if (!into) return;
    if (!words || words.length !== c.slots.length) out[c.read] = null;
    else into.push(...words.map((w) => BigInt(w)));
  });
  return out;
}

export interface V4PoolRef {
  /** The pool id (bytes32), as the market stores it. */
  readonly poolId: string;
  /** The LPVault that registered the pool: it names the PoolManager and the pool's tick spacing. */
  readonly lpVault: string;
}

/**
 * The amounts each pool's liquidity holds at `blockNumber`, by pool id. A pool is left out when a read fails, it is
 * not initialized, it has more than `MAX_TICKS` initialized ticks, or its ticks do not add up to its active liquidity.
 */
export async function readV4PoolAmounts(client: PublicClient, blockNumber: bigint, pools: readonly V4PoolRef[]): Promise<Map<string, [bigint, bigint]>> {
  const found = new Map<string, [bigint, bigint]>();
  if (pools.length === 0) return found;
  const multicall = async (contracts: readonly unknown[]) =>
    (await client.multicall({ contracts: contracts as never, allowFailure: true, blockNumber, multicallAddress: MULTICALL3_ADDRESS, batchSize: MULTICALL_BATCH_BYTES })) as unknown as Read[];

  // The PoolManager of each LPVault and each pool's tick spacing.
  const vaults = [...new Set(pools.map((p) => p.lpVault.toLowerCase()))];
  const keys = await multicall([
    ...vaults.map((v) => ({ address: v, abi: vaultAbi, functionName: "POOL_MANAGER" })),
    ...pools.map((p) => ({ address: p.lpVault, abi: vaultAbi, functionName: "poolKey", args: [p.poolId] })),
  ]);
  const managers = new Map(vaults.map((v, i) => [v, keys[i]?.status === "success" ? String(keys[i]!.result).toLowerCase() : null]));
  const known = pools.flatMap((p, i) => {
    const manager = managers.get(p.lpVault.toLowerCase());
    const key = keys[vaults.length + i];
    const tickSpacing = key?.status === "success" ? Number((key.result as { tickSpacing: number }).tickSpacing) : 0;
    return manager && Number.isInteger(tickSpacing) && tickSpacing > 0 ? [{ poolId: p.poolId.toLowerCase(), manager, tickSpacing, state: poolStateSlot(p.poolId) }] : [];
  });

  // Each pool's slot0 and active liquidity.
  const heads = await extsloadMany(client, blockNumber, known.map((p) => ({ manager: p.manager, slots: [p.state, liquiditySlot(p.state)] })));
  const live = known.flatMap((p, i) => {
    const words = heads[i];
    if (!words || words.length !== 2) return [];
    const { sqrtPriceX96, tick } = decodeSlot0(words[0]!);
    return sqrtPriceX96 === 0n ? [] : [{ ...p, sqrtPriceX96, tick, liquidity: words[1]! & MASK_128, words: bitmapWords(p.tickSpacing, tick, MAX_BITMAP_WORDS) }];
  });

  // The initialized ticks, from the bitmap words.
  const bitmaps = await extsloadMany(client, blockNumber, live.map((p) => ({ manager: p.manager, slots: p.words.map((w) => bitmapSlot(p.state, w)) })));
  const marked = live.flatMap((p, i) => {
    const bits = bitmaps[i];
    if (!bits) return [];
    const ticks = p.words.flatMap((w, k) => (bits[k] ? ticksOfWord(w, bits[k]!, p.tickSpacing) : []));
    if (ticks.length > MAX_TICKS) {
      console.error(`v4 pool ${p.poolId}: ${ticks.length} initialized ticks, over ${MAX_TICKS}; not sampled`);
      return [];
    }
    return [{ ...p, ticks }];
  });

  // Each tick's liquidityNet, then the amounts.
  const infos = await extsloadMany(client, blockNumber, marked.map((p) => ({ manager: p.manager, slots: p.ticks.map((t) => tickSlot(p.state, t)) })));
  marked.forEach((p, i) => {
    const words = infos[i];
    if (!words) return;
    let amounts: [bigint, bigint] | null = null;
    try {
      amounts = heldAmountsOfTicks(p.sqrtPriceX96, p.tick, p.liquidity, p.ticks.map((tick, k) => ({ tick, liquidityNet: decodeLiquidityNet(words[k]!) })));
    } catch {
      // A tick outside TickMath's range: the words read are not this pool's.
    }
    if (amounts) found.set(p.poolId, amounts);
    else console.error(`v4 pool ${p.poolId}: ticks read do not add up to its liquidity; not sampled`);
  });
  return found;
}
