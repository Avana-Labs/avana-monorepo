import type { Chain } from "viem"
import { base, mainnet } from "wagmi/chains"
import { chainIds, defaultChainKey, enabledChainKeys, walletChainName, type ChainKey } from "@/app/lib/chains"

/** The app's two chains, Ethereum and Base, as the wallet sees them. The environment picks the network: each chain's id comes from `chainIds()` and its RPC from `chainRpcUrl`. */

const KNOWN: Readonly<Record<ChainKey, Chain>> = { ethereum: mainnet, base }

/** The RPC of a chain on this network. */
export function chainRpcUrl(key: ChainKey): string | undefined {
  if (typeof window !== "undefined") return `${window.location.origin}/api/rpc/${key}`
  const env = process.env as Record<string, string | undefined>
  const name = key === "ethereum" ? "RPC_ETHEREUM" : "RPC_BASE"
  const url = env[name]?.trim() || env[["NEXT", "PUBLIC", name].join("_")]
  return url?.trim() || undefined
}

export function appChain(key: ChainKey): Chain {
  const id = chainIds()[key]
  const rpc = chainRpcUrl(key)
  const known = KNOWN[key]
  if (id === known.id) return rpc ? { ...known, rpcUrls: { ...known.rpcUrls, default: { http: [rpc] } } } : known
  // The object viem's `defineChain` returns (its unused `extend` aside), built here so this first-load module does not import the "viem" entry point and its error classes and hashes.
  return {
    formatters: undefined,
    fees: undefined,
    serializers: undefined,
    id,
    name: walletChainName(key),
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: rpc ? [rpc] : [] } },
  }
}

export const APP_CHAINS = enabledChainKeys().map(appChain) as [Chain, ...Chain[]]
export const APP_CHAIN_IDS: readonly number[] = APP_CHAINS.map((chain) => chain.id)

export const TARGET_CHAIN = appChain(defaultChainKey())
export const TARGET_CHAIN_ID = TARGET_CHAIN.id
export const TARGET_CHAIN_NAME = TARGET_CHAIN.name
