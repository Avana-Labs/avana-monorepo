import "server-only"
import type { MarketAddressKind } from "./book"
import { lookUpMarketAddress, type AddressLookup } from "./server"

function segment(value: string | undefined): string {
  if (!value) return ""
  try {
    return decodeURIComponent(value).toLowerCase()
  } catch {
    return value.toLowerCase()
  }
}

/** The page address a route's segments spell, in the book's form: lower case, a Loop page's debt as `?borrow=`. */
export function addressOfSegments(kind: MarketAddressKind, network: string, parts: readonly string[], debt?: string): string {
  const net = segment(network)
  const rest = parts.map(segment).join("/")
  if (kind === "earn") return `/earn/${net}/${rest}`
  if (kind === "asset") return `/borrow/${net}/borrowable/${rest}`
  if (kind === "pool") return `/borrow/${net}/collateral/${rest}`
  return `/leverage/${net}/${rest}?borrow=${segment(debt)}`
}

/** The market a route's address names on the tab's network (`lookUpMarketAddress`), and that address. */
export async function marketOfRoute(
  kind: MarketAddressKind,
  network: string,
  parts: readonly string[],
  debt?: string,
): Promise<AddressLookup & { path: string }> {
  const path = addressOfSegments(kind, network, parts, debt)
  if (kind === "loop" && !segment(debt)) return { found: false, otherNetwork: null, path }
  return { ...(await lookUpMarketAddress(kind, segment(network), path)), path }
}
