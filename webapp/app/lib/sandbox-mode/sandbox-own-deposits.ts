"use client"

import { useEffect, useMemo } from "react"
import { useQuery } from "convex/react"
import { makeFunctionReference } from "convex/server"
import { lendRatesOf, type LendRate, type OwnDeposit } from "@/app/lib/lend-system/own-deposits"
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

const marketSnapshotsRef = makeFunctionReference<"query">("markets:listMarketSnapshots")

type SnapshotRow = { scope?: string; slug?: string; supplyApyPct?: number; riskPremiumApyPct?: number }

const NO_RATES: ReadonlyMap<string, LendRate> = new Map()

/**
 * The Sandbox's Earn rates as this tab's engine states them: the market list every session hydrates from, which moves
 * with the visitor's own deposits, withdrawals and borrows (N3). The server's list is the fixed snapshot, so the Earn
 * list and a market's page read their rates here, the figures Portfolio and the forms show (X54: rETH 1.60% +0.25% in
 * Portfolio beside 1.51% +0.24% on Earn). Empty outside Sandbox.
 */
export function useSandboxLendRates(sandbox: boolean): ReadonlyMap<string, LendRate> {
  const rows = useQuery(marketSnapshotsRef, sandbox ? {} : "skip") as readonly SnapshotRow[] | null | undefined
  return useMemo(() => (sandbox && rows ? lendRatesOf(rows) : NO_RATES), [rows, sandbox])
}

export type SandboxLendFigures = { own: readonly OwnDeposit[]; rates: ReadonlyMap<string, LendRate> }

/** Nothing read yet, and always outside Sandbox. */
export const NO_SANDBOX_LEND_FIGURES: SandboxLendFigures = { own: NONE, rates: NO_RATES }

/**
 * Reads the Sandbox's own Earn deposits and rates and hands them up. Mount it only in Sandbox: the queries need a
 * Convex client, and a chain's guest pages have none (24 Dec: Sepolia's Earn list crashed with "Could not find Convex
 * client" when the page called these hooks itself, even skipped).
 */
export function SandboxLendFiguresReader({ onChange }: { onChange: (figures: SandboxLendFigures) => void }): null {
  const own = useSandboxOwnDeposits(true)
  const rates = useSandboxLendRates(true)
  useEffect(() => onChange({ own, rates }), [onChange, own, rates])
  return null
}
