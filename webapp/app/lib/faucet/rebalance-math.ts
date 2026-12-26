import "server-only"

/**
 * The swap that brings a pool's price back to its tokens' USD feeds. Prices are token1 per token0 in raw units, as
 * √price in Q64.96 (Uniswap's sqrtPriceX96), so v2 reserves, v3 slot0 and v4 slot0 all compare the same way.
 */

export const Q96 = 2n ** 96n
const PIPS = 1_000_000n
const BPS = 10_000n

/** ⌊√n⌋ of a bigint (Newton). */
export function sqrtBig(n: bigint): bigint {
  if (n < 0n) throw new Error("no square root of a negative number")
  if (n < 2n) return n
  let x = n
  let y = (x + 1n) / 2n
  while (y < x) {
    x = y
    y = (x + n / x) / 2n
  }
  return x
}

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b

/** A USD feed's answer and its decimals (Chainlink's latestRoundData and decimals). */
export interface FeedPrice {
  readonly answer: bigint
  readonly decimals: number
}

/** √(token1 per token0) in Q64.96 at the two feeds: what the pool's price should be. */
export function feedSqrtPriceX96(feed0: FeedPrice, feed1: FeedPrice, decimals0: number, decimals1: number): bigint {
  if (feed0.answer <= 0n || feed1.answer <= 0n) throw new Error("a feed has no price")
  const num = feed0.answer * 10n ** BigInt(feed1.decimals + decimals1)
  const den = feed1.answer * 10n ** BigInt(feed0.decimals + decimals0)
  return sqrtBig((num << 192n) / den)
}

/** √(reserve1 / reserve0) in Q64.96: a v2 pair's price. */
export function v2SqrtPriceX96(reserve0: bigint, reserve1: bigint): bigint {
  if (reserve0 <= 0n || reserve1 <= 0n) throw new Error("the pair has no reserves")
  return sqrtBig((reserve1 << 192n) / reserve0)
}

/** How far the pool's price is from the target, in basis points of the target: below it is negative. */
export function priceGapBps(sqrtPrice: bigint, sqrtTarget: bigint): number {
  const scale = 10n ** 12n
  const ratio = Number((sqrtPrice * sqrtPrice * scale) / (sqrtTarget * sqrtTarget)) / Number(scale)
  return (ratio - 1) * 10_000
}

/** The human price (token1 per token0, whole tokens) of a √price in Q64.96. */
export function priceOf(sqrtPrice: bigint, decimals0: number, decimals1: number): number {
  const raw = Number((sqrtPrice * sqrtPrice * 10n ** 18n) >> 192n) / 1e18
  return raw * 10 ** (decimals0 - decimals1)
}

/** An exact-input swap: token0 in when `zeroForOne`, and the √price it ends at. */
export interface PoolSwap {
  readonly zeroForOne: boolean
  readonly amountIn: bigint
  readonly amountOut: bigint
  readonly sqrtAfter: bigint
}

/** A v2 pair's output for an exact input (UniswapV2Library.getAmountOut, `feeBps` of the input kept by the pair). */
export function v2AmountOut(amountIn: bigint, reserveIn: bigint, reserveOut: bigint, feeBps = 30): bigint {
  const withFee = amountIn * (BPS - BigInt(feeBps))
  return (withFee * reserveOut) / (reserveIn * BPS + withFee)
}

/** A v2 pair after an exact-input swap. */
export function v2SwapExactIn(reserve0: bigint, reserve1: bigint, zeroForOne: boolean, amountIn: bigint, feeBps = 30): PoolSwap {
  const amountOut = zeroForOne ? v2AmountOut(amountIn, reserve0, reserve1, feeBps) : v2AmountOut(amountIn, reserve1, reserve0, feeBps)
  const after = zeroForOne ? v2SqrtPriceX96(reserve0 + amountIn, reserve1 - amountOut) : v2SqrtPriceX96(reserve0 - amountOut, reserve1 + amountIn)
  return { zeroForOne, amountIn, amountOut, sqrtAfter: after }
}

