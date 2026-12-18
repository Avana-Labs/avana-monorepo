/**
 * Public Convex reads that hold no user data and are the same for every visitor: /api/q serves them from Vercel's CDN
 * (a copy kept 10 s, refreshed in the background), so a page paints from the nearest edge in ~20-30 ms instead of
 * waiting ~40-60 ms for Convex's first websocket answer. Only names listed here are served.
 */
export const EDGE_QUERIES: ReadonlySet<string> = new Set([
  "prices:getPriceSnapshot",
  "prices:getPriceStatus",
  "markets:listMarketVisuals",
  "markets:listMarketSnapshots",
  "markets:getQuickStats",
  "markets:getLendSparklines",
  "markets:getMarketSnapshot",
  "markets:getPoolHeroSeries",
  "markets:getAssetHeroSeries",
  "hubAssets:list",
  "deployments:explorers",
  "collateralMarkets:listLite",
  "collateralMarkets:listForWallet",
  "loop:markets",
  "loop:market",
  "wallet/positions:borrowCatalog",
])

/** Seconds the CDN serves a copy before refreshing it in the background. */
export const EDGE_FRESH_SECONDS = 10
/** Seconds a stale copy may still be served while the refresh runs. */
export const EDGE_STALE_SECONDS = 300

/**
 * Where a public read's edge copy lives. With NEXT_PUBLIC_EDGE_BLOB_BASE (the public Blob store's address, no key in it)
 * the file Convex writes after each sample (services/convex/convex/edgeSnapshot.ts), served by the nearest Vercel edge;
 * otherwise the /api/q route.
 */
export function edgeQueryUrl(name: string, args: Record<string, unknown>): string {
  const base = process.env.NEXT_PUBLIC_EDGE_BLOB_BASE?.trim().replace(/\/+$/, "")
  if (base) return `${base}/${edgeSnapshotPath(name, args)}`
  return `/api/q?f=${encodeURIComponent(name)}&a=${encodeURIComponent(stableArgs(args))}`
}

/** Args JSON with sorted keys, so one read has one edge cache key whatever order the caller built them in. */
function stableArgs(args: Record<string, unknown>): string {
  return JSON.stringify(Object.fromEntries(Object.keys(args).sort().map((k) => [k, args[k]])))
}

/** Same as services/convex/convex/lib/edgeSnapshotPath.ts: keep the two in step. */
export function edgeSnapshotPath(name: string, args: Record<string, unknown>): string {
  const keys = Object.keys(args).sort()
  const suffix = keys.map((k) => `.${k}-${String(args[k])}`).join("")
  return `edge/${name.replace(":", "-")}${suffix}.json`
}
