// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The `walletActivity` table: rows written from stored logs (the import and the backfill share the writer), read back
// by `wallet.activity.listForWallet` as the same feed rows, once per log, and pruned with the logs after 30 days.

import { convexTest } from "convex-test"
import { describe, expect, test } from "vitest"
import { fixtureHubAsset } from "@avana/services-common/fixtures"
import { api, internal } from "../../convex/_generated/api"
import schema from "../../convex/schema"
import { hubAssetKey } from "../../convex/lib/pages"

const modules = import.meta.glob("../../convex/**/*.*s")
const WALLET = "0x00000000000000000000000000000000000000a1"
const TX = `0x${"12".repeat(32)}`

function harness() {
  return convexTest(schema, modules)
}

async function seed(t: ReturnType<typeof harness>, at: number) {
  const asset = { ...fixtureHubAsset, slug: "ethereum-usdc", updatedAt: 0, lendReserves: [...fixtureHubAsset.lendReserves] }
  await t.run(async (ctx) => {
    await ctx.db.insert("hubAssets", asset)
    await ctx.db.insert("ingestedLogs", {
      key: `${asset.chainId}:${TX}:0`,
      chainId: asset.chainId,
      kind: "AaveSpoke.Supply",
      blockNumber: "100",
      blockHash: `0x${"00".repeat(32)}`,
      txHash: TX,
      logIndex: 0,
      address: asset.lend.spoke,
      at,
      args: { suppliedAmount: "1000000" },
      hubAssetKey: hubAssetKey(asset),
      wallet: WALLET,
    })
  })
}

const list = (t: ReturnType<typeof harness>) =>
  t.query(api.wallet.activity.listForWallet, { wallet: WALLET, paginationOpts: { numItems: 10, cursor: null } })

describe("walletActivity", () => {
  test("the backfill writes one feed row per log, and a rerun writes none", async () => {
    const t = harness()
    const at = Date.now() - 1000
    await seed(t, at)
    expect(await t.mutation(internal.migrations.perWallet.walletActivity, {})).toMatchObject({ updated: 1, isDone: true })
    expect(await t.mutation(internal.migrations.perWallet.walletActivity, {})).toMatchObject({ updated: 0 })
    const { page, isDone } = await list(t)
    expect(isDone).toBe(true)
    expect(page).toHaveLength(1)
    expect(page[0]).toMatchObject({ kind: "supply", txHash: TX, at: new Date(at).toISOString(), source: "seed", page: { scope: "lend", slug: "ethereum-usdc" } })
  })

  test("the daily prune removes activity older than 30 days with its logs", async () => {
    const t = harness()
    await seed(t, Date.now() - 31 * 86_400_000)
    await t.mutation(internal.migrations.perWallet.walletActivity, {})
    expect(await t.mutation(internal.ingest.apply.prune, {})).toMatchObject({ deleted: 1, activityDeleted: 1 })
    expect((await list(t)).page).toHaveLength(0)
  })
})
