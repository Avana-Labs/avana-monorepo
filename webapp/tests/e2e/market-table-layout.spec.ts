import { expect, test, type Page } from "@playwright/test"

/**
 * Market tables share one column layout (`fittedTableLayout`). At desktop widths they must fit
 * their container — no horizontal scroll — and every table on a page must put the pinned
 * asset column's edge in the same place. Below xl they drop the columns that do not fit whole
 * instead of scrolling (M1): no half-cut column and no scroll arrows, and phones keep the asset
 * and one figure.
 */

const PATHS = ["/borrow", "/lend"] as const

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

for (const width of [390, 768, 900, 1024]) {
  for (const path of PATHS) {
    test(`${path} tables show whole columns without scrolling at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(path, { waitUntil: "networkidle" })
      const tables = await visibleTables(page)
      expect(tables.length).toBeGreaterThan(0)
      for (const table of tables) {
        expect(table.scrollWidth, `${path} table scrolls at ${width}px`).toBeLessThanOrEqual(table.clientWidth + 1)
        // Phones keep two columns: the asset, and one figure with the second figure under it.
        if (width < 640) expect(table.headerCells, `${path} phone table columns`).toBe(2)
      }
      await expect(page.getByRole("button", { name: "Scroll table right" })).toHaveCount(0)
    })
  }
}
