"use client"

import { useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { chainIds } from "@/app/lib/chains"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { networkModeFor } from "@/app/lib/network-mode/modes"
import { useActiveChainKey } from "@/app/lib/web3/active-chain"

/** A transaction hash a chain can have mined: 0x and 64 hex digits. */
export const REAL_TX_HASH = /^0x[0-9a-fA-F]{64}$/

/** A hash no chain mined (a simulated Sandbox transaction or a session row's id). */
export function isSimulatedTxHash(txHash: string) {
  return !REAL_TX_HASH.test(txHash)
}

/**
 * The in-app receipt page of a transaction. One route serves every mode: Sandbox reads the tab's Sandbox engine, so
 * a simulated hash is encoded to stay one path segment.
 */
export function transactionReceiptPath(txHash: string) {
  return `/transactions/${encodeURIComponent(txHash)}`
}

export type ReceiptLink = { href: string; external: boolean }

/**
 * Where an activity row opens its receipt: in Sandbox, the in-app receipt page (every Sandbox hash is simulated); in a
 * chain mode, the active network's block explorer for a mined hash. Null when there is nowhere to go: an empty hash,
 * a hash no chain mined, or a network without a public explorer (Anvil).
 */
export function activityReceiptLink(
  txHash: string,
  { sandbox, explorerBase }: { sandbox: boolean; explorerBase: string | null },
): ReceiptLink | null {
  if (!txHash) return null
  if (sandbox) return { href: transactionReceiptPath(txHash), external: false }
  if (isSimulatedTxHash(txHash) || !explorerBase) return null
  return { href: `${explorerBase.replace(/\/+$/, "")}/tx/${txHash.toLowerCase()}`, external: true }
}

/**
 * The block explorer of the tab's chain (services/convex `deployments.explorers`), e.g. https://sepolia.etherscan.io
 * on Ethereum Sepolia; null in Sandbox, on a chain without one (Anvil) and while loading. Call it under a Convex
 * provider.
 */
export function useActiveChainExplorerBase(): string | null {
  const mode = useNetworkMode()
  const activeChainKey = useActiveChainKey()
  const sandbox = mode === "sandbox"
  const chainId = mode ? networkModeFor(mode).chainId : chainIds()[activeChainKey]
  const explorers = useQuery(api.deployments.explorers, sandbox || chainId === undefined ? "skip" : {})
  const base = explorers?.find((entry) => entry.chainId === chainId)?.explorerUrl ?? null
  return base && /^https:\/\//.test(base) ? base : null
}
