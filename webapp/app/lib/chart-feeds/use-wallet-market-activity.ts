"use client"

import { usePaginatedQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import type { IndexedWalletActivityRow } from "./wallet-position-feed"

/** Rows read for a position chart: services/convex serves at most 100 per page. */
const PAGE_SIZE = 100

const NONE: readonly IndexedWalletActivityRow[] = []

const isAddress = (value: string): boolean => /^0x[0-9a-fA-F]{40}$/.test(value)

/**
 * The wallet's indexed activity of the last 30 days (services/convex `wallet.activity.listForWallet`), unmapped, so a
 * detail page's "Your position" chart can pick the events of its own pool, asset or Lend market. Read only while
 * `enabled` (the tab is open); empty for a guest, without a Convex deployment, and in the Sandbox (whose
 * translation of the query answers no rows: its sessions carry their own history).
 */
export function useWalletMarketActivity(walletId: string | null | undefined, enabled: boolean): readonly IndexedWalletActivityRow[] {
  // `hasConvexClient` is a build-time constant, so every render takes the same branch.
  if (!hasConvexClient) return NONE
  return useLiveWalletMarketActivity(walletId, enabled)
}

function useLiveWalletMarketActivity(walletId: string | null | undefined, enabled: boolean) {
  const wallet = enabled && walletId && isAddress(walletId) ? walletId.toLowerCase() : null
  const { results } = usePaginatedQuery(api.wallet.activity.listForWallet, wallet ? { wallet } : "skip", {
    initialNumItems: PAGE_SIZE,
  })
  return wallet ? (results as readonly IndexedWalletActivityRow[]) : NONE
}
