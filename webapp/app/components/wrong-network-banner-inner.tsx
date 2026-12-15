"use client"

import { useEffect, useRef } from "react"
import { useWrongNetwork } from "@/app/lib/web3/use-wrong-network"

/**
 * The wagmi-backed wrong-network handler. Statically imports `useWrongNetwork` (a wagmi hook), so it lives in its own
 * module and is dynamically loaded only once the wallet SDK is mounted, keeping wagmi off the guest critical path.
 *
 * It renders nothing: the header's "Wrong network" pill is the only notice (no page-wide banner). When the wallet
 * connects on, or moves to, another chain, it asks the wallet once to switch to the app's chain; a site cannot switch
 * a wallet silently, so the wallet shows one prompt. If the user dismisses it, the pill retries.
 */
export function WrongNetworkBannerInner() {
  const { isWrongNetwork, switchToTargetChain, walletChainName } = useWrongNetwork()
  const askedFor = useRef<string | null>(null)

  useEffect(() => {
    if (!isWrongNetwork) {
      askedFor.current = null
      return
    }
    // One request per wrong chain, so a dismissed prompt does not reopen in a loop.
    const key = walletChainName ?? "unknown"
    if (askedFor.current === key) return
    askedFor.current = key
    void switchToTargetChain()
  }, [isWrongNetwork, switchToTargetChain, walletChainName])

  return null
}
