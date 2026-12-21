import "server-only"
import type { ChainKey } from "@/app/lib/chains"

/**
 * A chain's node URL on the server: RPC_ETHEREUM / RPC_BASE, never sent to the browser. The NEXT_PUBLIC_ names are read
 * as a fallback until the deployment moves its key to the server-only name.
 */
export function serverRpcUrl(key: ChainKey): string | undefined {
  const url =
    key === "ethereum"
      ? process.env.RPC_ETHEREUM?.trim() || process.env.NEXT_PUBLIC_RPC_ETHEREUM
      : process.env.RPC_BASE?.trim() || process.env.NEXT_PUBLIC_RPC_BASE
  return url?.trim() || undefined
}

/**
 * The node URLs in the order to try them: the variable may list several, comma-separated, a free endpoint first and
 * the paid one last, so (RPC_ETHEREUM_FREE / RPC_BASE_FREE, keyless, go first)
 * so the paid plan serves only what the free one refuses or fails.
 */
export function serverRpcUrls(key: ChainKey): string[] {
  const free = key === "ethereum" ? process.env.RPC_ETHEREUM_FREE : process.env.RPC_BASE_FREE
  return [free ?? "", serverRpcUrl(key) ?? ""].join(",").split(",").map((u) => u.trim()).filter(Boolean)
}

/** The keyless free node(s) alone (RPC_ETHEREUM_FREE / RPC_BASE_FREE): what the relay uses when the paid node is off. */
export function serverFreeRpcUrls(key: ChainKey): string[] {
  const free = key === "ethereum" ? process.env.RPC_ETHEREUM_FREE : process.env.RPC_BASE_FREE
  return (free ?? "").split(",").map((u) => u.trim()).filter(Boolean)
}
