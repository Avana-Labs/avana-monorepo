"use client"

import { useMemo } from "react"
import { useQuery } from "convex/react"
import { isAddress } from "viem"
import { api } from "@/convex/_generated/api"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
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
  const summary = useQuery(api.wallet.rewards.summary, wallet ? { wallet } : "skip")
  return useMemo(
    () =>
      wallet === null
        ? NO_REWARDS
        : summary === undefined
          ? undefined
          : {
              earnedPoints: summary.earnedPoints,
              questPoints: summary.questPoints ?? 0,
              feePoints: summary.feePoints ?? 0,
              tenurePoints: summary.tenurePoints ?? 0,
              completedQuests: new Set(summary.completedQuests),
              historyChecked: summary.historyChecked,
              availablePoints: summary.availablePoints,
              redemption: summary.redemption,
              activeRedemptions: summary.activeRedemptions,
            },
    [wallet, summary],
  )
}