/**
 * The exact-input swap that takes a v2 pair to the target √price: the reserves at that price with the same product
 * (r0' = √k / √P, r1' = √k · √P), and the input that adds the difference with the pair's fee on top.
 */
export function v2SwapToPrice(reserve0: bigint, reserve1: bigint, sqrtTarget: bigint, feeBps = 30): PoolSwap {
  const rootK = sqrtBig(reserve0 * reserve1)
  const target0 = (rootK * Q96) / sqrtTarget
  const target1 = (rootK * sqrtTarget) / Q96
  const zeroForOne = target0 > reserve0
  const net = zeroForOne ? target0 - reserve0 : target1 - reserve1
  if (net <= 0n) return { zeroForOne, amountIn: 0n, amountOut: 0n, sqrtAfter: v2SqrtPriceX96(reserve0, reserve1) }
  const amountIn = ceilDiv(net * BPS, BPS - BigInt(feeBps))
  return v2SwapExactIn(reserve0, reserve1, zeroForOne, amountIn, feeBps)
}

/**
 * A concentrated-liquidity pool (Uniswap v3 or v4) after an exact-input swap, with its active liquidity `liquidity`
 * holding over the whole move (SqrtPriceMath: token1 in moves √P up by Δ/L; token0 in moves 1/√P up by Δ/L).
 * `feePips`: the pool's fee in millionths of the input.
 */
export function clSwapExactIn(sqrtPrice: bigint, liquidity: bigint, feePips: number, zeroForOne: boolean, amountIn: bigint): PoolSwap {
  if (liquidity <= 0n) throw new Error("the pool has no liquidity at its price")
  const net = (amountIn * (PIPS - BigInt(feePips))) / PIPS
  if (zeroForOne) {
    const sqrtAfter = (liquidity * Q96 * sqrtPrice) / (liquidity * Q96 + net * sqrtPrice)
    return { zeroForOne, amountIn, amountOut: (liquidity * (sqrtPrice - sqrtAfter)) / Q96, sqrtAfter }
  }
  const sqrtAfter = sqrtPrice + (net * Q96) / liquidity
  return { zeroForOne, amountIn, amountOut: (liquidity * (sqrtAfter - sqrtPrice) * Q96) / sqrtPrice / sqrtAfter, sqrtAfter }
}

/** The exact-input swap that takes a concentrated-liquidity pool from `sqrtPrice` to `sqrtTarget` at its active liquidity. */
export function clSwapToPrice(sqrtPrice: bigint, sqrtTarget: bigint, liquidity: bigint, feePips: number): PoolSwap {
  if (liquidity <= 0n) throw new Error("the pool has no liquidity at its price")
  const zeroForOne = sqrtTarget < sqrtPrice
  const net = zeroForOne
    ? ceilDiv(ceilDiv(liquidity * Q96 * (sqrtPrice - sqrtTarget), sqrtPrice), sqrtTarget)
    : ceilDiv(liquidity * (sqrtTarget - sqrtPrice), Q96)
  if (net === 0n) return { zeroForOne, amountIn: 0n, amountOut: 0n, sqrtAfter: sqrtPrice }
  const amountIn = ceilDiv(net * PIPS, PIPS - BigInt(feePips))
  return clSwapExactIn(sqrtPrice, liquidity, feePips, zeroForOne, amountIn)
}

/** The input cut down to `maxUsd` when it is worth more (`usdPerUnit` of one raw unit), and to what the wallet holds. */
export function cappedInput(amountIn: bigint, usdPerUnit: number, maxUsd: number, held: bigint): bigint {
  let amount = amountIn < held ? amountIn : held
  const usd = Number(amount) * usdPerUnit
  if (usd > maxUsd && usd > 0) amount = (amount * BigInt(Math.floor((maxUsd / usd) * 1e9))) / 1_000_000_000n
  return amount
}

/** The least the swap may give: its expected output less `slippageBps`; a pool with thinner liquidity past its price reverts instead of overshooting. */
export const minOut = (amountOut: bigint, slippageBps: number) => (amountOut * (BPS - BigInt(slippageBps))) / BPS
