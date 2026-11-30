import "server-only"
import { unstable_cache } from "next/cache"
import { fetchTokenPrices } from "./server-snapshot"
import { setCanonicalPrices } from "./canonical"
import { waitForServerSeed } from "@/app/lib/performance/server-seed"
import { reportServerFetchFailure } from "@/app/lib/detail-page/report-server-fetch-failure"

/**
 * Cross-request cache for the oracle round-trip. The root layout awaits the price seed on every
 * render; without this each request blocks on a fresh Convex query — a per-request TTFB tax.
 * Prices are decorative and tolerate a short staleness window, so serve a cached value and
 * revalidate in the background every 60s. The client overlay still refreshes live once mounted.
 * `fetchTokenPrices` reads no request-specific data (a plain Convex query), so it is cache-safe.
 */
const getCachedTokenPrices = unstable_cache(fetchTokenPrices, ["server-token-prices"], { revalidate: 60 })
const PRICE_SEED_MEMORY_TTL_MS = 2_000
let recentPriceSeed: { prices: Record<string, number>; expiresAt: number } | undefined
let pendingPriceSeed: Promise<Record<string, number>> | undefined

/**
 * Fetch the live oracle prices ONCE on the server: hydrate the server-side canonical store
 * (so server-rendered surfaces are live) AND return the price map (keys = lowercase symbol,
 * i.e. `priceKey` form) so the root layout can seed the client `TokenPricesContext` with it.
 *
 * This seed is what makes CLIENT-rendered prices (the lend list, borrow table, action pages)
 * live even though the realtime Convex subscription only mounts on authenticated product
 * routes — the client no longer depends on that subscription to escape the fixture. Returns an
 * empty map when no deployment is configured / it is unreachable (client falls back to fixture).
 */
export function loadServerTokenPrices(): Promise<Record<string, number>> {
  // Avoid reopening Next's cache for each wave of requests in the same burst.
  if (recentPriceSeed && recentPriceSeed.expiresAt > Date.now()) return Promise.resolve(recentPriceSeed.prices)
  pendingPriceSeed ??= readServerTokenPrices().finally(() => {
    pendingPriceSeed = undefined
  })
  return pendingPriceSeed
}

async function readServerTokenPrices(): Promise<Record<string, number>> {
  try {
    const prices = await waitForServerSeed(getCachedTokenPrices(), null)
    if (prices) {
      setCanonicalPrices(prices)
      recentPriceSeed = { prices, expiresAt: Date.now() + PRICE_SEED_MEMORY_TTL_MS }
      return prices
    }
  } catch (error) {
    // Leave the fixture in place; the client overlay still refreshes once mounted.
    reportServerFetchFailure("loadServerTokenPrices", error)
  }
  return {}
}
