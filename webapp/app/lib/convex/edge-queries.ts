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

/**
 * The reads Convex itself publishes to the CDN after each sample (edgeSnapshot.ts lists the same names): the browser
 * takes them from there alone and opens no subscription (public-reads.ts).
 */
export const PUBLISHED_READS: ReadonlySet<string> = new Set([
  "markets:listMarketSnapshots",
  "markets:listMarketVisuals",
  "hubAssets:list",
  "loop:markets",
  "deployments:explorers",
  "prices:getPriceSnapshot",
  "wallet/positions:borrowCatalog",
  "collateralMarkets:listLite",
  "collateralMarkets:listForWallet",
])

/**
 * What every page needs and rarely changes. Convex adds these answers to the explorers copy (`also`, by
 * {@link edgeSnapshotPath}), so all of them are one small file and one request. The routers and the swap contracts are
 * not among them: a wallet approves those addresses, so they come from Convex itself.
 */
export const CONFIG_READS: ReadonlySet<string> = new Set([
  "deployments:clocks",
  "frontendFee:getConfig",
  "fx:getFxRates",
  "prices:getPriceStatus",
])
export const CONFIG_COPY = "deployments:explorers"

/**
 * Public reads the browser takes from the CDN ALONE (/api/q), with the seconds one copy serves every visitor: what a
 * detail page and the Rewards page show to everyone alike. They were live subscriptions, so Convex ran each of them
 * again for every open tab at every sample (their queries read the sample's own row), and a leaderboard again for every
 * Rewards tab whenever any wallet earned a point. Now Convex answers each once per copy, whoever and however many read
 * it, and only for the pages somebody opens. The seconds follow how fast the data moves: addresses change with a
 * release, the oracle and the holders with a sample (5 minutes), transactions with the export pull (3 minutes). A tab in
 * use asks again at that pace, and each ask is a CDN request, so no read is asked more often than its data moves.
 */
export const EDGE_ONLY_READS: ReadonlyMap<string, number> = new Map([
  ["contractAddresses:listLendAddresses", 3_600],
  ["contractAddresses:listAssetAddresses", 3_600],
  ["contractAddresses:listPoolAddresses", 3_600],
  ["oracle:config", 300],
  ["holders:top", 300],
  ["hubAssets:allocationBySlug", 300],
  ["markets:getRecentTransactions", 180],
  ["wallet/rewards:leaderboard", 300],
  ["wallet/referrals:leaderboard", 300],
])

/** Seconds the CDN serves a copy before refreshing it in the background. */
export const EDGE_FRESH_SECONDS = 10
/** Seconds a stale copy may still be served while the refresh runs. */
export const EDGE_STALE_SECONDS = 300

/**
 * Where a public read's edge copy lives. With NEXT_PUBLIC_EDGE_BLOB_BASE (the public Blob store's address, no key in it)
 * the file Convex writes when the read changes (services/convex/convex/edgeSnapshot.ts), served by the nearest Vercel
 * edge; otherwise, and for a read Convex does not publish, the /api/q route.
 */
export function edgeQueryUrl(name: string, args: Record<string, unknown>): string {
  const base = process.env.NEXT_PUBLIC_EDGE_BLOB_BASE?.trim().replace(/\/+$/, "")
  if (base && (PUBLISHED_READS.has(name) || CONFIG_READS.has(name))) return `${base}/${edgeSnapshotPath(name, args)}`
  return apiQueryUrl(name, args)
}

/** A public read's CDN copy made on request by /api/q: one Convex call per copy, not per visitor. */
export function apiQueryUrl(name: string, args: Record<string, unknown>): string {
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
