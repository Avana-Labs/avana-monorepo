import "server-only"
import { chainIds, type ChainKey } from "@/app/lib/chains"
import { PUBLIC_NODES } from "@/lib/public-nodes.mjs"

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
 * The keyless free node(s) of a chain: RPC_ETHEREUM_FREE / RPC_BASE_FREE (comma-separated) when set, else the public
 * nodes the browser reads from (lib/public-nodes.mjs), so a deployment without those variables still asks a free node
 * before the paid one.
 */
export function serverFreeRpcUrls(key: ChainKey): string[] {
  const named = (key === "ethereum" ? process.env.RPC_ETHEREUM_FREE : process.env.RPC_BASE_FREE) ?? ""
  const urls = named.split(",").map((u) => u.trim()).filter(Boolean)
  return urls.length > 0 ? urls : [...(PUBLIC_NODES[chainIds()[key]] ?? [])]
}

/**
 * The node URLs in the order to try them: the free node(s) first and the paid one (which may itself list several,
 * comma-separated) last, so the paid plan serves only what the free ones refuse or fail.
 */
export function serverRpcUrls(key: ChainKey): string[] {
  const paid = (serverRpcUrl(key) ?? "").split(",").map((u) => u.trim()).filter(Boolean)
  const free = serverFreeRpcUrls(key)
  return [...free, ...paid.filter((url) => !free.includes(url))]
}
