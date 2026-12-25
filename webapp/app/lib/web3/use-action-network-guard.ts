"use client"

import { useWrongNetworkState } from "@/app/lib/web3/wrong-network-context"

type ActionNetworkGuard = {
  /** True when a wallet is connected on a chain other than the target (never in test mode). */
  isWrongNetwork: boolean
  /** Non-null when a transaction submission must be blocked. */
  blockedReason: string | null
  walletChainName: string | null
  targetShortName: string
  switchToTarget: () => Promise<boolean>
  isSwitching: boolean
}

export function shortChainName(name: string) {
  return name.replace(/^Ethereum\s+/, "")
}

export function useActionNetworkGuard(): ActionNetworkGuard {
  // Reads the wagmi-free context (fed by the mounted wallet provider), so the borrow client embedded on the home page never drags the wallet SDK onto the guest critical path.
  const { isWrongNetwork, targetChainName, walletChainName, switchToTargetChain, isSwitching } = useWrongNetworkState()
  return {
    isWrongNetwork,
    blockedReason: isWrongNetwork ? `Switch your wallet to ${targetChainName} to continue.` : null,
    walletChainName,
    targetShortName: shortChainName(targetChainName),
    switchToTarget: switchToTargetChain,
    isSwitching,
  }
}
