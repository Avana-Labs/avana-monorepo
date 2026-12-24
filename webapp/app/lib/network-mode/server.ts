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

/**
 * Runs `read` with every `readNetworkMode` inside it answering `mode`. The session cookie is shared by the browser's
 * tabs (each tab writes its own mode on load and focus), so a background tab's fetch can carry another tab's mode: a
 * route the client tells its tab's mode (the search index) reads that network, not the last-focused tab's.
 */
export function withNetworkMode<T>(mode: NetworkModeId, read: () => Promise<T>): Promise<T> {
  return namedMode.run(mode, read)
}

/** The mode a tab with none of its own opens on, by the head script's rule (`networkModeBootstrapScript`, `first`). */
function newTabMode(lastChainMode: string | undefined): NetworkModeId {
  const last = parseNetworkMode(lastChainMode)
  return last && isNetworkModeDeployed(last) ? last : DEFAULT_NETWORK_MODE
}

/**
 * The mode of the tab that sent this request, from the session cookie the tab keeps current (or the mode a route
 * named, `withNetworkMode`). Null when the rollout flag is off (the build's chain list applies as before).
 */
export async function readNetworkMode(): Promise<NetworkModeId | null> {
  if (!isNetworkModeRolloutEnabled()) return null
  const named = namedMode.getStore()
  if (named) return named
  try {
    const jar = await cookies()
    return parseNetworkMode(jar.get(NETWORK_MODE_COOKIE)?.value) ?? newTabMode(jar.get(LAST_CHAIN_MODE_COOKIE)?.value)
  } catch {
    // Outside a request (build-time prerender): the default mode.
    return DEFAULT_NETWORK_MODE
  }
}

/**
 * The network a market address belongs to when this tab's mode has no such market: a Sepolia market's link opened in
 * a Sandbox tab, where every new visitor starts. The page then opens the market on its own network instead of a 404
 * (`OpenInNetwork`). Null when the address is this mode's own, names no chain, or names one this build does not serve.
 */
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
