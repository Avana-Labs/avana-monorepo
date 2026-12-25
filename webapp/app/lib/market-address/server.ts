import "server-only"
import { unstable_cache } from "next/cache"
import { api } from "@/convex/_generated/api"
import { isNoDeploymentError, scopedPublicConvexClient, type PublicReadClient } from "@/app/lib/convex/server-client"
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
import type { CollateralMarketDoc } from "@/app/lib/detail-page/collateral-bands"
import { feeTierOfMarketName } from "@/convex/lib/marketPaths"

/**
 * Seconds a chain's address book serves every render, on every server instance, before it is read again in the
 * background. An address changes only when a market is listed; a page whose address is not in the book yet reads the
 * chain once more before it is not found (`lookUpMarketAddress`).
 */
export const MARKET_ADDRESSES_FRESH_SECONDS = 300

const ADDRESS_BOOK_KEY = "market-addresses-v1"

/** The chain's three market lists, as addresses. Any failed read throws, so a partial book is never kept. */
async function readAddressBook(client: PublicReadClient, { strict }: { strict: boolean }): Promise<MarketAddressEntry[]> {
  const loops = client.query(api.loop.markets, {}) as Promise<ServerLoopMarketRow[]>
  const [rows, loopRows, docs] = await Promise.all([
    client.query(api.markets.listMarketSnapshots, {}) as Promise<ChainSnapshotRow[]>,
    strict ? loops : loops.catch(() => [] as ServerLoopMarketRow[]),
    client.query(api.collateralMarkets.list, {}) as unknown as Promise<CollateralMarketDoc[]>,
  ])
  const feeTiers = new Map(
    (docs ?? []).flatMap((doc) => {
      const tier = feeTierOfMarketName(doc.name)
      return tier ? [[doc.slug, tier] as const] : []
    }),
  )
  return chainMarketAddresses(rows ?? [], loopMarketsFromRows(loopRows ?? []), new Map(), feeTiers)
}

/** The chain's lists could not be read: a page shows that market data is unavailable, never "not found". */
export const MARKET_DATA_UNAVAILABLE = "Market data is unavailable. Please try again."

type BookRead = { entries: MarketAddressEntry[]; failed: boolean }

/**
 * The chain's addresses: from the shared copy (one read of the chain's lists every MARKET_ADDRESSES_FRESH_SECONDS,
 * whatever the number of page views), or read now when `fresh`. A failure of the shared read falls back to a read now;
 * `failed` when that read failed too (a chain with no deployment in this build is no failure: it has no markets).
 */
async function readChainAddresses({ fresh = false }: { fresh?: boolean } = {}): Promise<BookRead> {
  try {
    const { client, scopeKey } = await scopedPublicConvexClient()
    if (!client) return { entries: [], failed: false }
    let entries: MarketAddressEntry[] | null = null
    if (!fresh) {
      try {
        entries = await unstable_cache(() => readAddressBook(client, { strict: true }), [ADDRESS_BOOK_KEY, scopeKey], {
          revalidate: MARKET_ADDRESSES_FRESH_SECONDS,
        })()
      } catch {
        entries = null
      }
    }
    entries ??= await readAddressBook(client, { strict: false })
    installMarketAddresses(entries)
    return { entries, failed: false }
  } catch (error) {
    if (isNoDeploymentError(error)) return { entries: [], failed: false }
    reportServerFetchFailure("readChainAddresses", error)
    return { entries: [], failed: true }
  }
}

const loadChainBook = requestCache(async (): Promise<BookRead> => {
  const mode = await readNetworkMode()
  if (!mode || mode === "sandbox") return { entries: [], failed: false }
  return readChainAddresses()
})

/**
 * The request's chain market addresses, put in the book for this render; [] on Sandbox (its addresses are always in
 * the book) or when the chain's market list cannot be read. A page that writes market links on the server awaits it.
 */
export async function loadChainMarketAddresses(): Promise<MarketAddressEntry[]> {
  return (await loadChainBook()).entries
}

/** One read of the chain's lists now, once per request, for an address the shared copy does not hold. */
const loadFreshChainBook = requestCache(async (): Promise<BookRead> => readChainAddresses({ fresh: true }))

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
    if (network === "sepolia") await loadChainBook()
    let id = marketIdAt(kind, path)
    if (!id && network === "sepolia") {
      if ((await loadFreshChainBook()).failed) throw new Error(MARKET_DATA_UNAVAILABLE)
      id = marketIdAt(kind, path)
    }
    return id ? { found: true, id } : { found: false, otherNetwork: null }
  }
  if (network === "sepolia" && !isNetworkModeDeployed("ethereum-sepolia")) return { found: false, otherNetwork: null }
  if (network === "sepolia") await withNetworkMode("ethereum-sepolia", () => readChainAddresses())
  return { found: false, otherNetwork: marketIdAt(kind, path) ? network : null }
}
