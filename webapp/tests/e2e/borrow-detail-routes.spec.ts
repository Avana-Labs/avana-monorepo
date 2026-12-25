import { expect, test } from "@playwright/test"
import { deployedMarkets, marketPath } from "./helpers/market-routes"

const routes = [
  "/borrow/sandbox/collateral/uniswap-v2/wbtc-usdc",
  "/borrow/sandbox/collateral/uniswap-v3-blue-chip/weth-usdc",
  "/borrow/sandbox/borrowable/uniswap-v3-blue-chip/usdc",
  "/borrow/sandbox/borrowable/uniswap-v3-blue-chip/wbtc",
]

test("every Borrow detail route family compiles and renders without a route error", async ({ page }) => {
  test.setTimeout(180_000)
  const pageErrors: string[] = []
  page.on("pageerror", (error) => pageErrors.push(error.message))

  let detailRoutes = routes
  if (process.env.PLAYWRIGHT_CONVEX_URL) {
    const markets = await deployedMarkets()
    const venues = ["Uniswap v2", "Uniswap v3", "Uniswap v4", "Aerodrome Slipstream"]
    const pools = venues.map((venue) => {
      const market = markets.find((m) => m.scope === "pool" && m.venueLabel === venue)
      expect(market, `Missing deployed ${venue} collateral market`).toBeTruthy()
      return marketPath(market!)
    })
    const assets = ["USDC", "GHO"].map((symbol) => {
      const market = markets.find((m) => m.scope === "asset" && m.symbol === symbol)
      expect(market, `Missing deployed ${symbol} borrow reserve`).toBeTruthy()
      return marketPath(market!)
    })
    detailRoutes = [...pools, ...assets]
  }
  for (const route of detailRoutes) {
    const response = await page.goto(route, { waitUntil: "commit", timeout: 60_000 })
    expect(response?.status(), `${route} returned an unsuccessful response`).toBeLessThan(400)
    await expect(page.locator("main")).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText("Something went wrong", { exact: true })).toHaveCount(0)
  }

  expect(pageErrors, `Borrow detail routes emitted runtime errors:\n${pageErrors.join("\n")}`).toEqual([])
})
