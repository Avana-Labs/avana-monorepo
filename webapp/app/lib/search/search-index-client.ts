import type { SearchIndex } from "./search-index-server"

export async function fetchSearchIndex(signal?: AbortSignal): Promise<SearchIndex | null> {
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
