import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { expect, test, type Page } from "@playwright/test"
import { deployedMarkets, marketPath } from "./helpers/market-routes"
import { onboardLocalWallet } from "./helpers/siwe-auth"

const lighthouseRequire = createRequire(require.resolve("lighthouse/package.json"))
const axeSource = readFileSync(lighthouseRequire.resolve("axe-core/axe.min.js"), "utf8")
type AxeViolation = { id: string; impact: string | null; nodes: { target: string[]; failureSummary?: string }[] }
type AxeRunner = { run: (root: Document, options: object) => Promise<{ violations: AxeViolation[] }> }

const publicRoutes = ["/borrow", "/lend", "/dashboard"]
const accessibleRoutes = ["/", ...publicRoutes]

async function assertPageFits(page: Page) {
  const dimensions = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
  }))
  expect(dimensions.content).toBeLessThanOrEqual(dimensions.width + 1)
}

async function accessibilityFailures(page: Page) {
  // Use the accessibility engine from the pinned Lighthouse dependency.
  await page.evaluate(axeSource)
  return page.evaluate(async () => {
    const results = await (window as unknown as { axe: AxeRunner }).axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
    })
    return results.violations.map((issue) => ({
      id: issue.id,
      impact: issue.impact,
      nodes: issue.nodes.map((node) => ({ target: node.target, failure: node.failureSummary })),
    }))
  })
}

for (const width of [320, 375, 390, 768, 1280, 1440, 1920]) {
  for (const route of publicRoutes) {
    test(`${route} fits and keeps navigation reachable at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      const response = await page.goto(route, { waitUntil: "domcontentloaded" })
      expect(response?.ok()).toBe(true)
      await expect(page.getByRole("main")).toBeVisible()
      await expect(page.getByRole("button", { name: "Get Started", exact: true }).first()).toBeVisible()
      await assertPageFits(page)
      await expect(page.getByRole("link", { name: "Home", exact: true })).toBeInViewport()
      if (width === 390 || width === 1280)
        await test.info().attach("screen", { body: await page.screenshot(), contentType: "image/png" })
    })
  }
}

for (const width of [390, 1280]) {
  for (const theme of ["light", "dark"]) {
    test(`public screens meet accessibility checks at ${width}px in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.addInitScript((value) => localStorage.setItem("avana-theme", value), theme)
      for (const route of accessibleRoutes) {
        await page.goto(route, { waitUntil: "domcontentloaded" })
        const getStarted = page.getByRole("button", { name: "Get Started", exact: true })
          .or(page.getByRole("link", { name: "Get Started", exact: true }))
          .filter({ visible: true })
          .first()
        await expect(getStarted).toBeVisible()
        await expect
          .poll(() => page.locator("html").evaluate((element) => element.classList.contains("dark")))
          .toBe(theme === "dark")
        expect(await accessibilityFailures(page), route).toEqual([])
      }
    })
  }

  test(`market details, FAQs, charts and navigation work at ${width}px`, async ({ page }) => {
    test.setTimeout(150_000)
    await page.setViewportSize({ width, height: 900 })
    const markets = await deployedMarkets()
    const venues = ["Uniswap v2", "Uniswap v3", "Uniswap v4", "Aerodrome Slipstream"]
    const selected = venues.map((venue) => {
      const market = markets.find((entry) => entry.scope === "pool" && entry.venueLabel === venue)
      expect(market, venue).toBeTruthy()
      return market!
    })
    selected.push(markets.find((entry) => entry.scope === "lend" && entry.symbol === "USDC")!)
    for (const market of selected) {
      const response = await page.goto(marketPath(market), { waitUntil: "domcontentloaded" })
      expect(response?.ok(), `${marketPath(market)} returned ${response?.status()}`).toBe(true)
      await expect(page.getByRole("main")).toBeVisible()
      await page.getByRole("tab", { name: "1W", exact: true }).click()
      await page.getByRole("tab", { name: "1M", exact: true }).click()
      if (market.scope === "pool") {
        await page.getByRole("button", { name: "Your position", exact: true }).click()
        await page.getByRole("button", { name: "Supplied", exact: true }).click()
      }
      await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }))
      const faq = page.getByRole("heading", { name: "General FAQs", exact: true }).locator("..")
      await expect(faq).toBeVisible()
      await expect(page.getByRole("heading", { name: /cashflow breakdown/i })).toHaveCount(0)
      const question = faq.getByRole("button").first()
      await question.click()
      await expect(question).toHaveAttribute("aria-expanded", "true")
      await question.press("Enter")
      await expect(question).toHaveAttribute("aria-expanded", "false")
      expect.soft(await accessibilityFailures(page), market.slug).toEqual([])
      await assertPageFits(page)
    }
  })

  test(`market explainers close and restore scrolling at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    for (const route of ["/borrow", "/lend"]) {
      await page.goto(route, { waitUntil: "domcontentloaded" })
      await page.getByRole("button", { name: "How it works", exact: true }).first().click()
      await expect(page.getByRole("dialog")).toBeVisible()
      await page.keyboard.press("Escape")
      await expect(page.getByRole("dialog")).toHaveCount(0)
      await page.mouse.move(200, 400)
      await page.mouse.wheel(0, 700)
      await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0)
      await assertPageFits(page)
    }
  })

  test(`fresh signed wallet can manage every dashboard tab at ${width}px`, async ({ page }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width, height: 900 })
    await onboardLocalWallet(page)
    if (width === 390) {
      const summary = page.locator("[data-carousel-card]").first().locator("..").locator("..")
      await expect(summary).toHaveAttribute("tabindex", "0")
      await summary.focus()
      await page.keyboard.press("ArrowRight")
      await expect.poll(() => summary.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)
    }
    for (const name of ["Lend", "Borrow", "Rewards", "Wallet"]) {
      const tab = page.getByRole("tab", { name, exact: true })
      await tab.click()
      await expect(tab).toHaveAttribute("aria-selected", "true")
      await expect(page).toHaveURL(new RegExp(`tab=${name.toLowerCase()}`))
      await assertPageFits(page)
    }
    expect(await accessibilityFailures(page)).toEqual([])
  })
}
