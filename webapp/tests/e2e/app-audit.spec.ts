import { test, expect, type Page, type ConsoleMessage } from "@playwright/test"
import { installSiweSession, onboardLocalWallet } from "./helpers/siwe-auth"

type AuditIssue = {
  viewport: string
  route: string
  category: "console" | "visibility" | "navigation" | "interaction" | "a11y"
  message: string
}

const auditIssues: AuditIssue[] = []
const trackedPages = new WeakSet<Page>()

function isBenignConsoleError(text: string) {
  return (
    text.includes("Download the React DevTools") ||
    text.includes("favicon") ||
    text.includes("ResizeObserver") ||
    text.includes("webpack-hmr") ||
    text.includes("WebSocket connection")
  )
}

function trackConsole(page: Page, viewport: string, route: string) {
  if (trackedPages.has(page)) return
  trackedPages.add(page)
  page.on("console", (msg: ConsoleMessage) => {
    if (msg.type() === "error") {
      const text = msg.text()
      if (isBenignConsoleError(text)) {
        return
      }
      auditIssues.push({
        viewport,
        route: page.url() || route,
        category: "console",
        message: text.slice(0, 16_000),
      })
    }
  })

  page.on("pageerror", (error) => {
    auditIssues.push({
      viewport,
      route: page.url() || route,
      category: "console",
      message: `Page error: ${error.message}`.slice(0, 500),
    })
  })
}

async function checkLowContrastText(page: Page, viewport: string, route: string) {
  const tinyText = await page.evaluate(() => {
    const issues: string[] = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT)
    let node = walker.currentNode as Element | null
    while (node) {
      const el = node as HTMLElement
      const style = window.getComputedStyle(el)
      const fontSize = parseFloat(style.fontSize)
      const text = el.textContent?.trim() ?? ""
      if (fontSize > 0 && fontSize < 10) {
        issues.push(`Text "${text.slice(0, 40)}" at ${fontSize}px`)
      }
      node = walker.nextNode() as Element | null
    }
    return issues.slice(0, 5)
  })

  for (const issue of tinyText) {
    auditIssues.push({ viewport, route, category: "visibility", message: issue })
  }
}

async function clickAllTabs(page: Page, viewport: string, route: string) {
  const tabs = page.locator('[role="tab"]:visible')
  const count = await tabs.count()
  for (let i = 0; i < count; i++) {
    const tab = tabs.nth(i)
    const label = (await tab.textContent())?.trim() ?? `tab-${i}`
    try {
      await tab.click({ timeout: 5000 })
      await page.waitForTimeout(300)
      const selected = await tab.getAttribute("aria-selected")
      if (selected !== "true") {
        auditIssues.push({
          viewport,
          route,
          category: "interaction",
          message: `Tab "${label}" did not become selected after click`,
        })
      }
    } catch (e) {
      auditIssues.push({
        viewport,
        route,
        category: "interaction",
        message: `Failed to click tab "${label}": ${(e as Error).message}`,
      })
    }
  }
}

async function browseRoute(page: Page, viewport: string, route: string, options?: { clickTabs?: boolean }) {
  trackConsole(page, viewport, route)

  const response = await page.goto(route, { waitUntil: "domcontentloaded", timeout: 60_000 })
  if (!response || response.status() >= 400) {
    auditIssues.push({
      viewport,
      route,
      category: "navigation",
      message: `HTTP ${response?.status() ?? "no response"}`,
    })
    return
  }

  // Wait for main content
  await page.waitForSelector("main, [role='main']", { timeout: 15_000 }).catch(() => {
    auditIssues.push({ viewport, route, category: "navigation", message: "No main content found" })
  })

  await page.waitForTimeout(500)

  if (options?.clickTabs) {
    await clickAllTabs(page, viewport, route)
  }

  await checkLowContrastText(page, viewport, route)

  // Check charts render (canvas or svg)
  const charts = page.locator("canvas, .recharts-wrapper, [data-chart]")
  const chartCount = await charts.count()
  if (chartCount > 0) {
    for (let i = 0; i < Math.min(chartCount, 3); i++) {
      const chart = charts.nth(i)
      const box = await chart.boundingBox()
      if (!box || box.width < 10 || box.height < 10) {
        auditIssues.push({
          viewport,
          route,
          category: "visibility",
          message: `Chart ${i} has zero or tiny dimensions (${box?.width}x${box?.height})`,
        })
      }
    }
  }
}

async function toggleTheme(page: Page, viewport: string, route: string) {
  const themeToggle = page
    .locator(
      '[aria-label*="theme" i], [aria-label*="dark" i], [aria-label*="light" i], button:has-text("Dark"), button:has-text("Light")',
    )
    .first()
  if (await themeToggle.isVisible().catch(() => false)) {
    await themeToggle.click()
    await page.waitForTimeout(400)
    await checkLowContrastText(page, viewport, `${route} (dark)`)
  }
}

async function openMobileMenu(page: Page, viewport: string) {
  const menuButton = page.locator('[aria-label*="menu" i], [aria-label*="navigation" i], button:has(svg)').first()
  if (await menuButton.isVisible().catch(() => false)) {
    await menuButton.click()
    await page.waitForTimeout(300)
    const navLinks = page.locator("nav a, [role='dialog'] a")
    const linkCount = await navLinks.count()
    if (linkCount === 0) {
      auditIssues.push({
        viewport,
        route: "/",
        category: "interaction",
        message: "Mobile menu opened but no nav links found",
      })
    }
  }
}

// ─── Home Page ───────────────────────────────────────────────────────────────

