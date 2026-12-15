import type { Chain } from "viem"
import { base, mainnet } from "wagmi/chains"
import { chainIds, defaultChainKey, enabledChainKeys, walletChainName, type ChainKey } from "@/app/lib/chains"

/**
 * The app's two chains, Ethereum and Base, as the wallet sees them. The environment picks the network: each chain's id
 * comes from `chainIds()` and its RPC from `chainRpcUrl`. On mainnet they are wagmi's
 * `mainnet` and `base`; on any other network (the local forks, a testnet) the chain is built from env and keeps the name
 * "Ethereum" or "Base", so a wallet that does not know it can add it (`wallet_addEthereumChain`).
 */

const KNOWN: Readonly<Record<ChainKey, Chain>> = { ethereum: mainnet, base }

/**
 * The RPC of a chain on this network. In the browser it is the app's own relay (`/api/rpc/<chain>`), so the node's key
 * never ships in the page (16 Dec: the QuickNode URL was in the public bundle and burned the plan). On the server it is
 * the node itself, from RPC_ETHEREUM / RPC_BASE (or the older NEXT_PUBLIC_ names, read by a computed name so Next.js
 * never inlines them into a client bundle).
 */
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
  // The object viem's `defineChain` returns (its unused `extend` aside), built here so this first-load module does
  // not import the "viem" entry point and its error classes and hashes.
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

/** Ethereum then Base on this network. */
export const APP_CHAINS = enabledChainKeys().map(appChain) as [Chain, ...Chain[]]
export const APP_CHAIN_IDS: readonly number[] = APP_CHAINS.map((chain) => chain.id)

/** The chain the app opens on (Ethereum unless NEXT_PUBLIC_AVANA_CHAIN_ID says Base). */
export const TARGET_CHAIN = appChain(defaultChainKey())
export const TARGET_CHAIN_ID = TARGET_CHAIN.id
export const TARGET_CHAIN_NAME = TARGET_CHAIN.name
