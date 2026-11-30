import { expect, test } from "@playwright/test"
import { deployedMarkets, marketPath } from "./helpers/market-routes"

test("desktop guests configure market actions inside the sidebar", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const markets = await deployedMarkets()
  const pool = markets.find((market) => market.scope === "pool" && market.venueLabel === "Uniswap v3")!
  const lend = markets.find((market) => market.scope === "lend" && market.symbol === "USDC")!
  for (const market of [pool, lend]) {
    await page.goto(marketPath(market), { waitUntil: "domcontentloaded" })
    const sidebar = page.locator("aside").filter({ visible: true }).first()
    const card = sidebar.getByTestId("detail-sidebar-action-card")
    await expect(card.getByRole("link", { name: "Get Started", exact: true })).toBeVisible()
    const amount = card.getByRole("textbox").first()
    await amount.fill("1")
    await expect(amount).toHaveValue("1")
    await expect(card.locator('a[href^="/actions/"]')).toHaveCount(0)
    for (const name of market.scope === "pool" ? ["Remove", "Claim", "Pledge"] : ["Withdraw", "Deposit"]) {
      await sidebar.getByRole("tab", { name, exact: true }).click()
      await expect(card.getByRole("link", { name: "Get Started", exact: true })).toBeVisible()
      await expect(card.locator('a[href^="/actions/"]')).toHaveCount(0)
    }
    expect(new URL(page.url()).pathname).toBe(marketPath(market))
  }
})

for (const width of [390, 1280]) {
  test(`a market row opens without a visible loading underline at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto("/borrow", { waitUntil: "domcontentloaded" })
    const link = page.locator('main tbody a[href^="/borrow/markets/"]').filter({ visible: true }).first()
    const href = await link.getAttribute("href")
    expect(href).toBeTruthy()
    let release: () => void = () => {}
    const waitForFeedback = new Promise<void>((resolve) => { release = resolve })
    await page.route((url) => url.pathname === href, async (route) => {
      await waitForFeedback
      await route.continue()
    })
    try {
      await link.click()
      const loading = link.getByRole("status")
      await expect(loading).toHaveText("Loading…")
      await expect(loading).toHaveCSS("width", "1px")
      await expect(loading).toHaveCSS("overflow", "hidden")
    } finally {
      release()
    }
    await expect(page.getByRole("heading", { name: /^About / }).first()).toBeVisible({ timeout: 15_000 })
    expect(new URL(page.url()).pathname).toBe(href)
  })

  test(`Lend Featured opens different cards after scrolling at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto("/lend", { waitUntil: "domcontentloaded" })
    const rail = page.getByTestId("lend-featured-rail")
    const links = rail.getByRole("link")
    const hrefs = await links.evaluateAll((items) => items.map((item) => item.getAttribute("href")))
    expect(hrefs.length).toBeGreaterThan(1)
    expect(new Set(hrefs).size).toBe(hrefs.length)
    await expect(page.getByRole("button", { name: "How it works", exact: true }).first()).toBeEnabled()
    const next = page.getByRole("button", { name: "Next featured" })
    if (await next.isEnabled()) {
      await next.click()
      await expect.poll(() => rail.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0)
    }
    await links.nth(1).click()
    await expect(page.getByRole("heading", { name: /^About / }).first()).toBeVisible()
    expect(new URL(page.url()).pathname).toBe(hrefs[1])
  })
}