test.describe("Home page", () => {
  test("browse home fully", async ({ page }, testInfo) => {
    const viewport = testInfo.project.name
    await browseRoute(page, viewport, "/")

    // Click home mode tabs: Borrow, Repay, Claim, Remove
    const modeTabs = page.locator('[role="tablist"] [role="tab"]')
    const modeCount = await modeTabs.count()
    for (let i = 0; i < modeCount; i++) {
      await modeTabs.nth(i).click()
      await page.waitForTimeout(400)
    }

    await toggleTheme(page, viewport, "/")

    if (viewport === "mobile") {
      await openMobileMenu(page, viewport)
    }
  })
})

// ─── Borrow ──────────────────────────────────────────────────────────────────

test.describe("Borrow pages", () => {
  test("browse borrow main and tabs", async ({ page }, testInfo) => {
    const viewport = testInfo.project.name
    await browseRoute(page, viewport, "/borrow", { clickTabs: false })

    // Open each filter pill (All Chains / Hubs / Markets / Assets), pick the first live option,
    // then clear everything again.
    const filters = page.getByTestId("market-filters")
    await expect(filters.locator("[data-pill=static]")).toHaveCount(0, { timeout: 15_000 })
    for (const facet of ["chains", "hubs", "markets", "assets"]) {
      await filters.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }))
      await filters.locator(`[data-facet='${facet}'] > button`).first().click()
      const panel = page.getByRole("dialog")
      await expect(panel).toBeVisible()
      await panel.getByRole("checkbox").and(page.locator(":not([disabled])")).first().click()
      await page.keyboard.press("Escape")
      await expect(panel).toBeHidden()
    }
    const clearAll = filters.getByRole("button", { name: "Clear all" })
    if (await clearAll.isVisible().catch(() => false)) await clearAll.click()

    // Click first pool link if available
    const poolLink = page.locator("a[href*='/borrow/markets/']:visible").first()
    await expect(poolLink).toBeVisible()
    await poolLink.click()
    await expect(page).toHaveURL(/\/borrow\/(pool|markets)\//, { timeout: 30_000 })
    await expect(page.getByRole("main")).toBeVisible()

    await toggleTheme(page, viewport, "/borrow")
  })

  test("browse borrow workspace tabs", async ({ page }, testInfo) => {
    const viewport = testInfo.project.name
    await browseRoute(page, viewport, "/borrow", { clickTabs: true })
  })
})

// ─── Lend ────────────────────────────────────────────────────────────────────

test.describe("Lend pages", () => {
  test("browse lend main", async ({ page }, testInfo) => {
    const viewport = testInfo.project.name
    await browseRoute(page, viewport, "/lend", { clickTabs: true })

    const marketHref = await page.locator("a[href*='/lend/markets/']:visible").first().getAttribute("href")
    expect(marketHref).toBeTruthy()
    const marketLink = page.locator(`a[href="${marketHref}"]:visible`).last()
    await expect(marketLink).toBeVisible()
    await marketLink.focus()
    await expect(marketLink).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(page).toHaveURL(/\/lend\/markets\//, { timeout: 30_000 })
    await expect(page.getByRole("main")).toBeVisible()

    await toggleTheme(page, viewport, "/lend")
  })
})

// ─── Dashboard ───────────────────────────────────────────────────────────────

test.describe("Dashboard", () => {
  test("browse all dashboard tabs", async ({ page }, testInfo) => {
    const viewport = testInfo.project.name
    await browseRoute(page, viewport, "/dashboard", { clickTabs: true })
    await toggleTheme(page, viewport, "/dashboard")
  })
})

// ─── Rewards ─────────────────────────────────────────────────────────────────

test.describe("Rewards", () => {
  test("browse rewards tabs and quests", async ({ page }, testInfo) => {
    const viewport = testInfo.project.name
    const route = "/dashboard?tab=rewards"
    trackConsole(page, viewport, route)
    const token = process.env.PLAYWRIGHT_AUTH_TOKEN
    if (token) await installSiweSession(page, token)
    else await onboardLocalWallet(page)
    await browseRoute(page, viewport, route)
    await expect(page).toHaveURL(/\/dashboard\?tab=rewards/)
    await expect(page.getByRole("tab", { name: "Rewards", exact: true })).toHaveAttribute("aria-selected", "true")
    await expect(page.getByRole("heading", { name: "Getting Started", exact: true })).toBeVisible()
    const readPrimer = page.getByRole("button", { name: "Read", exact: true })
    await readPrimer.evaluate((button) => button.scrollIntoView({ block: "center", behavior: "instant" }))
    await readPrimer.click()
    const primer = page.getByRole("dialog")
    await expect(primer).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(primer).toBeHidden()
  })
})

// ─── Support Center ──────────────────────────────────────────────────────────

test.describe("Support Center", () => {
  test("browse support center", async ({ page }, testInfo) => {
    const viewport = testInfo.project.name
    await browseRoute(page, viewport, "/support-center")
    await toggleTheme(page, viewport, "/support-center")
  })
})

// ─── Report ──────────────────────────────────────────────────────────────────

test.beforeEach(() => {
  auditIssues.length = 0
})

// eslint-disable-next-line no-empty-pattern -- Playwright reads fixtures from the destructured first argument
test.afterEach(async ({}, testInfo) => {
  if (auditIssues.length === 0) return
  await testInfo.attach("audit-issues", { body: JSON.stringify(auditIssues, null, 2), contentType: "application/json" })
  const failures = auditIssues.filter(({ category }) => category !== "visibility")
  expect(failures).toEqual([])
})
