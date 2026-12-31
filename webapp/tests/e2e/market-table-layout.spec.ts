import { expect, test, type Page } from "@playwright/test"

/**
 * Market tables share one column layout (`fittedTableLayout`). At desktop widths they must fit
 * their container — no horizontal scroll — and every table on a page must put the pinned
 * asset column's edge in the same place. From 1024 they fit whole; below it every table keeps
 * its columns and slides inside its own box under its locked asset column, the page never
 * scrolls sideways, and there are no scroll arrows.
 */

const PATHS = ["/borrow", "/earn"] as const

async function visibleTables(page: Page) {
  await page.locator("table tbody tr").first().waitFor({ state: "visible" })
  return page.evaluate(() =>
    [...document.querySelectorAll("table")]
      .filter((table) => (table as HTMLElement).offsetParent !== null)
      .map((table) => {
        const scroller = table.parentElement as HTMLElement
        const pinned = table.querySelector<HTMLElement>("thead th.sticky")
        return {
          scrollWidth: scroller.scrollWidth,
          clientWidth: scroller.clientWidth,
          pinnedRight: pinned
            ? Math.round(pinned.getBoundingClientRect().right - scroller.getBoundingClientRect().left)
            : null,
          headerCells: [...table.querySelectorAll<HTMLElement>("thead th")].filter((th) => th.offsetWidth > 0).length,
          pinnedPosition: pinned ? getComputedStyle(pinned).position : null,
        }
      }),
  )
}

for (const width of [1280, 1440]) {
  for (const path of PATHS) {
    test(`${path} tables fit without horizontal scroll at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(path, { waitUntil: "networkidle" })
      const tables = await visibleTables(page)
      expect(tables.length).toBeGreaterThan(0)
      for (const table of tables) {
        expect(table.scrollWidth, `${path} table scrolls at ${width}px`).toBeLessThanOrEqual(table.clientWidth + 1)
        expect(table.pinnedRight, `${path} table has no pinned asset column`).not.toBeNull()
      }
      // One pinned-edge position per page: every table's pinned column ends at the same x.
      expect(new Set(tables.map((table) => table.pinnedRight)).size).toBe(1)
    })
  }
}

for (const width of [1024]) {
  for (const path of PATHS) {
    test(`${path} tables show whole columns without scrolling at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(path, { waitUntil: "networkidle" })
      const tables = await visibleTables(page)
      expect(tables.length).toBeGreaterThan(0)
      for (const table of tables) {
        expect(table.scrollWidth, `${path} table scrolls at ${width}px`).toBeLessThanOrEqual(table.clientWidth + 1)
      }
      await expect(page.getByRole("button", { name: "Scroll table right" })).toHaveCount(0)
    })
  }
}

for (const width of [320, 390, 768, 900]) {
  for (const path of PATHS) {
    test(`${path} tables slide in their box under a locked asset column at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(path, { waitUntil: "networkidle" })
      const tables = await visibleTables(page)
      expect(tables.length).toBeGreaterThan(0)
      for (const table of tables) expect(table.pinnedPosition, `${path} asset column is locked`).toBe("sticky")
      const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth)
      expect(pageWidth, `${path} page scrolls sideways at ${width}px`).toBeLessThanOrEqual(width)
      await expect(page.getByRole("button", { name: "Scroll table right" })).toHaveCount(0)
    })
  }
}
