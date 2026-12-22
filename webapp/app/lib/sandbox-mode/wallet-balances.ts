"use client"

/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useMemo, useState } from "react"
import { makeFunctionReference } from "convex/server"
import { useSharedQuery } from "@/app/lib/convex/shared-client-query"
import type { UserAssetBalance } from "@/app/lib/swap-system/contracts"

/** The Sandbox engine's per-product balances of a wallet (answered by the Sandbox Convex client). */
const productBalancesRef = makeFunctionReference<"query">("wallet/productBalances:listForWallet")

/**
 * The wallet's buckets, asked of the tab's Sandbox engine itself and not of the nearest Convex provider. Ask AI's
 * page sits under its own backend connection, so `useQuery` there asked the backend, got nothing, and the panel
 * read "Wallet · 0, $0.00" with a net value $464K under the Portfolio's (Fable round 3, 22 Dec 2026).
 */
function useSandboxBuckets(walletId: string | null | undefined): Buckets | null | undefined {
  return useSharedQuery(productBalancesRef, walletId ? { wallet: walletId } : "skip") as Buckets | null | undefined
}

type Buckets = { liquid: any[]; lend: any[]; borrow: any[]; multiply: any[] }

/**
 * The Sandbox wallet's balances as the app's balance rows: liquid tokens, Lend supplies and Borrow
 * LP / debt rows, the same mapping the Sandbox engine uses. Multiply (Loop) positions are read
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
  const buckets = useSandboxBuckets(walletId)
  return useMemo(
    () =>
      !mounted || buckets === undefined ? undefined : buckets === null ? [] : sandboxBalanceRows(buckets, walletId ?? ""),
    [buckets, mounted, walletId],
  )
}

/** Equity the Sandbox engine set aside for a Loop market when a loop was reduced or closed. */
export type SandboxLoopAvailableBalance = {
  /** The Sandbox Multiply market's slug (the Loop market's pool slug). */
  marketId: string | null
  assetId: string
  /** Collateral-token quantity. */
  amount: number
  valueUsd: number
}

/**
 * The Sandbox wallet's Loop-available buckets (the engine's Multiply rows in the "available" state), read from the
 * same query as its balances; undefined while the engine answers.
 */
export function useSandboxLoopAvailableBalances(
  walletId: string | null | undefined,
): SandboxLoopAvailableBalance[] | undefined {
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  const buckets = useSandboxBuckets(walletId)
  return useMemo(() => {
    if (!mounted || buckets === undefined) return undefined
    return (buckets?.multiply ?? [])
      .filter((row) => row.state === "available")
      .map((row) => ({
        marketId: typeof row.marketId === "string" ? row.marketId : null,
        assetId: String(row.assetId),
        amount: Number(row.amount) || 0,
        valueUsd: Number(row.valueUsd) || 0,
      }))
  }, [buckets, mounted])
}
