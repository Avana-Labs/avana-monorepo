// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The swap provider's contracts from the manifest's `external` list.

import { describe, expect, it } from "vitest";
import { swapContracts, swapPoolsOfManifest } from "../convex/lib/swapContracts.ts";

const A = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const e = (group: string, name: string, n: number, standIn = false) => ({ group, name, address: A(n), standIn });

describe("swap contracts", () => {
  it("lists a venue only when the manifest names both its router and quoter", () => {
    const c = swapContracts(31337, A(9), [
      e("uniswap-v3", "UniswapV3SwapRouter", 1),
      e("uniswap-v3", "UniswapV3QuoterV2", 2),
      e("uniswap-v4", "UniswapV4Quoter", 3),
      e("slipstream", "SlipstreamSwapRouter", 4),
      e("slipstream", "SlipstreamQuoterV2", 5),
      e("slipstream", "AeroSlipstreamFactory", 6),
      e("token", "USDC", 7, true),
      e("token", "WETH", 8),
      e("feed", "USDC / USD (primary)", 10),
    ]);
    expect(c.venues).toEqual([
      { venue: "uniswap-v3", router: A(1), quoter: A(2) },
      { venue: "slipstream", router: A(4), quoter: A(5) },
    ]);
    expect(c.tokens).toEqual([
      { symbol: "USDC", address: A(7) },
      { symbol: "WETH", address: A(8) },
    ]);
    expect(c.nativeUsdFeed).toBe(A(9));
  });

  it("reads the Sepolia stack's names: UniversalRouter, UniswapV4Quoter and Permit2", () => {
    const c = swapContracts(11155111, A(9), [
      e("uniswap-v4", "Permit2", 1),
      e("uniswap-v4", "PoolManager", 2),
      e("uniswap-v4", "UniswapV4Quoter", 3),
      e("uniswap-v4", "UniversalRouter", 4),
    ]);
    expect(c.venues).toEqual([{ venue: "uniswap-v4", router: A(4), quoter: A(3) }]);
    expect(c.permit2).toBe(A(1));
    expect(c.v3Quoter).toBeNull();
  });

  it("still reads an older manifest's UniswapV4UniversalRouter, and takes Permit2 from the routers without one", () => {
    const c = swapContracts(11155111, A(9), [e("uniswap-v4", "UniswapV4UniversalRouter", 4), e("uniswap-v4", "UniswapV4Quoter", 3), e("uniswap-v3", "UniswapV3QuoterV2", 5)], {
      routersPermit2: A(7),
    });
    expect(c.venues).toEqual([{ venue: "uniswap-v4", router: A(4), quoter: A(3) }]);
    expect(c.permit2).toBe(A(7));
    expect(c.v3Quoter).toBe(A(5));
  });

  it("serves the pools it is given", () => {
    const pools = swapPoolsOfManifest([{ venue: "uniswap-v3", currency0: A(1), currency1: A(2), fee: 500 }]);
    expect(swapContracts(1, A(9), [], { pools }).pools).toEqual(pools);
    expect(swapContracts(1, A(9), []).pools).toEqual([]);
  });
});

describe("swap pools of the manifest", () => {
  const H = "0xABCDEF0000000000000000000000000000000001";
  it("keeps v4 pools with their key and v3 pools as token pairs, lowercased, and drops v2 and incomplete pools", () => {
    expect(
      swapPoolsOfManifest([
        { venue: "uniswap-v2", currency0: A(1), currency1: A(2), fee: 3000, tickSpacing: null, hooks: null },
        { venue: "uniswap-v3", currency0: H, currency1: A(2), fee: 500, tickSpacing: 10, hooks: null },
        { venue: "uniswap-v4", currency0: A(0), currency1: H, fee: 10000, tickSpacing: 200, hooks: A(0) },
        { venue: "uniswap-v4", currency0: A(1), currency1: A(2), fee: 500, tickSpacing: null, hooks: A(0) },
        { venue: "uniswap-v3", currency0: "not-an-address", currency1: A(2), fee: 500 },
      ]),
    ).toEqual([
      { venue: "uniswap-v3", token0: H.toLowerCase(), token1: A(2), fee: 500 },
      { venue: "uniswap-v4", currency0: A(0), currency1: H.toLowerCase(), fee: 10000, tickSpacing: 200, hooks: A(0) },
    ]);
  });
});
