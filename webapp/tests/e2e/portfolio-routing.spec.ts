import { expect, test, type Page } from "@playwright/test"
import { onboardLocalWallet } from "./helpers/siwe-auth"

// The Portfolio route goes through Next.js's dev-mode cold compilation
// on CI's fresh worker (no build cache), which is materially slower than local
// (35s+ isn't uncommon). Match the borrow-detail-routes.spec.ts budget so a
// legitimate render isn't racing a 15s clock — the assertions themselves still
// fail closed if the page renders wrong, just with more headroom for compile.
test.setTimeout(180_000)

/** The Portfolio's tab strip; each tab's name is its label and its row count. */
function portfolioTabs(page: Page) {
  return page.getByRole("tablist", { name: "Portfolio tabs" })
}

test("the Portfolio page renders its tabs and opens one from the strip", async ({ page }) => {
  if (process.env.PLAYWRIGHT_CONVEX_URL) await onboardLocalWallet(page)
  await page.goto("/portfolio", { waitUntil: "domcontentloaded", timeout: 60_000 })
  const tabs = portfolioTabs(page)
  await expect(tabs).toBeVisible({ timeout: 60_000 })
  for (const name of ["Wallet", "Earn", "Borrow", "Loop"]) {
    await expect(tabs.getByRole("tab", { name: new RegExp(`^${name}\\b`) })).toBeVisible()
  }

  const borrowTab = tabs.getByRole("tab", { name: /^Borrow\b/ })
  await borrowTab.click()
  await expect(borrowTab).toHaveAttribute("aria-selected", "true")
  await expect(page).toHaveURL(/\/portfolio\?tab=borrow$/, { timeout: 30_000 })
})

test("/portfolio-2 redirects to /portfolio, keeping its tab", async ({ page }) => {
  await page.goto("/portfolio-2", { waitUntil: "commit", timeout: 60_000 })
  await expect(page).toHaveURL(/\/portfolio$/, { timeout: 30_000 })

  await page.goto("/portfolio-2?tab=borrow", { waitUntil: "commit", timeout: 60_000 })
  await expect(page).toHaveURL(/\/portfolio\?tab=borrow$/, { timeout: 30_000 })
})

// A rewrite, not a redirect: browsers may hold the old permanent /portfolio → /dashboard redirect.
test("/dashboard serves the Portfolio at its own address", async ({ page }) => {
  if (process.env.PLAYWRIGHT_CONVEX_URL) await onboardLocalWallet(page)
  const response = await page.goto("/dashboard", { waitUntil: "domcontentloaded", timeout: 60_000 })
  expect(response?.status()).toBe(200)
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(portfolioTabs(page)).toBeVisible({ timeout: 60_000 })
})
