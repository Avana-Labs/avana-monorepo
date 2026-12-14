// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The icons move to `marketVisuals`: the list rows stop carrying them and `listMarketVisuals` serves them by slug.

import { convexTest } from "convex-test"
import { describe, expect, test } from "vitest"
import { fixtureMarkets } from "@avana/services-common/fixtures"
import { internal } from "../../convex/_generated/api"
import { ammProtocolOf } from "../../convex/ingest/apply"
import schema from "../../convex/schema"
import { loadWorld } from "../../convex/model"
import { listRow, listVisuals } from "../../convex/markets"

const modules = import.meta.glob("../../convex/**/*.*s")
const visuals = [{ symbol: "USDC", shortLabel: "USDC", bgClassName: "bg-a", textClassName: "text-a" }]

describe("visuals split", () => {
  test("moving a row keeps its icons and strips them from marketContent", async () => {
    const t = convexTest(schema, modules)
    const m = fixtureMarkets[0]!
    await t.run(async (ctx) => {
      await ctx.db.insert("markets", { ...m, tickLower: m.bandLower, tickUpper: m.bandUpper, ammProtocol: ammProtocolOf("uniswap-v3"), slug: "ethereum-usdc-usdt", updatedAt: 0 } as never)
      await ctx.db.insert("marketContent", {
        scope: "pool", chainId: m.chainId, key: `${m.integrationId}:${m.marketId}`, slug: "ethereum-usdc-usdt", name: "USDC / USDT", description: "Short.",
        visuals, contentHash: "0x01", operationId: "0x02", loadedAt: 0,
      } as never)
    })
    const read = () => t.run(async (ctx) => listVisuals(await loadWorld(ctx)))
    expect(await read()).toEqual([{ slug: "ethereum-usdc-usdt", scope: "pool", visuals }])
    expect(await t.mutation(internal.migrations.marketVisuals.move, {})).toEqual({ moved: 1, done: true })
    expect(await read()).toEqual([{ slug: "ethereum-usdc-usdt", scope: "pool", visuals }])
    const row = await t.run(async (ctx) => (await ctx.db.query("marketContent").collect())[0]!)
    expect(row.visuals).toBeUndefined()
    expect(await t.mutation(internal.migrations.marketVisuals.move, {})).toEqual({ moved: 0, done: true })
  })

  test("list rows drop their icons", () => {
    expect(listRow({ slug: "a", visuals })).toEqual({ slug: "a" })
  })
})
