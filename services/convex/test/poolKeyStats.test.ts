// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Key Statistics of a Borrow pool page (convex/lib/poolKeyStats.ts): a v2 pair's TVL from its indexed state, the
// full-range fee APR over 24 h of buckets, and the collateral pledged over the band markets' add caps.

import { MAX_SPOKE_CAP } from "@avana/services-common/views";
import { describe, expect, it } from "vitest";
import { capacityUsed, feeApr24hPct, pairMarkets, poolTvlUsd } from "../convex/lib/poolKeyStats.ts";

const Q96 = 2n ** 96n;
// Two 18-decimal tokens at $1 each and P = 1: L = 1e24 is 1e6 of each token.
const pricing = { decimals: [18, 18] as const, priceUsd: [1, 1] as const };
const state = { sqrtPriceX96: Q96.toString(), liquidity: (10n ** 24n).toString() };

describe("pool TVL", () => {
  it("values a v2 pair's reserves from L and the price: 1e6 + 1e6 tokens at $1 is $2M", () => {
    expect(poolTvlUsd(state, pricing, true)).toBeCloseTo(2_000_000, 0);
  });

  it("is null for a concentrated pool, before the first swap or without prices", () => {
    expect(poolTvlUsd(state, pricing, false)).toBeNull();
    expect(poolTvlUsd(null, pricing, true)).toBeNull();
    expect(poolTvlUsd(state, null, true)).toBeNull();
    expect(poolTvlUsd({ sqrtPriceX96: "0", liquidity: "0" }, pricing, true)).toBeNull();
  });
});

describe("fee APR (24h)", () => {
  it("annualizes a day of fees over the full-range value of the liquidity: $200 a day on $2M is 3.65 %", () => {
    const buckets = [
      { fees0: (100n * 10n ** 18n).toString(), fees1: "0", liquidity: state.liquidity },
      { fees0: "0", fees1: (100n * 10n ** 18n).toString(), liquidity: state.liquidity },
    ];
    expect(feeApr24hPct(buckets, state, pricing)).toBeCloseTo(3.65, 4);
  });

  it("is 0 without a swap in the window (also before the first recorded price), null without token prices", () => {
    expect(feeApr24hPct([], state, pricing)).toBe(0);
    expect(feeApr24hPct([{ liquidityAdded: "5", mints: "1" }], null, pricing)).toBe(0);
    expect(feeApr24hPct([{ fees0: "1", liquidity: "5" }], null, pricing)).toBeNull();
    expect(feeApr24hPct([], state, null)).toBeNull();
  });
});

describe("capacity used", () => {
  const wad = (n: bigint) => (n * 10n ** 18n).toString();

  it("divides the USD added by the USD of the caps over every band", () => {
    const used = capacityUsed([
      { slice: { added: wad(250n), addCap: "1000" }, decimals: 18, priceUsd8: "200000000" },
      { slice: { added: wad(100n), addCap: "1000" }, decimals: 18, priceUsd8: "100000000" },
    ]);
    // ($500 + $100) / ($2,000 + $1,000)
    expect(used.uncapped).toBe(false);
    expect(used.capacityUsedPct).toBeCloseTo(20, 6);
  });

  it("is uncapped when a band's cap is the Spoke maximum", () => {
    expect(capacityUsed([{ slice: { added: wad(1n), addCap: MAX_SPOKE_CAP.toString() }, decimals: 18, priceUsd8: "100000000" }])).toEqual({ capacityUsedPct: null, uncapped: true });
  });

  it("is not measurable without a stored cap or a priced cap", () => {
    expect(capacityUsed([])).toEqual({ capacityUsedPct: null, uncapped: false });
    expect(capacityUsed([{ slice: undefined, decimals: 18, priceUsd8: "100000000" }])).toEqual({ capacityUsedPct: null, uncapped: false });
    expect(capacityUsed([{ slice: { added: "0", addCap: "0" }, decimals: 18, priceUsd8: "100000000" }])).toEqual({ capacityUsedPct: null, uncapped: false });
  });
});

describe("the band markets one page covers", () => {
  // Sepolia's WETH/USDC on one Spoke, 22 Dec 2026: three pools (0.05 %, 0.30 %, 1 %), two bands each. The list row added
  // all six ($973.8K) while Key Statistics added the first pool's two ($421.2K).
  const SPOKE = "0xF8710b598106060551c2694876a87cc6d1dabc87";
  const USDC = "0x8568ab70011e5ffec977259db83aa249e48412a0";
  const WETH = "0xf81f26570eede0f4586b720f95da6ea3f12ba613";
  const market = (slug: string, pool: string, usd: number, tokens = [USDC, WETH], spoke = SPOKE) => ({ slug, pool, spoke, tokens, usd });
  const all = [
    market("3-55", "0xf194", 38_763),
    market("3-56", "0xF194", 382_443),
    market("3-57", "0x81d8", 121_672),
    market("3-58", "0x81d8", 246_505),
    market("3-59", "0xb254", 61_222),
    market("3-60", "0xb254", 123_177),
    // The same pair on another Spoke, and another pair on this one, are other pages.
    market("9-1", "0xaaaa", 500_000, [USDC, WETH], "0x0000000000000000000000000000000000000009"),
    market("3-7", "0xbbbb", 277_700, [USDC, "0x00000000000000000000000000000000000000da"]),
  ];

  it("is every pool of the pair on its Spoke, whatever the token order or the address case", () => {
    const page = pairMarkets(all, { pool: "0xf194", spoke: SPOKE.toLowerCase(), tokens: [WETH.toUpperCase(), USDC] });
    expect(page.map((x) => x.slug)).toEqual(["3-55", "3-56", "3-57", "3-58", "3-59", "3-60"]);
    expect(page.reduce((sum, x) => sum + x.usd, 0)).toBe(973_782);
  });

  it("is the pool's own bands for a market without a Spoke or without two tokens", () => {
    expect(pairMarkets(all, { pool: "0xF194", spoke: "", tokens: [USDC, WETH] }).map((x) => x.slug)).toEqual(["3-55", "3-56"]);
    expect(pairMarkets(all, { pool: "0x81d8", spoke: SPOKE, tokens: [USDC] }).map((x) => x.slug)).toEqual(["3-57", "3-58"]);
  });
});
