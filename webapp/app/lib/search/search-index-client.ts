import { NETWORK_MODE_COOKIE } from "@/app/lib/network-mode/modes"
import type { SearchIndex } from "./search-index-server"

/**
 * One read of the search index per network, shared: the page reads it while idle (`prefetchSearchIndex`), so the
 * search box opens on its results with no "Loading results" step (Josue, 23 Dec: "this should never happen. ever").
 */
let cache: { key: string; promise: Promise<SearchIndex | null>; value?: SearchIndex } | null = null

/** The index is per network: the Sandbox / Sepolia switch sets this cookie. */
function networkKey(): string {
  if (typeof document === "undefined") return ""
  const prefix = `${NETWORK_MODE_COOKIE}=`
  return document.cookie.split(/;\s*/).find((part) => part.startsWith(prefix))?.slice(prefix.length) ?? ""
}

async function readSearchIndex(signal?: AbortSignal): Promise<SearchIndex | null> {
  try {
    const response = await fetch("/api/search-index", { headers: { accept: "application/json" }, signal })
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

/** The index for the current network, read once; a failed read is not kept, so the next call reads again. */
export function fetchSearchIndex(): Promise<SearchIndex | null> {
  const key = networkKey()
  if (cache?.key === key) return cache.promise
  const entry: NonNullable<typeof cache> = { key, promise: Promise.resolve(null) }
  entry.promise = readSearchIndex().then((index) => {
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
