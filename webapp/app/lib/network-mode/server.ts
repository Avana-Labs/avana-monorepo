import "server-only"
import { cookies } from "next/headers"
import {
  DEFAULT_NETWORK_MODE,
  isNetworkModeDeployed,
  isNetworkModeRolloutEnabled,
  NETWORK_MODE_COOKIE,
  networkModeOfMarketSlug,
  parseNetworkMode,
  type NetworkModeId,
} from "./modes"

/**
 * The mode of the tab that sent this request, from the session cookie the tab keeps current.
 * Null when the rollout flag is off (the build's chain list applies as before).
 */
export async function readNetworkMode(): Promise<NetworkModeId | null> {
  if (!isNetworkModeRolloutEnabled()) return null
  try {
    const jar = await cookies()
    return parseNetworkMode(jar.get(NETWORK_MODE_COOKIE)?.value) ?? DEFAULT_NETWORK_MODE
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
