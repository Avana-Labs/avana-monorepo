// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import type { QueryCtx } from "../../_generated/server"
import { activityRowOf } from "../walletActivity.ts"
import { sharesToAddedAssets, usdOf } from "../holders.ts"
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
  if (!accounts.length && !daily) {
    const any = await ctx.db.query("shareBalances").withIndex("by_holder", (q) => q.eq("holder", owner)).first()
    if (!any) return null
  }
  const borrow = []
  let asOf = daily?.recordedAt ?? 0
  let lowestHf: number | undefined
  for (const account of accounts) {
    const sample = await ctx.db
      .query("positions")
      .withIndex("by_key", (q) => q.eq("chainId", account.chainId).eq("spoke", account.spoke).eq("proxy", account.proxy))
      .unique()
    const market = await ctx.db
      .query("markets")
      .withIndex("by_key", (q) => q.eq("chainId", account.chainId).eq("integrationId", account.integrationId).eq("marketId", account.marketId))
      .unique()
    const collateralUsd = usd8(sample?.collateralUsd8)
    const debtUsd = usd8(sample?.debtUsd8)
    asOf = Math.max(asOf, sample?.updatedAt ?? 0)
    // Health factor from the latest sample and the market's live liquidation threshold.
    const healthFactor = market && debtUsd > 0 ? (collateralUsd * market.collateralFactorBps) / 10_000 / debtUsd : undefined
    if (healthFactor !== undefined) lowestHf = Math.min(lowestHf ?? Infinity, healthFactor)
    const availableUsd = market ? Math.max(0, (collateralUsd * market.ltvBps) / 10_000 - debtUsd) : 0
    borrow.push({
      venue: market ? market.slug : `chain ${account.chainId}`,
      pair: market ? market.name : `market ${account.marketId}`,
      collateralUsd,
      debtUsd,
      availableUsd,
      healthFactor,
      debts: debtUsd > 0 ? [{ symbol: "debt", usd: debtUsd }] : [],
    })
  }
  const lend = []
  const balances = await ctx.db.query("shareBalances").withIndex("by_holder", (q) => q.eq("holder", owner)).take(60)
  for (const b of balances) {
    if (b.side !== "supply" || b.shares === "0") continue
    const reserve = await ctx.db
      .query("spokeReserves")
      .withIndex("by_key", (q) => q.eq("chainId", b.chainId).eq("spoke", b.spoke).eq("reserveId", b.reserveId))
      .unique()
    if (!reserve) continue
    const asset = await ctx.db
      .query("hubAssets")
      .withIndex("by_key", (q) => q.eq("chainId", reserve.chainId).eq("hub", reserve.hub).eq("assetId", reserve.assetId))
      .unique()
    const units = sharesToAddedAssets(BigInt(b.shares), asset?.added, asset?.addedShares)
    lend.push({
      symbol: reserve.slug.split("-").pop()!.toUpperCase(),
      amount: Number(units) / 10 ** reserve.decimals,
      valueUsd: usdOf(units, reserve.decimals, reserve.debtPrice),
    })
  }
  const supplied = daily?.suppliedUsd ?? borrow.reduce((t, r) => t + r.collateralUsd, 0) + lend.reduce((t, r) => t + r.valueUsd, 0)
  const borrowed = daily?.borrowedUsd ?? borrow.reduce((t, r) => t + r.debtUsd, 0)
  return {
    asOf,
    netValueUsd: daily?.netValueUsd ?? supplied - borrowed,
    walletUsd: 0,
    suppliedUsd: supplied,
    borrowedUsd: borrowed,
    availableToBorrowUsd: 0,
    lowestHealthFactor: lowestHf ?? daily?.lowestHealthFactor ?? undefined,
    wallet: [],
    lend,
    borrow,
    loops: [],
  }
}

/** A Leverage transaction's own row kinds: its borrow, repay and swap rows are steps of it. */
const LOOP_ROW_KINDS = new Set(["loop", "deleverage", "close"])

/**
 * The wallet's latest indexed Activity rows, newest first, as the Activity tab lists them (wallet-activity.ts
 * `mapWalletActivityRows`): a Spoke's copy of an action (an asset page's row, stored before it was left out) and a
 * Leverage transaction's steps are not rows of their own ("Repaid 310.00 USDC" was listed twice).
 */
export async function chainActivity(ctx: Pick<QueryCtx, "db">, wallet: string, limit = 10) {
  const wanted = Math.min(Math.max(limit, 1), 25)
  const docs = await ctx.db
    .query("walletActivity")
    .withIndex("by_wallet_at", (q) => q.eq("wallet", wallet.toLowerCase()))
    .order("desc")
    .take(wanted * 3)
  const marketRow = (d: (typeof docs)[number]) => d.page?.scope === "pool" || d.page?.scope === "lend"
  const loopTxs = new Set(docs.flatMap((d) => (d.page?.scope === "pool" && LOOP_ROW_KINDS.has(d.kind) ? [d.txHash] : [])))
  const actions = new Set(docs.flatMap((d) => (marketRow(d) ? [`${d.txHash}:${d.kind}`] : [])))
  return docs
    .filter((d) => !(d.page?.scope === "asset" && actions.has(`${d.txHash}:${d.kind}`)))
    .filter((d) => !loopTxs.has(d.txHash) || LOOP_ROW_KINDS.has(d.kind))
    .slice(0, wanted)
    .map(activityRowOf)
}
