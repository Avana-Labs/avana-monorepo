"use client"

import { useMemo } from "react"
import { useQuery } from "convex/react"
import { makeFunctionReference } from "convex/server"
import type { OwnDeposit } from "@/app/lib/lend-system/own-deposits"
import { SANDBOX_WALLET_ADDRESS } from "./identity"

const productBalancesRef = makeFunctionReference<"query">("wallet/productBalances:listForWallet")

type LendRow = { marketId: string; amount: number; state: "available" | "deposited" }

const NONE: readonly OwnDeposit[] = []

/**
 * The Sandbox wallet's Earn deposits, read from the engine itself: a detail page mounts the product sessions only
 * around its sidebar, so its page has no Lend session to ask (Sandbox #24). Empty outside Sandbox.
 */
export function useSandboxOwnDeposits(sandbox: boolean): readonly OwnDeposit[] {
  const balances = useQuery(productBalancesRef, sandbox ? { wallet: SANDBOX_WALLET_ADDRESS } : "skip") as
    | { lend?: LendRow[] }
    | null
    | undefined
  return useMemo(
    () =>
      sandbox && balances?.lend
        ? balances.lend
            .filter((row) => row.state === "deposited" && row.amount > 0)
            .map((row) => ({ marketId: row.marketId, amount: row.amount }))
        : NONE,
    [balances, sandbox],
  )
}
