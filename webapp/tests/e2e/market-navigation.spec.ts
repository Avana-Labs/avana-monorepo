import { expect, test } from "@playwright/test"
import { deployedMarkets, marketPath } from "./helpers/market-routes"

// An action page's link: at its market page's address (`?action=deposit`), a short one (/earn/deposit) or an old one (/actions/deposit).
const ACTION_LINKS = 'a[href*="action="], a[href*="/pledge"], a[href*="/borrow/"][href$="/borrow"], a[href$="/repay"], a[href$="/remove"], a[href$="/collect"], a[href$="/deposit"], a[href$="/withdraw"], a[href^="/actions/"]'

test("desktop guests configure market actions inside the sidebar", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const markets = await deployedMarkets()
  const pool = markets.find((market) => market.scope === "pool" && market.venueLabel === "Uniswap v3")!
  const asset = markets.find((market) => market.scope === "asset" && market.symbol === "GHO")!
  const lend = markets.find((market) => market.scope === "lend" && market.symbol === "GHO")!
  for (const market of [pool, asset, lend]) {
    await page.goto(marketPath(market), { waitUntil: "domcontentloaded" })
    const sidebar = page.locator("aside").filter({ visible: true }).first()
    const card = sidebar.getByTestId("detail-sidebar-action-card")
    await expect(card.getByRole("link", { name: "Get Started", exact: true })).toBeVisible()
    const amount = card.getByRole("textbox").first()
    await amount.fill("1")
    await expect(amount).toHaveValue("1")
    await expect(card.locator(ACTION_LINKS)).toHaveCount(0)
    for (const name of market.scope === "pool"
      ? ["Remove", "Claim", "Pledge"]
      : market.scope === "asset"
        ? ["Repay", "Borrow"]
        : ["Withdraw", "Deposit"]) {
      await sidebar.getByRole("tab", { name, exact: true }).click()
      await expect(card.getByRole("link", { name: "Get Started", exact: true })).toBeVisible()
      await expect(card.locator(ACTION_LINKS)).toHaveCount(0)
    }
    expect(new URL(page.url()).pathname).toBe(marketPath(market))
  }
})

for (const width of [390, 1280]) {
  test(`a market row opens without a visible loading underline at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto("/borrow", { waitUntil: "domcontentloaded" })
    const link = page.locator('main tbody a[href^="/borrow/sandbox/collateral/"]').filter({ visible: true }).first()
    const href = await link.getAttribute("href")
    expect(href).toBeTruthy()
    await link.evaluate((element) => {
      const observer = new MutationObserver(() => {
        const feedback = element.querySelector<HTMLElement>('[data-testid="market-detail-opening"]')
        if (
          feedback &&
          (feedback.getBoundingClientRect().width > 1 || getComputedStyle(feedback).overflow !== "hidden")
        ) {
          sessionStorage.setItem("market-row-visible-feedback", "true")
        }
      })
      observer.observe(element, { childList: true, subtree: true })
    })
    await link.click()
    await expect(page.getByRole("heading", { name: /^About / }).first()).toBeVisible({ timeout: 15_000 })
    expect(new URL(page.url()).pathname).toBe(href)
    expect(await page.evaluate(() => sessionStorage.getItem("market-row-visible-feedback"))).toBeNull()
  })

  test(`Lend Featured GHO card opens the GHO deposit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto("/earn", { waitUntil: "domcontentloaded" })
    const card = page.getByTestId("lend-featured-gho")
    await expect(card.getByRole("link", { name: "Deposit" })).toBeVisible()
    const deposit = card.getByRole("link", { name: "Deposit", exact: true })
    expect(await deposit.getAttribute("href")).toMatch(/^\/earn\/(?:[^/]+\/)?deposit$/)
  })
}
