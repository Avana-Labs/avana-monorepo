// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import type { QueryCtx } from "../../_generated/server"
import { activityRowOf } from "../walletActivity.ts"
import type { SandboxSnapshot } from "./sandboxSnapshot"

/**
 * A wallet's on-chain positions as the indexer recorded them: its accounts (one per market, on whichever chain the
 * deployment manifest and indexer cover), each account's last sample, and the Portfolio's last daily total. The same
 * rows the Portfolio starts from, shaped like the Sandbox summary so every wallet tool reads both the same way.
 * No chain is named here: mainnet only means the indexer writes mainnet rows.
 */
const usd8 = (value: string | undefined) => (value ? Number(BigInt(value)) / 1e8 : 0)

export async function chainSnapshot(ctx: Pick<QueryCtx, "db">, wallet: string): Promise<SandboxSnapshot | null> {
  const owner = wallet.toLowerCase()
  const accounts = await ctx.db.query("accounts").withIndex("by_wallet", (q) => q.eq("wallet", owner)).take(40)
  const daily = await ctx.db
    .query("walletSnapshots")
    .withIndex("by_wallet_day", (q) => q.eq("wallet", owner))
    .order("desc")
    .first()
  if (!accounts.length && !daily) return null
  const borrow = []
  let asOf = daily?.recordedAt ?? 0
  for (const account of accounts) {
    const sample = await ctx.db
      .query("positions")
      .withIndex("by_key", (q) => q.eq("chainId", account.chainId).eq("spoke", account.spoke).eq("proxy", account.proxy))
      .unique()
    const collateralUsd = usd8(sample?.collateralUsd8)
    const debtUsd = usd8(sample?.debtUsd8)
    asOf = Math.max(asOf, sample?.updatedAt ?? 0)
    borrow.push({
      venue: `chain ${account.chainId}`,
      pair: `market ${account.marketId}`,
      collateralUsd,
      debtUsd,
      availableUsd: 0,
      healthFactor: undefined,
      debts: debtUsd > 0 ? [{ symbol: "debt", usd: debtUsd }] : [],
    })
  }
  const supplied = daily?.suppliedUsd ?? borrow.reduce((t, r) => t + r.collateralUsd, 0)
  const borrowed = daily?.borrowedUsd ?? borrow.reduce((t, r) => t + r.debtUsd, 0)
  return {
    asOf,
    netValueUsd: daily?.netValueUsd ?? supplied - borrowed,
    walletUsd: 0,
    suppliedUsd: supplied,
    borrowedUsd: borrowed,
    availableToBorrowUsd: 0,
    lowestHealthFactor: daily?.lowestHealthFactor ?? undefined,
    wallet: [],
    lend: [],
    borrow,
    loops: [],
  }
}

/** The wallet's latest indexed Activity rows, newest first. */
export async function chainActivity(ctx: Pick<QueryCtx, "db">, wallet: string, limit = 10) {
  const rows = await ctx.db
    .query("walletActivity")
    .withIndex("by_wallet_at", (q) => q.eq("wallet", wallet.toLowerCase()))
    .order("desc")
    .take(Math.min(Math.max(limit, 1), 25))
  return rows.map(activityRowOf)
}
