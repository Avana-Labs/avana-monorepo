/**
 * Wallet token balances behind the dashboard "Wallet" tab, the sidebar amount pickers and
 * every action page's "Available" line. Mirrors UserAssetBalance in
 * app/lib/swap-system/contracts.ts. A wallet's holdings are not public data, so nothing here
 * is a public read.
 */

import type { MutationCtx, QueryCtx } from "../_generated/server"

type WalletBalanceRow = {
  wallet: string
  assetId: string
  amount: number
  sourceType: "wallet" | "position"
  sourcePositionId?: string
  assetKind?: "wallet" | "lp" | "returned-lp"
  symbol?: string
  valueUsd6?: string
}

/**
 * Upsert a batch of wallet balances, keyed by (wallet, assetId, sourceType, sourcePositionId).
 * Internal-only: the callers (seed writer, position upsert) are trusted, and an anonymous
 * caller must never be able to mint tokens for a wallet it does not control.
 */
export async function upsertWalletBalanceRows(ctx: MutationCtx, rows: WalletBalanceRow[]) {
  const now = Date.now()
  for (const row of rows) {
    const existing = await ctx.db
      .query("walletBalances")
      .withIndex("by_wallet_asset", (q) => q.eq("wallet", row.wallet).eq("assetId", row.assetId))
      .collect()
    const match = existing.find(
      (candidate) => candidate.sourceType === row.sourceType && candidate.sourcePositionId === row.sourcePositionId,
    )
    if (match) {
      await ctx.db.patch(match._id, {
        amount: row.amount,
        assetKind: row.assetKind,
        symbol: row.symbol,
        valueUsd6: row.valueUsd6,
        updatedAt: now,
      })
    } else {
      await ctx.db.insert("walletBalances", { ...row, updatedAt: now })
    }
  }
  return { written: rows.length }
}

export async function readWalletLiquidBalance(ctx: QueryCtx | MutationCtx, wallet: string, assetId: string) {
  return ctx.db
    .query("walletLiquidBalances")
    .withIndex("by_wallet_asset", (q) => q.eq("wallet", wallet).eq("assetId", assetId))
    .first()
}

export async function upsertLiquidWalletBalance(
  ctx: MutationCtx,
  row: { wallet: string; assetId: string; symbol: string; amount: number; valueUsd: number; updatedAt?: number },
) {
  const now = row.updatedAt ?? Date.now()
  const existing = await readWalletLiquidBalance(ctx, row.wallet, row.assetId)
  const liquid = {
    wallet: row.wallet,
    assetId: row.assetId,
    symbol: row.symbol,
    amount: Math.max(0, row.amount),
    valueUsd: Math.max(0, row.valueUsd),
    state: "available" as const,
    updatedAt: now,
  }
  if (existing) await ctx.db.patch(existing._id, liquid)
  else if (liquid.amount > 0 || liquid.valueUsd > 0) await ctx.db.insert("walletLiquidBalances", liquid)

  await upsertWalletBalanceRows(ctx, [
    {
      wallet: row.wallet,
      assetId: row.assetId,
      amount: liquid.amount,
      sourceType: "wallet",
      assetKind: "wallet",
      symbol: row.symbol,
      valueUsd6: String(Math.round(liquid.valueUsd * 1_000_000)),
    },
  ])
}

/**
 * A liquid row's cost (`valueUsd`, the USD paid for the tokens held) after `delta` tokens move, as the Lend ledger
 * keeps its own (`adjustLendTokenRow`). Tokens in are added at `entryPriceUsd`, the price the action paid, so the cost
 * per unit becomes the weighted average of the held and the new: (held × cost per unit + received × entry price) /
 * new amount. Tokens out leave the cost per unit as it was. Held tokens with no cost recorded take the entry price;
 * with no price at all, $1 a token, as before.
 */
export function liquidCostAfterMove(
  held: { amount: number; valueUsd: number } | null | undefined,
  delta: number,
  entryPriceUsd?: number | null,
): number {
  const heldAmount = held && held.amount > 0 ? held.amount : 0
  const heldCostUsd = held && heldAmount > 0 && held.valueUsd > 0 ? held.valueUsd : undefined
  const heldUnitCostUsd = heldCostUsd !== undefined ? heldCostUsd / heldAmount : undefined
  const entryUsd =
    entryPriceUsd != null && Number.isFinite(entryPriceUsd) && entryPriceUsd > 0 ? entryPriceUsd : undefined
  if (delta > 0) return (heldCostUsd ?? heldAmount * (entryUsd ?? 1)) + delta * (entryUsd ?? heldUnitCostUsd ?? 1)
  return Math.max(0, heldAmount + delta) * (heldUnitCostUsd ?? entryUsd ?? 1)
}

export function liquidBalanceView(row: {
  wallet: string
  assetId: string
  symbol: string
  amount: number
  valueUsd: number
  updatedAt: number
}) {
  return {
    ...row,
    assetSlug: row.assetId,
    priceUsd: row.amount > 0 ? row.valueUsd / row.amount : 0,
  }
}
