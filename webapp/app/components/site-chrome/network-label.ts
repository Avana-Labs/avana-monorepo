"use client"

import { networkMenuLabel, useNetworkMenu } from "@/app/lib/network-mode/use-network-menu"

/** The short label in the header: "Sepolia" for Ethereum Sepolia, the full name otherwise. */
const SHORT_LABELS: Record<string, string> = { "ethereum-sepolia": "Sepolia" }

export function useNetworkTriggerLabel(): string {
  const network = useNetworkMenu()
  return SHORT_LABELS[network.current] ?? networkMenuLabel(network.options, network.current)
}

/** The current network's block explorer, for More → Explorer (Sandbox and Anvil open Etherscan Sepolia). */
const EXPLORERS: Record<string, string> = {
  "base-sepolia": "https://sepolia.basescan.org",
  Base: "https://basescan.org",
  Ethereum: "https://etherscan.io",
}

export function explorerHrefFor(code: string): string {
  return EXPLORERS[code] ?? "https://sepolia.etherscan.io"
}
