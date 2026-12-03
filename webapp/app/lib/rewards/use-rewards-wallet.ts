"use client"

import { useIsSandbox } from "@/app/lib/network-mode/client"
import { SANDBOX_WALLET_ADDRESS } from "@/app/lib/sandbox-mode/identity"
import { useSiweToken } from "@/app/lib/siwe/use-siwe-auth"

/**
 * The wallet whose referrals, leaderboard rank and points history the Rewards page shows: the Sandbox wallet on a
 * Sandbox page (it counts as connected, so the page never asks for a wallet there), else the signed-in wallet, or null.
 */
export function useRewardsWallet(): string | null {
  const session = useSiweToken()
  const sandbox = useIsSandbox()
  return sandbox ? SANDBOX_WALLET_ADDRESS : (session?.wallet ?? null)
}
