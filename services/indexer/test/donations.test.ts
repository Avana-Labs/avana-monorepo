// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Per-NFT donation attribution (src/lib/donations.ts): the tick and active liquidity rebuilt from Swap and
// ModifyLiquidity, the share amount × L_nft / L_active with the pool's rounding, and the cases left unverified.

import { describe, expect, it } from "vitest";
import { type PledgedNft, UNANCHORED, attributeDonation, inRange, shareOf, trackModify, trackSwap } from "../src/lib/donations.ts";

const VAULT = "0x0000000000000000000000000000000000000300" as const;
const key = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as `0x${string}`;
const nft = (n: number, liquidity: bigint, over: Partial<PledgedNft> = {}): PledgedNft => ({
  lpVault: VAULT,
  positionKey: key(n),
  tickLower: -60,
  tickUpper: 60,
  liquidity,
  poolLiquidity: liquidity,
  ...over,
});
const L = 1n << 60n; // a power of two, so the shares below are exact

describe("tracked pool state", () => {
  it("is anchored by a swap and moved by in-range liquidity only", () => {
    expect(trackModify(UNANCHORED, -60, 60, 5n)).toEqual(UNANCHORED);
    const t = trackSwap(UNANCHORED, 0, L);
    expect(t).toEqual({ tick: 0, activeLiquidity: L, anchored: true });
    expect(trackModify(t, -60, 60, 7n).activeLiquidity).toBe(L + 7n);
    expect(trackModify(t, 1, 60, 7n).activeLiquidity).toBe(L); // tick below the range
    expect(trackModify(t, -60, 0, 7n).activeLiquidity).toBe(L); // upper tick is exclusive
    expect(trackModify(t, 0, 60, -3n).activeLiquidity).toBe(L - 3n); // lower tick is inclusive
  });

  it("uses the pool's range rule", () => {
    expect([inRange(-60, -60, 60), inRange(59, -60, 60), inRange(60, -60, 60), inRange(-61, -60, 60)]).toEqual([true, true, false, false]);
  });
});

describe("share", () => {
  it("is amount × L_nft / L_active, rounded down as the pool's fee growth rounds", () => {
    expect(shareOf(1_000n, L / 4n, L)).toBe(250n);
    expect(shareOf(1_000n, 25n * 10n ** 16n, 10n ** 18n)).toBe(249n); // 2¹²⁸ / 10¹⁵ is not whole
    expect(shareOf(1_000n, 0n, L)).toBe(0n);
    expect(shareOf(1_000n, L, 0n)).toBe(0n);
  });
});

describe("attribution", () => {
  const pool = trackSwap(UNANCHORED, 0, L);

  it("verifies the share of each pledged NFT in range", () => {
    const a = attributeDonation(pool, [nft(1, L / 4n), nft(2, L / 2n)], 1_000n, 64n);
    expect(a.unverified).toEqual([]);
    expect(a.verified).toEqual([
      { lpVault: VAULT, positionKey: key(1), amount0: 250n, amount1: 16n },
      { lpVault: VAULT, positionKey: key(2), amount0: 500n, amount1: 32n },
    ]);
  });

  it("gives an NFT out of range nothing, verified", () => {
    const a = attributeDonation(pool, [nft(1, L / 4n, { tickLower: 60, tickUpper: 120 })], 1_000n, 0n);
    expect(a).toEqual({ verified: [], unverified: [] });
  });

  it("leaves every NFT unverified before the pool's first swap", () => {
    const a = attributeDonation(UNANCHORED, [nft(1, L / 4n)], 1_000n, 0n);
    expect(a).toEqual({ verified: [], unverified: [{ lpVault: VAULT, positionKey: key(1) }] });
  });

  it("leaves an NFT unverified without its ticks or when the pool and the LPVault disagree on its liquidity", () => {
    const a = attributeDonation(pool, [nft(1, L / 4n, { tickLower: null }), nft(2, L / 4n, { poolLiquidity: L / 4n + 1n }), nft(3, L / 4n, { poolLiquidity: null }), nft(4, L / 4n)], 1_000n, 0n);
    expect(a.unverified.map((u) => u.positionKey)).toEqual([key(1), key(2), key(3)]);
    expect(a.verified).toEqual([{ lpVault: VAULT, positionKey: key(4), amount0: 250n, amount1: 0n }]);
  });

  it("verifies nothing when the NFTs in range hold more than the tracked active liquidity", () => {
    const a = attributeDonation(pool, [nft(1, L), nft(2, 1n)], 1_000n, 0n);
    expect(a.verified).toEqual([]);
    expect(a.unverified.map((u) => u.positionKey)).toEqual([key(1), key(2)]);
  });

  it("leaves NFTs unverified when the tracked active liquidity is zero (a donation to none reverts on chain)", () => {
    expect(attributeDonation({ tick: 0, activeLiquidity: 0n, anchored: true }, [nft(1, 1n)], 1n, 0n).unverified).toHaveLength(1);
  });

  it("skips an NFT with no liquidity", () => {
    expect(attributeDonation(pool, [nft(1, 0n)], 1_000n, 0n)).toEqual({ verified: [], unverified: [] });
  });
});
