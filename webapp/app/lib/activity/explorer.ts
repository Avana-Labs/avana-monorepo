export function explorerTxUrl(explorerBase: string, txHash: string) {
  return `${explorerBase.replace(/\/+$/, "")}/tx/${txHash.toLowerCase()}`
}

export function explorerButtonLabel(explorerBase: string) {
  try {
    if (/(^|\.)etherscan\.io$/.test(new URL(explorerBase).hostname)) return "View on Etherscan"
  } catch {
    // Not a URL: the generic label.
  }
  return "View on explorer"
}

/** The explorer's own name, for a short link: "https://sepolia.etherscan.io" → "Etherscan", "https://basescan.org" → "Basescan". */
export function explorerName(explorerBase: string) {
  try {
    const host = new URL(explorerBase).hostname.split(".")
    const name = host.length > 2 ? host[host.length - 2]! : host[0]!
    return name.charAt(0).toUpperCase() + name.slice(1)
  } catch {
    return "Explorer"
  }
}

const PUBLIC_EXPLORERS: Readonly<Record<number, string>> = {
  1: "https://etherscan.io",
  11155111: "https://sepolia.etherscan.io",
  8453: "https://basescan.org",
  84532: "https://sepolia.basescan.org",
}

export function chainExplorerBase(
  chainId: number | null,
  deployments: readonly { chainId: number; explorerUrl: string | null }[] | undefined,
): string | null {
  if (chainId === null) return null
  const deployed = deployments?.find((entry) => entry.chainId === chainId)?.explorerUrl ?? null
  if (deployed && /^https:\/\//.test(deployed)) return deployed
  return PUBLIC_EXPLORERS[chainId] ?? null
}
