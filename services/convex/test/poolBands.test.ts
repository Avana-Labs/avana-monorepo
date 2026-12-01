// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Collateral bands (convex/lib/poolBands.ts): the latest price point of a pool's buckets, the tick of a v2 pair's price,
// and the pledged NFTs still held per market from the stored LPVault logs.

import { describe, expect, it } from "vitest";
import { heldPerMarket, latestPrice, tickOfSqrtPrice } from "../convex/lib/poolBands.ts";

const Q96 = 2n ** 96n;

describe("pool price", () => {
  it("takes the latest bucket that carries a price, with its tick", () => {
    const p = latestPrice([
      { bucketStart: 3_600, blockNumber: "10", values: { sqrtPriceX96: Q96.toString(), tick: "0" } },
      { bucketStart: 10_800, blockNumber: "30", values: { mints: "1" } },
      { bucketStart: 7_200, blockNumber: "20", values: { sqrtPriceX96: (Q96 * 2n).toString(), tick: "13863" } },
    ]);
    expect(p).toEqual({ tick: 13_863, sqrtPriceX96: (Q96 * 2n).toString(), asOf: { bucketStart: 7_200, blockNumber: "20" } });
    expect(latestPrice([])).toEqual({ tick: null, sqrtPriceX96: null, asOf: null });
  });

  it("derives a v2 pair's tick from its price: P = 4 is tick 13,863", () => {
    expect(tickOfSqrtPrice((Q96 * 2n).toString())).toBe(13_863);
    expect(tickOfSqrtPrice(Q96.toString())).toBe(0);
    expect(latestPrice([{ bucketStart: 0, blockNumber: "1", values: { sqrtPriceX96: (Q96 * 2n).toString() } }]).tick).toBe(13_863);
    expect(tickOfSqrtPrice("0")).toBeNull();
  });
});

describe("held positions per market", () => {
  const e = (key: string, kind: "pledged" | "released" | "collected", block: number, marketId?: string) => ({
    chainId: 1, lpVault: "0xv", positionKey: key, kind, integrationId: 3, marketId, blockNumber: String(block), logIndex: 0,
  });

  it("counts a pledge until its release, and an NFT pledged again in its latest market only", () => {
    const held = heldPerMarket([
      e("a", "pledged", 1, "1"),
      e("b", "pledged", 2, "1"),
      e("b", "collected", 3),
      e("c", "pledged", 2, "2"),
      e("c", "released", 4),
      e("c", "pledged", 5, "1"),
      e("a", "released", 6),
    ]);
    expect([...held]).toEqual([["3:1", 2]]);
  });
});
