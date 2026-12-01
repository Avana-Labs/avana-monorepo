// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Key Statistics of a Borrow pool page (convex/lib/poolKeyStats.ts): a v2 pair's TVL from its indexed state, the
// full-range fee APR over 24 h of buckets, and the collateral pledged over the band markets' add caps.

import { MAX_SPOKE_CAP } from "@avana/services-common/views";
import { describe, expect, it } from "vitest";
import { capacityUsed, feeApr24hPct, poolTvlUsd } from "../convex/lib/poolKeyStats.ts";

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
