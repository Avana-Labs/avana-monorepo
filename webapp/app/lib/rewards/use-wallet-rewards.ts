"use client"

import { useEffect, useMemo } from "react"
import { useQuery } from "convex/react"
import { isAddress } from "viem"
import { api } from "@/convex/_generated/api"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { safeReadParsed, safeSetItem } from "@/app/lib/safe-local-storage"
import { useHasMounted } from "@/app/lib/ui/use-has-mounted"
import { DEFAULT_REDEMPTION } from "@/convex/lib/redemptionRules"
import type { RedemptionRules } from "./redeem-points"

export type WalletRewards = {
  earnedPoints: number
  questPoints: number
  feePoints: number
  tenurePoints: number
  completedQuests: ReadonlySet<string>
  historyChecked: boolean
  availablePoints: number
  redemption: RedemptionRules
  activeRedemptions: readonly { bps: number; endsAt: number }[]
  /** Painted from this device's last read while the live one loads: shown, never spent. */
  kept?: boolean
}

const NO_REWARDS: WalletRewards = {
  earnedPoints: 0,
  questPoints: 0,
  feePoints: 0,
  tenurePoints: 0,
  completedQuests: new Set(),
  historyChecked: true,
  availablePoints: 0,
  redemption: DEFAULT_REDEMPTION,
  activeRedemptions: [],
}

export function useWalletRewards(walletId: string | null | undefined): WalletRewards | undefined {
  if (!hasConvexClient) return NO_REWARDS
  return useLiveWalletRewards(walletId)
}

function useLiveWalletRewards(walletId: string | null | undefined): WalletRewards | undefined {
  const wallet = walletId && isAddress(walletId, { strict: false }) ? walletId : null
  const live = useQuery(api.wallet.rewards.summary, wallet ? { wallet } : "skip") as Summary | null | undefined
  const kept = useKeptSummary(wallet, live)
  const summary = live === undefined ? kept : live
  return useMemo(
    () =>
      wallet === null
        ? NO_REWARDS
        : !summary
          ? undefined
          : {
              earnedPoints: summary.earnedPoints,
              questPoints: summary.questPoints ?? 0,
              feePoints: summary.feePoints ?? 0,
              tenurePoints: summary.tenurePoints ?? 0,
              completedQuests: new Set(summary.completedQuests),
              // A copy never starts the history backfill: only the live answer can say it is still owed.
              historyChecked: live === undefined ? true : summary.historyChecked,
              availablePoints: summary.availablePoints,
              redemption: summary.redemption,
              activeRedemptions: summary.activeRedemptions,
              ...(live === undefined ? { kept: true } : {}),
            },
    [wallet, summary, live],
  )
}

type Summary = {
  earnedPoints: number
  questPoints?: number
  feePoints?: number
  tenurePoints?: number
  completedQuests: string[]
  historyChecked: boolean
  availablePoints: number
  redemption: RedemptionRules
  activeRedemptions: { bps: number; endsAt: number }[]
}

const summaryKey = (mode: string, wallet: string) => `avana:rewards-summary:v1:${mode}:${wallet.toLowerCase()}`

/** The summary this device last read, painted after a refresh while the live one loads (after hydration, so the server's frame still matches). */
function useKeptSummary(wallet: string | null, live: Summary | null | undefined): Summary | undefined {
  const mode = useNetworkMode()
  const mounted = useHasMounted()
  const key = wallet && mode ? summaryKey(mode, wallet) : null
  const copy = useMemo(
    () =>
      mounted && key
        ? safeReadParsed<Summary | undefined>(
            key,
            (raw) => {
              const value = JSON.parse(raw) as Summary | null
              return value && typeof value.earnedPoints === "number" && Array.isArray(value.completedQuests) ? value : undefined
            },
            () => undefined,
          )
        : undefined,
    [key, mounted],
  )
  useEffect(() => {
    if (key && live) safeSetItem(key, JSON.stringify(live))
  }, [key, live])
  return copy
}
