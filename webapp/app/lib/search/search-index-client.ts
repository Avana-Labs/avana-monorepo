import { currentNetworkMode, onNetworkModeChange } from "@/app/lib/network-mode/client"
import { NETWORK_MODE_COOKIE } from "@/app/lib/network-mode/modes"
import type { SearchIndex } from "./search-index-server"

/**
 * One read of the search index per network, shared: it starts when the pointer or the focus reaches the search trigger
 * (`prefetchSearchIndex`), so the search box opens on its results with no "Loading results" step (Josue, 23 Dec: "this
 * should never happen. ever").
 */
let cache: { key: string; promise: Promise<SearchIndex | null>; value?: SearchIndex } | null = null

/**
 * The index is per network: the mode on screen, else the cookie the Sandbox / Sepolia switch sets. A switch lands
 * in place (the header is not remounted), so the index read for the old network is dropped when the new one is on
 * screen and the next read is for the new network.
 */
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
    // The box was used on the old network: the new one is read at once, so the box opens on its results.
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
    }
  } catch {
    return null
  }
}

/** The network the index is read for; the search box drops results read for another one. */
export function searchIndexNetworkKey(): string {
  return networkKey()
}

/** The index for the current network, read once; a failed read is not kept, so the next call reads again. */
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

/** Starts the read ahead of the first open. */
export function prefetchSearchIndex(): void {
  void fetchSearchIndex()
}

/** The index already read for the current network, or null: lets the search box open on its results at once. */
export function readyClientSearchIndex(): SearchIndex | null {
  return cache?.key === networkKey() ? (cache.value ?? null) : null
}
