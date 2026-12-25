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

/** The in-app receipt page of a transaction. One route serves every mode: Sandbox reads the tab's Sandbox engine, a chain mode reads the network's RPC. */
export function transactionReceiptPath(txHash: string) {
  return `/activity/${encodeURIComponent(txHash)}`
}

export type ReceiptLink = { href: string; external: boolean }

/** Where an activity row, toast or notification opens its receipt: the in-app receipt page, in every mode. Null when there is nothing to show: an empty hash, or a hash no chain mined outside Sandbox. */
export function activityReceiptLink(
  txHash: string,
  { sandbox }: { sandbox: boolean; explorerBase?: string | null },
): ReceiptLink | null {
  if (!txHash) return null
  if (!sandbox && isSimulatedTxHash(txHash)) return null
  return { href: transactionReceiptPath(sandbox ? txHash : txHash.toLowerCase()), external: false }
}

export function useActiveChainId(): number | null {
  const mode = useNetworkMode()
  const activeChainKey = useActiveChainKey()
  if (mode === "sandbox") return null
  return (mode ? networkModeFor(mode).chainId : chainIds()[activeChainKey]) ?? null
}

export function useActiveChainExplorerBase(): string | null {
  const chainId = useActiveChainId()
  const explorers = useFastQuery(api.deployments.explorers, chainId === null ? "skip" : {})
  return chainExplorerBase(chainId, explorers)
}
