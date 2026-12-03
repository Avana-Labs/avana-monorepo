// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Per-NFT attribution of Uniswap v4 donations. A `Donate` raises the pool's fee growth by amount / L_active, and a
// position earns that growth times its own liquidity while the price is inside its range, so a pledged NFT's share is
//   floor(floor(amount × 2¹²⁸ / L_active) × L_nft / 2¹²⁸)   when tickLower ≤ tick < tickUpper, else 0,
// the same rounding as the pool's own accounting. L_active and the tick are rebuilt in log order: each `Swap` reports
// both (it resets the tracked state), and each `ModifyLiquidity` whose range holds the current tick moves L_active by
// its delta. Nothing else moves them, so once a swap has been seen after listing the tracked state is exact.
//
// A share is attributed only when it can be verified at that log: the pool state is anchored by a swap, the NFT's
// ticks are known, its liquidity rebuilt from the pool's `ModifyLiquidity` logs equals the LPVault's own record (a
// third party adding to the NFT, or a missed log, makes them differ), and the verified NFTs in range do not hold more
// than L_active. Otherwise the NFT is reported unverified and the amount stays at pool level only.
//
// Example: 1,000 USDC donated while L_active = 4e12 and a pledged NFT with L = 1e12 is in range: the NFT receives
// 250 USDC. The same NFT out of range receives 0, verified. Before the pool's first swap after listing, unverified.

const Q128 = 1n << 128n;

/** The tracked state of one pool. `anchored` once a `Swap` has reported the tick and active liquidity. */
export interface PoolTrack {
  readonly tick: number | null;
  readonly activeLiquidity: bigint;
  readonly anchored: boolean;
}

export const UNANCHORED: PoolTrack = { tick: null, activeLiquidity: 0n, anchored: false };

/** A pledged NFT of the pool at the donation. */
export interface PledgedNft {
  readonly lpVault: `0x${string}`;
  readonly positionKey: `0x${string}`;
  readonly tickLower: number | null;
  readonly tickUpper: number | null;
  /** The LPVault's record (PositionPledged, LiquidityAdded, LiquidityRemoved, PositionUnwound). */
  readonly liquidity: bigint;
  /** The NFT's liquidity rebuilt from the pool's ModifyLiquidity logs since the pledge; null when not tracked. */
  readonly poolLiquidity: bigint | null;
}

export interface Share {
  readonly lpVault: `0x${string}`;
  readonly positionKey: `0x${string}`;
  readonly amount0: bigint;
  readonly amount1: bigint;
}

export interface Attribution {
  /** Verified shares of NFTs in range with liquidity; an NFT verifiably out of range gets no entry. */
  readonly verified: readonly Share[];
  /** NFTs whose share could not be verified at this log. */
  readonly unverified: readonly { readonly lpVault: `0x${string}`; readonly positionKey: `0x${string}` }[];
}

/** A `Swap` reports the tick and active liquidity after it. */
export function trackSwap(_prev: PoolTrack, tick: number, liquidity: bigint): PoolTrack {
  return { tick, activeLiquidity: liquidity, anchored: true };
}

/** A `ModifyLiquidity` moves the active liquidity when its range holds the current tick (the pool's own rule). */
export function trackModify(prev: PoolTrack, tickLower: number, tickUpper: number, liquidityDelta: bigint): PoolTrack {
  if (!prev.anchored || prev.tick === null) return prev;
  if (prev.tick < tickLower || prev.tick >= tickUpper) return prev;
  return { ...prev, activeLiquidity: prev.activeLiquidity + liquidityDelta };
}

/** In range by the pool's rule: tickLower ≤ tick < tickUpper. */
export const inRange = (tick: number, tickLower: number, tickUpper: number): boolean => tick >= tickLower && tick < tickUpper;

/** The pool's share of `amount` for `liquidity` out of `active`, rounded as the pool's fee growth rounds. */
export function shareOf(amount: bigint, liquidity: bigint, active: bigint): bigint {
  if (active <= 0n || liquidity <= 0n || amount <= 0n) return 0n;
  return (((amount * Q128) / active) * liquidity) / Q128;
}

/** Splits one donation among the pool's pledged NFTs; see the file comment for the rules. */
export function attributeDonation(pool: PoolTrack, nfts: readonly PledgedNft[], amount0: bigint, amount1: bigint): Attribution {
  const id = (n: PledgedNft) => ({ lpVault: n.lpVault, positionKey: n.positionKey });
  const live = nfts.filter((n) => n.liquidity > 0n || (n.poolLiquidity ?? 0n) > 0n);
  // A donation to zero active liquidity reverts on chain, so tracked L_active of 0 means the tracking is wrong.
  if (!pool.anchored || pool.tick === null || pool.activeLiquidity <= 0n) return { verified: [], unverified: live.map(id) };
  const tick = pool.tick;
  const unverified: PledgedNft[] = [];
  const counted: PledgedNft[] = [];
  for (const n of live) {
    if (n.tickLower === null || n.tickUpper === null) unverified.push(n);
    else if (!inRange(tick, n.tickLower, n.tickUpper)) continue; // verifiably 0
    else if (n.poolLiquidity === null || n.poolLiquidity !== n.liquidity) unverified.push(n);
    else counted.push(n);
  }
  const inRangeTotal = counted.reduce((acc, n) => acc + n.liquidity, 0n);
  if (inRangeTotal > pool.activeLiquidity) return { verified: [], unverified: [...unverified, ...counted].map(id) };
  return {
    verified: counted.map((n) => ({ ...id(n), amount0: shareOf(amount0, n.liquidity, pool.activeLiquidity), amount1: shareOf(amount1, n.liquidity, pool.activeLiquidity) })),
    unverified: unverified.map(id),
  };
}
