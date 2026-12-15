"use client"

import { api } from "@/convex/_generated/api"
import { chainIds } from "@/app/lib/chains"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { networkModeFor } from "@/app/lib/network-mode/modes"
import { useActiveChainKey } from "@/app/lib/web3/active-chain"
import { chainExplorerBase } from "./explorer"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"

export { chainExplorerBase, explorerButtonLabel, explorerTxUrl } from "./explorer"

/** A transaction hash a chain can have mined: 0x and 64 hex digits. */
export const REAL_TX_HASH = /^0x[0-9a-fA-F]{64}$/

/** A hash no chain mined (a simulated Sandbox transaction or a session row's id). */
export function isSimulatedTxHash(txHash: string) {
  return !REAL_TX_HASH.test(txHash)
}

/**
 * The in-app receipt page of a transaction. One route serves every mode: Sandbox reads the tab's Sandbox engine, a
 * chain mode reads the network's RPC. A simulated hash is encoded so it stays one path segment.
 */
export function transactionReceiptPath(txHash: string) {
  return `/transactions/${encodeURIComponent(txHash)}`
}

export type ReceiptLink = { href: string; external: boolean }

/**
 * Where an activity row, toast or notification opens its receipt: the in-app receipt page, in every mode. The
 * network's block explorer is one click further, from that page. Null when there is nothing to show: an empty hash,
 * or a hash no chain mined outside Sandbox. `explorerBase` is no longer read; callers may still pass it.
 */
export function activityReceiptLink(
  txHash: string,
  { sandbox }: { sandbox: boolean; explorerBase?: string | null },
): ReceiptLink | null {
  if (!txHash) return null
  if (!sandbox && isSimulatedTxHash(txHash)) return null
  return { href: transactionReceiptPath(sandbox ? txHash : txHash.toLowerCase()), external: false }
}

/** The EVM chain id of the tab's network: the chain mode's, or the build's active chain with network modes off. */
export function useActiveChainId(): number | null {
  const mode = useNetworkMode()
  const activeChainKey = useActiveChainKey()
  if (mode === "sandbox") return null
  return (mode ? networkModeFor(mode).chainId : chainIds()[activeChainKey]) ?? null
}

/**
 * The block explorer of the tab's chain (services/convex `deployments.explorers`, else the network's public one), e.g.
 * https://sepolia.etherscan.io on Ethereum Sepolia; null in Sandbox and on a chain without one (Anvil). Call it under a
 * Convex provider.
 */
export function useActiveChainExplorerBase(): string | null {
  const chainId = useActiveChainId()
  const explorers = useFastQuery(api.deployments.explorers, chainId === null ? "skip" : {})
  return chainExplorerBase(chainId, explorers)
}
