// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The long listing text moves to `marketContentText` and the page still shows it; list rows round below display.

import { convexTest } from "convex-test"
import { describe, expect, test } from "vitest"
import { fixtureMarkets } from "@avana/services-common/fixtures"
import { internal } from "../../convex/_generated/api"
import { ammProtocolOf } from "../../convex/ingest/apply"
import schema from "../../convex/schema"
import { readContent } from "../../convex/details"
import { loadWorld } from "../../convex/model"
import { listRow } from "../../convex/markets"

const modules = import.meta.glob("../../convex/**/*.*s")

describe("content text split", () => {
  test("moving a row keeps the page's text and strips it from marketContent", async () => {
    const t = convexTest(schema, modules)
    const m = fixtureMarkets[0]!
    const key = `${m.integrationId}:${m.marketId}`
    await t.run(async (ctx) => {
      await ctx.db.insert("markets", { ...m, tickLower: m.bandLower, tickUpper: m.bandUpper, ammProtocol: ammProtocolOf("uniswap-v3"), slug: "ethereum-usdc-usdt", updatedAt: 0 } as never)
      await ctx.db.insert("marketContent", {
        scope: "pool", chainId: m.chainId, key, slug: "ethereum-usdc-usdt", name: "USDC / USDT", description: "Short.", longText: "Long.",
        stats: [{ label: "A", value: "1" }], history: [], faqs: [{ question: "Q", answer: "A" }], contentHash: "0x01", operationId: "0x02", loadedAt: 0,
      } as never)
    })
    const read = () => t.run(async (ctx) => readContent(ctx, await loadWorld(ctx), "pool", "ethereum-usdc-usdt"))
    const before = await read()
    expect(await t.mutation(internal.migrations.marketContentText.move, {})).toEqual({ moved: 1, done: true })
    expect(await read()).toEqual(before)
    const row = await t.run(async (ctx) => (await ctx.db.query("marketContent").collect())[0]!)
    expect(row.longText ?? row.faqs ?? row.stats).toBeUndefined()
    expect(await t.mutation(internal.migrations.marketContentText.move, {})).toEqual({ moved: 0, done: true })
  })

  test("list rows round rates and large totals, never prices", () => {
    expect(listRow({ supplyApyPct: 4.123456, suppliedUsd: 1_234_567.89, availableUsd: 12.345, lpPriceUsd: 12_345.678 })).toEqual({
      supplyApyPct: 4.1235, suppliedUsd: 1_234_568, availableUsd: 12.345, lpPriceUsd: 12_345.678,
    })
  })
})
