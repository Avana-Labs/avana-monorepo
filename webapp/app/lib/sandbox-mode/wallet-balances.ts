"use client"

/* eslint-disable @typescript-eslint/no-explicit-any */
import { useMemo } from "react"
import { makeFunctionReference } from "convex/server"
import { useSharedQuery } from "@/app/lib/convex/shared-client-query"
import { useHasMounted } from "@/app/lib/ui/use-has-mounted"
import type { UserAssetBalance } from "@/app/lib/swap-system/contracts"
import { useSteadyFigures } from "@/app/portfolio-2/use-steady-figures"

const productBalancesRef = makeFunctionReference<"query">("wallet/productBalances:listForWallet")

function useSandboxBuckets(walletId: string | null | undefined): Buckets | null | undefined {
  return useSharedQuery(productBalancesRef, walletId ? { wallet: walletId } : "skip") as Buckets | null | undefined
}

type Buckets = { liquid: any[]; lend: any[]; borrow: any[]; multiply: any[] }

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

export function useSandboxWalletBalances(walletId: string | null | undefined): UserAssetBalance[] | undefined {
  // The first render matches the server's (still loading), even when a later-loading component finds the balances already read by the tab: there the rows appear after hydration.
  const mounted = useHasMounted()
  const read = useSandboxBuckets(walletId)
  // A reload paints the tab's last balances (the Portfolio hero's tab copy) while the Sandbox engine starts.
  const copy = useSteadyFigures<Buckets>(walletId ? `sandbox-balances:${walletId}` : null, read ?? NO_BUCKETS, read != null, {
    session: true,
  })
  const buckets = read !== undefined || !walletId ? read : (copy ?? undefined)
  return useMemo(
    () =>
      !mounted || buckets === undefined ? undefined : buckets === null ? [] : sandboxBalanceRows(buckets, walletId ?? ""),
    [buckets, mounted, walletId],
  )
}

const NO_BUCKETS: Buckets = { liquid: [], lend: [], borrow: [], multiply: [] }

export type SandboxLoopAvailableBalance = {
  marketId: string | null
  assetId: string
  amount: number
  valueUsd: number
}

export function useSandboxLoopAvailableBalances(
  walletId: string | null | undefined,
): SandboxLoopAvailableBalance[] | undefined {
  const mounted = useHasMounted()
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
