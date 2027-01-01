import { currentNetworkMode, onNetworkModeChange } from "@/app/lib/network-mode/client"
import { NETWORK_MODE_COOKIE } from "@/app/lib/network-mode/modes"
import type { SearchIndex } from "./search-index-server"

let cache: { key: string; promise: Promise<SearchIndex | null>; value?: SearchIndex } | null = null

/** The index is per network: the mode on screen, else the cookie the Sandbox / Sepolia switch sets. */
function networkKey(): string {
  if (typeof document === "undefined") return ""
  const onScreen = currentNetworkMode()
  if (onScreen) return onScreen
  const prefix = `${NETWORK_MODE_COOKIE}=`
  return document.cookie.split(/;\s*/).find((part) => part.startsWith(prefix))?.slice(prefix.length) ?? ""
}

if (typeof window !== "undefined") {
  onNetworkModeChange(() => {
    if (!cache || cache.key === networkKey()) return
    cache = null
    void fetchSearchIndex()
  })
}

async function readSearchIndex(key: string, signal?: AbortSignal): Promise<SearchIndex | null> {
  try {
    // The network is in the address so the browser's short cache keeps one copy per network, never the other's.
    const url = key ? `/api/search-index?network=${encodeURIComponent(key)}` : "/api/search-index"
    const response = await fetch(url, { headers: { accept: "application/json" }, signal })
    if (!response.ok) return null
    const body = (await response.json()) as Partial<SearchIndex>
    return {
      pools: Array.isArray(body.pools) ? body.pools : [],
      assets: Array.isArray(body.assets) ? body.assets : [],
      lendMarkets: Array.isArray(body.lendMarkets) ? body.lendMarkets : [],
      loopMarkets: Array.isArray(body.loopMarkets) ? body.loopMarkets : [],
      tokens: Array.isArray(body.tokens) ? body.tokens : [],
    }
  } catch {
    return null
  }
}

export function searchIndexNetworkKey(): string {
  return networkKey()
}

export function fetchSearchIndex(): Promise<SearchIndex | null> {
  const key = networkKey()
  if (cache?.key === key) return cache.promise
  const entry: NonNullable<typeof cache> = { key, promise: Promise.resolve(null) }
  entry.promise = readSearchIndex(key).then((index) => {
    if (index) entry.value = index
    else if (cache === entry) cache = null
    return index
  })
  cache = entry
  return entry.promise
}

export function prefetchSearchIndex(): void {
  void fetchSearchIndex()
}

export function readyClientSearchIndex(): SearchIndex | null {
  return cache?.key === networkKey() ? (cache.value ?? null) : null
}
