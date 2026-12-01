"use client"

/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useMemo, useState } from "react"
import { useQuery } from "convex/react"
import { makeFunctionReference } from "convex/server"
import type { UserAssetBalance } from "@/app/lib/swap-system/contracts"

/** The Sandbox engine's per-product balances of a wallet (answered by the Sandbox Convex client). */
const productBalancesRef = makeFunctionReference<"query">("wallet/productBalances:listForWallet")

type Buckets = { liquid: any[]; lend: any[]; borrow: any[]; multiply: any[] }

/**
 * The Sandbox wallet's balances as the app's balance rows: liquid tokens, Lend supplies and Borrow
 * LP / debt rows, the same mapping the standalone Sandbox uses. Multiply (Loop) positions are read
 * by the Loop session and are not wallet rows.
 */
export function sandboxBalanceRows(buckets: Buckets, walletId: string): UserAssetBalance[] {
  const rows: UserAssetBalance[] = []
  for (const row of buckets.liquid) {
    rows.push({ id: String(row._id), walletId, assetId: row.assetId, amount: row.amount, valueUsd: row.valueUsd, sourceType: "wallet" })
  }
  for (const row of buckets.lend) {
    rows.push({
      id: String(row._id),
      walletId,
      assetId: row.assetId,
      amount: row.amount,
      valueUsd: row.valueUsd,
      sourceType: row.state === "available" ? "lend_available" : "lend_deposited",
      sourcePositionId: row.marketId,
    })
  }
  for (const row of buckets.borrow) {
    rows.push({
      id: String(row._id),
      walletId,
      assetId: row.poolId ?? row.assetId ?? row.marketId ?? String(row.symbol).toLowerCase(),
      amount: row.amount,
      valueUsd: row.state === "debt" ? -row.valueUsd : row.valueUsd,
      symbol: row.symbol,
      isLpToken: row.state === "poolAvailable" || row.state === "collateral",
      unitPriceUsd: row.unitPriceUsd,
      ltvPct: row.ltvPct,
      sourceType:
        row.state === "poolAvailable"
          ? "borrow_collateral_unpledged"
          : row.state === "collateral"
            ? "borrow_collateral_pledged"
            : row.state === "debt"
              ? "borrow_debt"
              : "borrow_claimable",
      sourcePositionId: row.marketId,
    })
  }
  return rows
}

/** The Sandbox wallet's balance rows; undefined while the engine answers. */
export function useSandboxWalletBalances(walletId: string | null | undefined): UserAssetBalance[] | undefined {
  // The first render matches the server's (still loading), even when a later-loading component finds the
  // balances already read by the tab: the rows appear after mount.
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  const buckets = useQuery(productBalancesRef, walletId ? { wallet: walletId } : "skip") as Buckets | null | undefined
  return useMemo(
    () =>
      !mounted || buckets === undefined ? undefined : buckets === null ? [] : sandboxBalanceRows(buckets, walletId ?? ""),
    [buckets, mounted, walletId],
  )
}
