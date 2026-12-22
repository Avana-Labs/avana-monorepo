// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The chain's lead over the wall clock (deployments.clocks), from which the app measures ages and stale prices.

import { convexTest } from "convex-test"
import { describe, expect, test } from "vitest"
import { fixtureHubAsset } from "@avana/services-common/fixtures"
import { api } from "../../convex/_generated/api"
import schema from "../../convex/schema"

const modules = import.meta.glob("../../convex/**/*.*s")
const ADDR = "0x0000000000000000000000000000000000000001"
const HOUR = 3_600_000

async function chainWith(rows: { logLeadMs?: number; sampledLeadMs?: number; sampledAgoMs?: number }) {
  const t = convexTest(schema, modules)
  const now = Date.now()
  await t.run(async (ctx) => {
    await ctx.db.insert("deployments", {
      chainId: fixtureHubAsset.chainId,
      chainSlug: "ethereum",
      hubs: [],
      lendSpokes: [],
      cdpSpokes: [],
      explorerUrl: "",
      nativeUsdFeed: ADDR,
      release: "r",
    })
    if (rows.logLeadMs !== undefined) {
      // Stored now, stamped with a block time this far ahead.
      await ctx.db.insert("ingestedLogs", {
        key: "log-1",
        chainId: fixtureHubAsset.chainId,
        kind: "AaveSpoke.Supply",
        blockNumber: "10",
        blockHash: "0x01",
        txHash: "0x02",
        logIndex: 0,
        address: ADDR,
        at: now + rows.logLeadMs,
        args: {},
      })
    }
    if (rows.sampledLeadMs !== undefined) {
      const storedAt = now - (rows.sampledAgoMs ?? 0)
      await ctx.db.insert("chainGas", {
        chainId: fixtureHubAsset.chainId,
        baseFeeWei: "1",
        priorityFeeWei: "1",
        nativeUsd8: "1",
        blockNumber: "11",
        blockTime: Math.round((storedAt + rows.sampledLeadMs) / 1000),
        updatedAt: storedAt,
      })
    }
  })
  const [clock] = await t.query(api.deployments.clocks, {})
  return clock!.aheadMs
}

describe("deployments.clocks", () => {
  test("follows the sampler's head block when the chain's time was advanced with no new logs (anvil-qa F-053)", async () => {
    // The last log came before the warp (30 s ahead); a second later the sampler read the head block 50 h ahead.
    expect(await chainWith({ logLeadMs: 30_000, sampledLeadMs: 50 * HOUR, sampledAgoMs: -1_000 })).toBeGreaterThan(
      49 * HOUR,
    )
  })

  test("keeps the newest log's lead when it is the more recent observation", async () => {
    expect(await chainWith({ logLeadMs: 2 * HOUR, sampledLeadMs: 30_000, sampledAgoMs: 60_000 })).toBeGreaterThan(HOUR)
  })

  test("reads 0 on a live chain, whose blocks are stored after they are made, and without any observation", async () => {
    expect(await chainWith({ sampledLeadMs: -12_000 })).toBe(0)
    expect(await chainWith({})).toBe(0)
  })
})
