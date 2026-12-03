// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { convexTest } from "convex-test"
import { describe, expect, test } from "vitest"
import schema from "../../convex/schema"
import { api, internal } from "../../convex/_generated/api"
import { mergePriceRows } from "../../convex/prices"

const modules = import.meta.glob("../../convex/**/*.*s")

describe("mergePriceRows", () => {
  test("keeps the protocol's price, adds external prices for unpriced symbols, and aliases eth and weth", () => {
    const merged = mergePriceRows(
      [
        { symbol: "usdc", priceUsd: 1, source: "lendSpokeOracle" },
        { symbol: "weth", priceUsd: 3000, source: "lendSpokeOracle" },
      ],
      [
        { symbol: "usdc", priceUsd: 0.999, source: "defillama" },
        { symbol: "op", priceUsd: 2, source: "defillama" },
        { symbol: "eth", priceUsd: 3001, source: "defillama" },
      ],
    )
    // The protocol's WETH prices ETH too: an external ETH quote never splits the two (AN-4).
    expect(merged.map((r) => [r.symbol, r.priceUsd, r.source])).toEqual([
      ["usdc", 1, "lendSpokeOracle"],
      ["weth", 3000, "lendSpokeOracle"],
      ["eth", 3000, "lendSpokeOracle"],
      ["op", 2, "defillama"],
    ])
    // Only the native feed (no Hub lists WETH): WETH takes the ETH oracle price, not DefiLlama's.
    expect(
      mergePriceRows([{ symbol: "eth", priceUsd: 3000, source: "nativeOracle" }], [{ symbol: "weth", priceUsd: 1603.87, source: "defillama" }])
        .map((r) => [r.symbol, r.priceUsd, r.source]),
    ).toEqual([
      ["eth", 3000, "nativeOracle"],
      ["weth", 3000, "nativeOracle"],
    ])
    expect(mergePriceRows([{ symbol: "weth", priceUsd: 3000 }], []).map((r) => [r.symbol, r.priceUsd])).toEqual([
      ["weth", 3000],
      ["eth", 3000],
    ])
  })
})

describe("prices.getPriceSnapshot", () => {
  test("uses the sampled native oracle when no Hub lists ETH", async () => {
    const t = convexTest(schema, modules)
    await t.mutation(internal.ingest.sampler.storeGas, {
      chainId: 31337, baseFeeWei: "1", priorityFeeWei: "1", nativeUsd8: "300000000000", blockNumber: "1",
    })
    const snapshot = await t.query(api.prices.getPriceSnapshot, {})
    expect(snapshot.prices.map(({ symbol, priceUsd, source }) => [symbol, priceUsd, source])).toEqual([
      ["eth", 3000, "nativeOracle"], ["weth", 3000, "nativeOracle"],
    ])
  })

  test("serves DefiLlama prices when the protocol prices nothing, without moving the protocol's freshness", async () => {
    const t = convexTest(schema, modules)
    const updatedAt = Date.now()
    await t.mutation(internal.tokenPrices.upsertPrices, {
      rows: [
        { symbol: "usdc", llamaId: "ethereum:0xa0b8", priceUsd: 1, source: "defillama", updatedAt },
        { symbol: "op", llamaId: "coingecko:optimism", priceUsd: 2, source: "defillama", updatedAt },
      ],
    })
    const snapshot = await t.query(api.prices.getPriceSnapshot, {})
    expect(snapshot.prices.map((p) => [p.symbol, p.priceUsd, p.source, p.status])).toEqual([
      ["usdc", 1, "defillama", "fresh"],
      ["op", 2, "defillama", "fresh"],
    ])
    expect(snapshot.status.updatedAt).toBeNull()
  })
})
