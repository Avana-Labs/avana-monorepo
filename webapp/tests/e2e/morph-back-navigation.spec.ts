import { expect, test, type Page } from "@playwright/test"

// Going back from a detail page to its list left the detail's title and icon painted over the
// list's hero ("USD Coin" over "Total Pledged" on /borrow). A morph part whose partner is not on the list (its row sits
// behind a tab, out of view or not rendered) has only an old image; it must leave with the old page and never hang over
// the new one. Run against a production build: PLAYWRIGHT_BASE_URL=http://localhost:3001 npx playwright test morph-back

type Flow = { name: string; list: string; detailPrefix: string; reveal?: RegExp }

const flows: Flow[] = [
  { name: "Borrow asset", list: "/borrow", detailPrefix: "/borrow/sandbox/borrowable/", reveal: /^Borrowable/ },
  { name: "Borrow pool", list: "/borrow", detailPrefix: "/borrow/sandbox/collateral/" },
  { name: "Lend", list: "/earn", detailPrefix: "/earn/sandbox/" },
  { name: "Leverage", list: "/leverage", detailPrefix: "/leverage/sandbox/" },
]

/** Records every view-transition pseudo-element that animates in the next few seconds. */
async function recordTransitionLayers(page: Page) {
  await page.evaluate(() => {
    const seen = new Set<string>()
    ;(window as unknown as { __layers: Set<string> }).__layers = seen
    const t0 = performance.now()
    const tick = () => {
      for (const animation of document.getAnimations()) {
        const pseudo = (animation.effect as KeyframeEffect | null)?.pseudoElement
        if (pseudo?.startsWith("::view-transition")) seen.add(pseudo)
      }
      if (performance.now() - t0 < 3000) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

/** Morph layers that showed an old image with no new partner: the detail part left painted over the list. */
async function unpairedOldMorphLayers(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const seen = [...((window as unknown as { __layers?: Set<string> }).__layers ?? new Set<string>())]
    const name = (pseudo: string) => pseudo.slice(pseudo.indexOf("(") + 1, -1)
    const newNames = new Set(seen.filter((p) => p.startsWith("::view-transition-new(")).map(name))
    return seen
      .filter((p) => p.startsWith("::view-transition-old(morph-"))
      .filter((p) => !newNames.has(name(p)))
  })
}

/** Morph names that showed both an old and a new layer: the detail part flew into its list row. */
async function pairedMorphLayers(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const seen = [...((window as unknown as { __layers?: Set<string> }).__layers ?? new Set<string>())]
    const name = (pseudo: string) => pseudo.slice(pseudo.indexOf("(") + 1, -1)
    const newNames = new Set(seen.filter((p) => p.startsWith("::view-transition-new(morph-")).map(name))
    return seen.filter((p) => p.startsWith("::view-transition-old(morph-")).map(name).filter((n) => newNames.has(n))
  })
}

async function openFirstDetail(page: Page, flow: Flow) {
  await page.goto(flow.list, { waitUntil: "load", timeout: 60_000 })
  if (flow.reveal) {
    for (const role of ["tab", "button", "link"] as const) {
      const control = page.getByRole(role, { name: flow.reveal }).first()
      if (await control.count()) {
        await control.click()
        break
      }
    }
  }
  // A list row, not a Featured carousel card: the carousel scrolls on its own, so its cards never hold still for a click.
  const row = page.locator(`main a[href^="${flow.detailPrefix}"]:not([data-carousel-card])`).filter({ visible: true }).first()
  await expect(row, `${flow.name}: no visible detail link on ${flow.list}`).toBeVisible({ timeout: 20_000 })
  await row.click()
  await page.waitForURL((url) => url.pathname.startsWith(flow.detailPrefix), { timeout: 30_000 })
  const title = page.locator("main h1").first()
  await expect(title).toBeVisible({ timeout: 20_000 })
  // Let the arrival morph finish before going back.
  await page.waitForTimeout(800)
  return { text: (await title.textContent())?.trim() ?? "", box: await title.boundingBox() }
}

/** No visible element with the detail title's text sits where that title was painted. */
async function titleStillPaintedWhereItWas(page: Page, text: string, box: { x: number; y: number; width: number; height: number }) {
  return page.evaluate(
    ({ text, box }) =>
      [...document.querySelectorAll("body *")].some((element) => {
        if (element.children.length > 0 || (element.textContent ?? "").trim() !== text) return false
        const rect = element.getBoundingClientRect()
        const style = getComputedStyle(element)
        if (rect.width === 0 || rect.height === 0 || style.visibility === "hidden" || style.opacity === "0") return false
        return rect.left < box.x + box.width && rect.right > box.x && rect.top < box.y + box.height && rect.bottom > box.y
      }),
    { text, box },
  )
}

for (const flow of flows) {
  test(`${flow.name}: going back to ${flow.list} leaves nothing of the detail page painted`, async ({ page }) => {
    test.setTimeout(120_000)

    for (const back of ["in-app link", "browser back"] as const) {
      const detail = await openFirstDetail(page, flow)
      expect(detail.box, `${flow.name}: the detail title has no box`).not.toBeNull()
      await recordTransitionLayers(page)
      if (back === "in-app link") {
        await page.locator(`a[href="${flow.list}"]`).filter({ visible: true }).first().click()
      } else {
        await page.goBack()
      }
      await page.waitForURL((url) => url.pathname === flow.list, { timeout: 30_000 })
      await page.waitForTimeout(1200)

      expect(await unpairedOldMorphLayers(page), `${flow.name} (${back}): a detail part had no partner and stayed painted`).toEqual([])
      // Going back morphs: the hero's title flies back into its row (an old and a new layer under one name).
      expect(
        (await pairedMorphLayers(page)).some((layer) => layer.startsWith("morph-title-")),
        `${flow.name} (${back}): the detail title did not morph back into its row`,
      ).toBe(true)
      expect(
        await titleStillPaintedWhereItWas(page, detail.text, detail.box!),
        `${flow.name} (${back}): "${detail.text}" is still painted where the detail title was`,
      ).toBe(false)
    }
  })
}
