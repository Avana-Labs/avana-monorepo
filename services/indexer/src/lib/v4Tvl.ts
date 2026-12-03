// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Token amounts held by each listed Uniswap v4 pool, kept the way the Uniswap subgraph keeps `totalValueLocked`: a
// `ModifyLiquidity` adds (or removes) the amounts its liquidity delta is worth over its ticks at the pool's current
// price, rounded as the PoolManager rounds them (up when added, down when removed); a `Swap` adds the swapper's payment
// and takes out what it received; a `Donate` adds its amounts. The current price comes from the pool's `Initialize`
// and each `Swap`. A pool whose liquidity changed before its price was known is incomplete and exports no amounts.
// Pool logs are followed from the PoolManager source's start block (Avana's deployment): a pool with liquidity added
// before that is incomplete for the same reason.

const Q96 = 1n << 96n;
const MAX_UINT256 = (1n << 256n) - 1n;
const MIN_TICK = -887_272;
const MAX_TICK = 887_272;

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

const divUp = (a: bigint, b: bigint) => (a % b === 0n ? a / b : a / b + 1n);
const mulDiv = (a: bigint, b: bigint, d: bigint, up: boolean) => (up ? divUp(a * b, d) : (a * b) / d);

/** SqrtPriceMath.getAmount0Delta for an unsigned liquidity. */
function amount0Delta(sqrtA: bigint, sqrtB: bigint, liquidity: bigint, up: boolean): bigint {
  const [lo, hi] = sqrtA < sqrtB ? [sqrtA, sqrtB] : [sqrtB, sqrtA];
  const n1 = liquidity << 96n;
  const n2 = hi - lo;
  return up ? divUp(mulDiv(n1, n2, hi, true), lo) : mulDiv(n1, n2, hi, false) / lo;
}

/** SqrtPriceMath.getAmount1Delta for an unsigned liquidity. */
function amount1Delta(sqrtA: bigint, sqrtB: bigint, liquidity: bigint, up: boolean): bigint {
  const [lo, hi] = sqrtA < sqrtB ? [sqrtA, sqrtB] : [sqrtB, sqrtA];
  return mulDiv(liquidity, hi - lo, Q96, up);
}

/**
 * The token amounts a liquidity change over [tickLower, tickUpper) moves at `sqrtPriceX96`, signed from the pool's side:
 * positive when liquidity is added (tokens in), negative when removed.
 */
export function liquidityAmounts(sqrtPriceX96: bigint, tickLower: number, tickUpper: number, liquidityDelta: bigint): [bigint, bigint] {
  if (liquidityDelta === 0n) return [0n, 0n];
  const up = liquidityDelta > 0n;
  const liquidity = up ? liquidityDelta : -liquidityDelta;
  const sqrtLower = sqrtPriceAtTick(tickLower);
  const sqrtUpper = sqrtPriceAtTick(tickUpper);
  let a0 = 0n;
  let a1 = 0n;
  if (sqrtPriceX96 <= sqrtLower) a0 = amount0Delta(sqrtLower, sqrtUpper, liquidity, up);
  else if (sqrtPriceX96 < sqrtUpper) {
    a0 = amount0Delta(sqrtPriceX96, sqrtUpper, liquidity, up);
    a1 = amount1Delta(sqrtLower, sqrtPriceX96, liquidity, up);
  } else a1 = amount1Delta(sqrtLower, sqrtUpper, liquidity, up);
  return up ? [a0, a1] : [-a0, -a1];
}

export interface PoolTvl {
  readonly sqrtPriceX96: bigint | null;
  readonly amount0: bigint;
  readonly amount1: bigint;
  /** False once liquidity changed while the price was unknown. */
  readonly complete: boolean;
}

export const EMPTY_TVL: PoolTvl = { sqrtPriceX96: null, amount0: 0n, amount1: 0n, complete: true };

export function tvlModify(t: PoolTvl, tickLower: number, tickUpper: number, liquidityDelta: bigint): PoolTvl {
  if (liquidityDelta === 0n) return t;
  if (t.sqrtPriceX96 === null) return { ...t, complete: false };
  const [d0, d1] = liquidityAmounts(t.sqrtPriceX96, tickLower, tickUpper, liquidityDelta);
  return { ...t, amount0: t.amount0 + d0, amount1: t.amount1 + d1 };
}

/** A swap, with the log's amounts as the PoolManager emits them (the swapper's deltas: negative = paid in). */
export function tvlSwap(t: PoolTvl, amount0: bigint, amount1: bigint, sqrtPriceX96: bigint): PoolTvl {
  return { ...t, amount0: t.amount0 - amount0, amount1: t.amount1 - amount1, sqrtPriceX96 };
}

export function tvlDonate(t: PoolTvl, amount0: bigint, amount1: bigint): PoolTvl {
  return { ...t, amount0: t.amount0 + amount0, amount1: t.amount1 + amount1 };
}

/** The pool series values (`tvl0`, `tvl1`, merged as the last); none while incomplete. */
export function tvlValues(t: PoolTvl): Record<string, string> {
  return t.complete ? { tvl0: t.amount0.toString(10), tvl1: t.amount1.toString(10) } : {};
}
