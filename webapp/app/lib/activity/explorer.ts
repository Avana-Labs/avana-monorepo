// Explorer URLs with no React or Convex import, so light screens (the live chain lines) do not pull the Convex runtime.

/** A transaction's page on a block explorer. */
export function explorerTxUrl(explorerBase: string, txHash: string) {
  return `${explorerBase.replace(/\/+$/, "")}/tx/${txHash.toLowerCase()}`
}

/** The explorer's own name for its button: Etherscan on its hosts, else the generic "explorer". */
export function explorerButtonLabel(explorerBase: string) {
  try {
    if (/(^|\.)etherscan\.io$/.test(new URL(explorerBase).hostname)) return "View on Etherscan"
  } catch {
    // Not a URL: the generic label.
  }
  return "View on explorer"
}

/**
 * The public block explorer of each network the app runs on, by chain id. Used until services/convex answers and when
 * a deployment names none, so a receipt links to the explorer from its first render. A local chain (Anvil) has none.
 */
const PUBLIC_EXPLORERS: Readonly<Record<number, string>> = {
  1: "https://etherscan.io",
  11155111: "https://sepolia.etherscan.io",
  8453: "https://basescan.org",
  84532: "https://sepolia.basescan.org",
}

/** The block explorer of `chainId`: its deployment's (an https URL), else the network's public one, else null. */
export function chainExplorerBase(
  chainId: number | null,
  deployments: readonly { chainId: number; explorerUrl: string | null }[] | undefined,
): string | null {
  if (chainId === null) return null
  const deployed = deployments?.find((entry) => entry.chainId === chainId)?.explorerUrl ?? null
  if (deployed && /^https:\/\//.test(deployed)) return deployed
  return PUBLIC_EXPLORERS[chainId] ?? null
}
