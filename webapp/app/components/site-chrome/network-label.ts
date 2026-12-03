/** The current network's block explorer, for Settings → Resources → Explorer (Sandbox and Anvil open Etherscan Sepolia). */
const EXPLORERS: Record<string, string> = {
  "base-sepolia": "https://sepolia.basescan.org",
  Base: "https://basescan.org",
  Ethereum: "https://etherscan.io",
}

export function explorerHrefFor(code: string): string {
  return EXPLORERS[code] ?? "https://sepolia.etherscan.io"
}
