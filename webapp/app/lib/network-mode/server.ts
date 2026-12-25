import "server-only"
import { AsyncLocalStorage } from "node:async_hooks"
import { cookies } from "next/headers"
import {
  DEFAULT_NETWORK_MODE,
  isNetworkModeDeployed,
  isNetworkModeRolloutEnabled,
  LAST_CHAIN_MODE_COOKIE,
  NETWORK_MODE_COOKIE,
  networkModeOfMarketSlug,
  parseNetworkMode,
  type NetworkModeId,
} from "./modes"

/** A mode a route handler names for its own reads (`withNetworkMode`), ahead of the shared cookie. */
const namedMode = new AsyncLocalStorage<NetworkModeId>()

/** The session cookie is shared by the browser's tabs (each tab writes its own mode on load and focus), so a background tab's fetch can carry another tab's mode: a route the client tells its tab's mode (the search index) reads that network, not the last-focused tab's. */
export function withNetworkMode<T>(mode: NetworkModeId, read: () => Promise<T>): Promise<T> {
  return namedMode.run(mode, read)
}

function newTabMode(lastChainMode: string | undefined): NetworkModeId {
  const last = parseNetworkMode(lastChainMode)
  return last && isNetworkModeDeployed(last) ? last : DEFAULT_NETWORK_MODE
}

/** The mode of the tab that sent this request, from the session cookie the tab keeps current (or the mode a route named, `withNetworkMode`). */
export async function readNetworkMode(): Promise<NetworkModeId | null> {
  if (!isNetworkModeRolloutEnabled()) return null
  const named = namedMode.getStore()
  if (named) return named
  try {
    const jar = await cookies()
    return parseNetworkMode(jar.get(NETWORK_MODE_COOKIE)?.value) ?? newTabMode(jar.get(LAST_CHAIN_MODE_COOKIE)?.value)
  } catch {
    return DEFAULT_NETWORK_MODE
  }
}

export async function networkOfMissingMarket(routeId: string): Promise<NetworkModeId | null> {
  const current = await readNetworkMode()
  if (current === null) return null
  let slug = routeId
  try {
    slug = decodeURIComponent(routeId)
  } catch {
    // A malformed escape: the address is read as given.
  }
  const owner = networkModeOfMarketSlug(slug)
  if (!owner || owner === current || !isNetworkModeDeployed(owner)) return null
  return /^https?:\/\//.test(process.env.NEXT_PUBLIC_CONVEX_URL ?? "") ? owner : null
}

export async function isSandboxRequest(): Promise<boolean> {
  return (await readNetworkMode()) === "sandbox"
}
