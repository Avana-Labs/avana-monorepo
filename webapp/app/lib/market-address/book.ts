/**
 * Every market page's readable address (services/convex/convex/lib/marketPaths.ts), by the market's id:
 *   Earn          /earn/<network>/<token>
 *   Borrow token  /borrow/<network>/borrowable/<spoke>/<token>
 *   Borrow pool   /borrow/<network>/collateral/<spoke>/<pair>
 *   Loop          /loop/<network>/<spoke>/<pair>?borrow=<debt>
 *
 * The Sandbox's addresses are fixed (sandbox-addresses.ts). A chain's are held as last listed (sepolia-addresses.ts);
 * the root layout adds the ones listed since (`MarketAddressesInstaller`). Sandbox ids and chain ids never meet ("sepolia-…" against "usdc"), and
 * neither do their addresses (the network segment), so the one book holds both networks.
 */
import { SANDBOX_MARKET_ADDRESSES } from "./sandbox-addresses"
import { SEPOLIA_MARKET_ADDRESSES } from "./sepolia-addresses"

export type MarketAddressKind = "earn" | "asset" | "pool" | "loop"

export type MarketAddressEntry = { kind: MarketAddressKind; id: string; path: string }

/** The two networks an address names. */
export type AddressNetwork = "sandbox" | "sepolia"

const LIST_PAGE: Readonly<Record<MarketAddressKind, string>> = { earn: "/earn", asset: "/borrow", pool: "/borrow", loop: "/loop" }

const byId = new Map<string, string>()
const byPath = new Map<string, string>()
let version = 0

const idKey = (kind: MarketAddressKind, id: string) => `${kind}:${id.toLowerCase()}`
const pathKey = (kind: MarketAddressKind, path: string) => `${kind}:${path.toLowerCase()}`

/** Adds addresses to the book; an address already held keeps the market that first had it. */
export function installMarketAddresses(entries: readonly MarketAddressEntry[]): void {
  for (const entry of entries) {
    const id = idKey(entry.kind, entry.id)
    if (byId.get(id) !== entry.path) version += 1
    byId.set(id, entry.path)
    const key = pathKey(entry.kind, entry.path)
    if (!byPath.has(key)) byPath.set(key, entry.id)
  }
}

/** Grows each time the book learns an address, so a list made from it knows when to be made again. */
export function marketAddressVersion(): number {
  return version
}

/** Every address the book holds, ids in lower case. */
export function marketAddressEntries(): MarketAddressEntry[] {
  return [...byId].map(([key, path]) => {
    const at = key.indexOf(":")
    return { kind: key.slice(0, at) as MarketAddressKind, id: key.slice(at + 1), path }
  })
}

installMarketAddresses(SANDBOX_MARKET_ADDRESSES)
installMarketAddresses(SEPOLIA_MARKET_ADDRESSES)

function decoded(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** A market's page, or its product's list page while the book does not know the market. */
export function marketHref(kind: MarketAddressKind, id: string): string {
  return byId.get(idKey(kind, decoded(id))) ?? LIST_PAGE[kind]
}

/** A market's page, or null while the book does not know the market. */
export function knownMarketHref(kind: MarketAddressKind, id: string): string | null {
  return byId.get(idKey(kind, decoded(id))) ?? null
}

/** The market at an address (its path, with `?borrow=` for a Loop page), or null. */
export function marketIdAt(kind: MarketAddressKind, path: string): string | null {
  return byPath.get(pathKey(kind, path)) ?? null
}

export const isAddressNetwork = (value: string): value is AddressNetwork => value === "sandbox" || value === "sepolia"

/** The address network of a network mode: Sandbox, or the chain mode of Ethereum Sepolia; null for any other. */
export function addressNetworkOfMode(mode: string | null | undefined): AddressNetwork | null {
  if (mode === "sandbox") return "sandbox"
  if (mode === "ethereum-sepolia") return "sepolia"
  return null
}

/**
 * The address a link written in an older form points at today: `/earn/assets/<id>`, `/borrow/assets/<id>`,
 * `/borrow/collateral/<id>`, `/loop/markets/<id>` (query and hash kept, a Loop page's `?borrow=` first). Any other
 * link comes back as it is; a market the book does not know opens its product's list page.
 */
export function readableMarketHref(href: string): string {
  const match = href.match(/^\/(earn\/assets|borrow\/assets|borrow\/collateral|loop\/markets)\/([^/?#]+)([?#].*)?$/)
  if (!match) return href
  const kind: MarketAddressKind =
    match[1] === "earn/assets" ? "earn" : match[1] === "borrow/assets" ? "asset" : match[1] === "borrow/collateral" ? "pool" : "loop"
  const path = knownMarketHref(kind, match[2]!)
  if (!path) return LIST_PAGE[kind]
  const rest = match[3] ?? ""
  if (!rest) return path
  if (rest.startsWith("#")) return `${path}${rest}`
  return path.includes("?") ? `${path}&${rest.slice(1)}` : `${path}${rest}`
}
