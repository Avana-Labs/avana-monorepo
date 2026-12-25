import "server-only"
import { unstable_cache } from "next/cache"
import { fetchTokenPrices } from "./server-snapshot"
import { scopedPublicConvexClient } from "@/app/lib/convex/server-client"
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
const PRICE_SEED_MEMORY_TTL_MS = 2_000
type Seed = { prices: Record<string, number>; expiresAt: number }
// Per network mode (Sandbox prices are the Sandbox snapshot's; a chain mode's are its deployment's).
const recentPriceSeed = new Map<string, Seed>()
const pendingPriceSeed = new Map<string, Promise<Record<string, number>>>()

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
export async function loadServerTokenPrices(): Promise<Record<string, number>> {
  // The mode is read outside the cross-request cache, which cannot read cookies.
  const { client, scopeKey } = await scopedPublicConvexClient()
  // Avoid reopening Next's cache for each wave of requests in the same burst.
  const recent = recentPriceSeed.get(scopeKey)
  // A process clock, not Date.now(): the root layout runs this, and Next refuses the wall clock while it prerenders.
  if (recent && recent.expiresAt > performance.now()) return recent.prices
  let pending = pendingPriceSeed.get(scopeKey)
  if (!pending) {
    pending = readServerTokenPrices(scopeKey, () =>
      scopeKey === "sandbox" ? readSandboxTokenPrices(() => fetchTokenPrices(client)) : fetchTokenPrices(client),
    ).finally(() => {
      pendingPriceSeed.delete(scopeKey)
    })
    pendingPriceSeed.set(scopeKey, pending)
  }
  return pending
}

/**
 * Sandbox mode: the live prices the in-browser engine also uses (DefiLlama, 1.5s timeout), so the server render
 * matches what the engine shows once it runs; the captured snapshot only when the provider is unreachable.
 */
async function readSandboxTokenPrices(snapshot: () => Promise<Record<string, number> | null>) {
  let prices: Record<string, number> | null = null
  try {
    const { fetchLiveTokenPrices } = await import("@sandbox/app/lib/prices/server-snapshot")
    prices = await fetchLiveTokenPrices()
  } catch (error) {
    reportServerFetchFailure("readSandboxTokenPrices", error)
  }
  prices ??= await snapshot()
  return withSandboxStockPrices(prices)
}

/**
 * Tokenized stocks (GOOGL, AAPL, SPCX…) have no oracle quote: the client overlays live ones later, so the server seed
 * takes the registry baseline the Sandbox engine values them at. Without it the Lend list priced them NaN.
 */
async function withSandboxStockPrices(prices: Record<string, number> | null): Promise<Record<string, number> | null> {
  const { registryBaselinePrices, registryStockPriceIds } = await import("@sandbox/app/lib/tokens/registry")
  const out: Record<string, number> = { ...(prices ?? {}) }
  // The live quotes the browser overlays (/api/stock-prices), so the first paint already reads them.
  let live: Record<string, number> = {}
  try {
    const { fetchStockTickerPrices } = await import("@/app/api/stock-prices/fetch-stock-prices")
    // Never holds the page: past 1.5 s the registry baseline stands and the browser's overlay takes over.
    live = await Promise.race([
      fetchStockTickerPrices(),
      new Promise<Record<string, number>>((resolve) => setTimeout(() => resolve({}), 1_500)),
    ])
  } catch (error) {
    reportServerFetchFailure("withSandboxStockPrices", error)
  }
  for (const [symbol, ticker] of Object.entries(registryStockPriceIds())) {
    const price = live[ticker.toUpperCase()]
    if (typeof price === "number" && Number.isFinite(price) && price > 0) out[symbol.toLowerCase()] = price
  }
  for (const [symbol, price] of Object.entries(registryBaselinePrices())) {
    const key = symbol.toLowerCase()
    if (!(key in out) && Number.isFinite(price) && price > 0) out[key] = price
  }
  return Object.keys(out).length > 0 ? out : null
}

async function readServerTokenPrices(
  scopeKey: string,
  read: () => Promise<Record<string, number> | null>,
): Promise<Record<string, number>> {
  try {
    const cached = unstable_cache(read, ["server-token-prices", scopeKey], { revalidate: 60 })
    const prices = await waitForServerSeed(cached(), null)
    if (prices) {
      setCanonicalPrices(prices)
      recentPriceSeed.set(scopeKey, { prices, expiresAt: performance.now() + PRICE_SEED_MEMORY_TTL_MS })
      return prices
    }
  } catch (error) {
    // Leave the fixture in place; the client overlay still refreshes once mounted.
    reportServerFetchFailure("loadServerTokenPrices", error)
  }
  return {}
}
