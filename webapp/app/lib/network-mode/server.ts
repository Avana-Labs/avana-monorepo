import "server-only"
import { cookies } from "next/headers"
import {
  DEFAULT_NETWORK_MODE,
  isNetworkModeRolloutEnabled,
  NETWORK_MODE_COOKIE,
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

export async function isSandboxRequest(): Promise<boolean> {
  return (await readNetworkMode()) === "sandbox"
}
