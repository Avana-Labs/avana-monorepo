"use client"

/**
 * What the referral dialog and the Referral tab show while they are open: the wallet's invite link (its code is created
 * on first use) and how many friends it invited and how many of them are active (Convex `wallet.referrals.summary`),
 * with each invited friend and what it did when the read lists them (the Sandbox does). On a Sandbox page the wallet is
 * the Sandbox wallet. Without a wallet or a deployment there is no link and the counts are zero.
 */

import { useEffect, useState } from "react"
import { useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { fetchMyReferralCode, referralLink } from "./referrals"
import { useRewardsWallet } from "./use-rewards-wallet"

/** An invited friend: when it joined, and its first action once it is active. */
export type ReferralInvitee = {
  wallet: string
  joinedAt: number
  activatedAt: number | null
  action: { kind: string; amountUsd: number; at: number } | null
}

export type ReferralDialogData = { link: string | null; invited: number; active: number; invitees: readonly ReferralInvitee[] }

const NO_INVITEES: readonly ReferralInvitee[] = []
const NONE: ReferralDialogData = { link: null, invited: 0, active: 0, invitees: NO_INVITEES }

export function useReferralDialogData(open: boolean): ReferralDialogData {
  // `hasConvexClient` is a build-time constant, so every render takes the same branch.
  if (!hasConvexClient) return NONE
  return useLiveReferralDialogData(open)
}

function useLiveReferralDialogData(open: boolean): ReferralDialogData {
  const wallet = useRewardsWallet()
  const [code, setCode] = useState<string | null>(null)
  const summary = useQuery(api.wallet.referrals.summary, open && wallet ? { wallet } : "skip") as
    | { code: string | null; invited: number; active: number; invitees?: readonly ReferralInvitee[] }
    | undefined

  useEffect(() => {
    if (!open || !wallet) return
    let live = true
    void fetchMyReferralCode().then((c) => {
      if (live && c) setCode(c)
    })
    return () => {
      live = false
    }
  }, [open, wallet])

  const shown = wallet ? (summary?.code ?? code) : null
  return {
    link: shown && typeof window !== "undefined" ? referralLink(window.location.origin, shown) : null,
    invited: summary?.invited ?? 0,
    active: summary?.active ?? 0,
    invitees: summary?.invitees ?? NO_INVITEES,
  }
}
