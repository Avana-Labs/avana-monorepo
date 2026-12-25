import { ConvexHttpClient } from "convex/browser"

type Market = { scope: string; slug: string; symbol: string; venueLabel?: string; path?: string }

let catalog: Promise<Market[]> | undefined

/** Resolve deployment-specific market links from the same catalog the app reads. */
export function deployedMarkets(): Promise<Market[]> {
  const url = process.env.PLAYWRIGHT_CONVEX_URL
  if (!url) throw new Error("Set PLAYWRIGHT_CONVEX_URL to the backend serving this browser deployment")
  const client = new ConvexHttpClient(url)
  catalog ??= Promise.all([
    client.query("markets:listBorrowMarketSnapshots" as never, {}),
    client.query("markets:listLendMarketSnapshots" as never, {}),
  ]).then((groups) => groups.flat() as Market[])
  return catalog
}

/** The market's page address, as the backend's market list gives it. */
export function marketPath(market: Market): string {
  if (!market.path) throw new Error(`The backend gives no page address for ${market.slug}`)
  return market.path
}

/** Keep fixture aliases usable with the active release's canonical identifiers. */
export async function resolveMarketRoute(route: string): Promise<string> {
  if (!process.env.PLAYWRIGHT_CONVEX_URL) return route
  const markets = await deployedMarkets()
  let selected: Market | undefined
  if (/^\/earn\/[^/]+\/[^/]+$/.test(route)) selected = markets.find((m) => m.scope === "lend" && m.symbol === "USDC")
  if (/^\/borrow\/[^/]+\/borrowable\//.test(route))
    selected = markets.find((m) => m.scope === "asset" && m.symbol === (route.endsWith("wbtc") ? "WBTC" : "USDC"))
  if (/^\/borrow\/[^/]+\/collateral\//.test(route))
    selected = markets.find(
      (m) => m.scope === "pool" && m.venueLabel === (route.includes("uni-v2") ? "Uniswap v2" : "Uniswap v3"),
    )
  if (/^\/(borrow\/[^/]+\/(borrowable|collateral)|earn\/[^/]+)\//.test(route) && !selected)
    throw new Error(`Deployment has no market for ${route}`)
  return selected ? marketPath(selected) : route
}
