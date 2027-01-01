import type { ChainKey } from "@/app/lib/chains"

/** The RPC of a chain on this network. */
export function chainRpcUrl(key: ChainKey): string | undefined {
  if (typeof window !== "undefined") return `${window.location.origin}/api/rpc/${key}`
  const env = process.env as Record<string, string | undefined>
  const name = key === "ethereum" ? "RPC_ETHEREUM" : "RPC_BASE"
  const url = env[name]?.trim() || env[["NEXT", "PUBLIC", name].join("_")]
  return url?.trim() || undefined
}
