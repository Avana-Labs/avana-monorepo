import type { PublicClient } from "viem"
import { chainIds, enabledChainKeys, type ChainKey } from "@/app/lib/chains"
import { chainRpcUrl } from "@/app/lib/web3/chain-rpc-url"

/** The ids of the chains `wagmi/chains` names for each key: their definitions carry a default RPC. */
const KNOWN_IDS: Readonly<Record<ChainKey, number>> = { ethereum: 1, base: 8453 }

/**
 * Whether the app reads this chain: one of its chains (`APP_CHAINS`), with an RPC. `chainPublicClient` answers null
 * exactly when this is false. Its own module, free of viem's client and chain definitions, so a page that only asks
 * (a Sandbox page, a guest's) never loads the reader.
 */
export function hasChainRpc(chainId: number): boolean {
  const ids = chainIds()
  const key = enabledChainKeys().find((k) => ids[k] === chainId)
  // A known chain without its own RPC keeps the definition's default one (`appChain`).
  return key !== undefined && (chainRpcUrl(key) !== undefined || chainId === KNOWN_IDS[key])
}

type ReadClientModule = typeof import("./public-client")

let readClients: Promise<ReadClientModule> | null = null
let loaded: ReadClientModule | null = null

/** The read client module (viem's client, its transports and actions), loaded the first time a chain is read. */
export function loadReadClients(): Promise<ReadClientModule> {
  if (!readClients) {
    const load = import("./public-client").then((module) => {
      loaded = module
      return module
    })
    readClients = load
    load.catch(() => {
      if (readClients === load) readClients = null
    })
  }
  return readClients
}

/** The chain's read client (`chainPublicClient`), with its code loaded on first use; null as there. */
export async function loadChainPublicClient(chainId: number): Promise<PublicClient | null> {
  return (await loadReadClients()).chainPublicClient(chainId)
}

/** The read client module once it has loaded, for what must answer at once (a failed read's kind); null before. */
export function loadedReadClients(): ReadClientModule | null {
  return loaded
}
