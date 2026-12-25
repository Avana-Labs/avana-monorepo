import "server-only"
import { api } from "@/convex/_generated/api"
import { isNoDeploymentError, publicConvexClient } from "@/app/lib/convex/server-client"
import { requestCache } from "@/app/lib/detail-page/request-cache"
import { reportServerFetchFailure } from "@/app/lib/detail-page/report-server-fetch-failure"
import { loopMarketsFromRows, type ServerLoopMarketRow } from "@/app/lib/loop-system/data"
import { readNetworkMode, withNetworkMode } from "@/app/lib/network-mode/server"
import { isNetworkModeDeployed } from "@/app/lib/network-mode/modes"
import {
  addressNetworkOfMode,
  installMarketAddresses,
  marketIdAt,
  type AddressNetwork,
  type MarketAddressEntry,
  type MarketAddressKind,
} from "./book"
import { chainMarketAddresses, type ChainSnapshotRow } from "./chain-addresses"
import { fetchCollateralMarketDocs } from "@/app/lib/detail-page/collateral-bands-server"
import { feeTierOfMarketName } from "@/convex/lib/marketPaths"

async function readChainAddresses(): Promise<MarketAddressEntry[]> {
  const client = publicConvexClient()
  if (!client) return []
  try {
    const [rows, loopRows, docs] = await Promise.all([
      client.query(api.markets.listMarketSnapshots, {}) as Promise<ChainSnapshotRow[]>,
      (client.query(api.loop.markets, {}) as Promise<ServerLoopMarketRow[]>).catch(() => [] as ServerLoopMarketRow[]),
      fetchCollateralMarketDocs(client),
    ])
    const loopPaths = new Map(loopRows.flatMap((row) => (row.path ? [[row.slug, row.path] as const] : [])))
    const feeTiers = new Map(docs.flatMap((doc) => {
      const tier = feeTierOfMarketName(doc.name)
      return tier ? [[doc.slug, tier] as const] : []
    }))
    const entries = chainMarketAddresses(rows ?? [], loopMarketsFromRows(loopRows ?? []), loopPaths, feeTiers)
    installMarketAddresses(entries)
    return entries
  } catch (error) {
    if (!isNoDeploymentError(error)) reportServerFetchFailure("readChainAddresses", error)
    return []
  }
}

/**
 * The request's chain market addresses, put in the book for this render; [] on Sandbox (its addresses are always in
 * the book) or when the chain's market list cannot be read. A page that writes market links on the server awaits it.
 */
export const loadChainMarketAddresses = requestCache(async (): Promise<MarketAddressEntry[]> => {
  const mode = await readNetworkMode()
  if (!mode || mode === "sandbox") return []
  return readChainAddresses()
})

export type AddressLookup =
  | { found: true; id: string }
  | { found: false; otherNetwork: AddressNetwork | null }

/**
 * The market at a readable address. The address never switches the network: an address of the other network is not
 * found here, with that network named when the address is one of its markets.
 */
export async function lookUpMarketAddress(kind: MarketAddressKind, network: string, path: string): Promise<AddressLookup> {
  const current = addressNetworkOfMode(await readNetworkMode())
  if (network !== "sandbox" && network !== "sepolia") return { found: false, otherNetwork: null }
  if (network === current || (current === null && network === "sepolia")) {
    if (network === "sepolia") await loadChainMarketAddresses()
    const id = marketIdAt(kind, path)
    return id ? { found: true, id } : { found: false, otherNetwork: null }
  }
  if (network === "sepolia" && !isNetworkModeDeployed("ethereum-sepolia")) return { found: false, otherNetwork: null }
  if (network === "sepolia") await withNetworkMode("ethereum-sepolia", readChainAddresses)
  return { found: false, otherNetwork: marketIdAt(kind, path) ? network : null }
}
