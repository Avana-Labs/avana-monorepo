import { expect, test, type Page } from "@playwright/test"

// A loading shell is a pixel copy of the page it stands in for: nothing moves and nothing overlaps
// when the page replaces it. Each test navigates in the app the way a person does (a click on a list row or the Ask AI
// button), keeps the destination's loading.tsx on screen, records the boxes people see, lets the page in, records the
// same boxes again and fails on any box that moved by more than 2px.
//
// Holding the navigation request is not enough: market rows link with prefetch={false}, so the router has no
// prefetched loading state and a held response shows nothing but the old page. The shell comes in the response's
// first rows, ahead of the page's data, so the test slows the connection to a trickle instead: the shell renders from
// the first rows while the page's rows are still on their way. The destination is opened once first so its code is
// cached and only the response itself is slow.
//
// Run against a production build, one worker:
//   PLAYWRIGHT_BASE_URL=http://localhost:3001 npx playwright test loading-shell-parity --project=chromium --workers=1

/** The most a box may move when the page replaces its shell. */
const TOLERANCE_PX = 2

type Side = "x" | "y" | "width" | "height"
type Box = Record<Side, number>
type Screen = "desktop" | "phone"

type BoxSpec = {
  name: string
  /** Tried in order; the first visible match is measured. The data-frame names come from the shared frame. */
  selectors: readonly string[]
  /** The frame's own boxes compare every side; boxes holding data (a title, a row of chips) only where they start. */
  sides: readonly Side[]
  /** Measured on this screen only (the sidebar is desktop-only, the action bar phone-only). */
  only?: Screen
}

const DETAIL_BOXES: readonly BoxSpec[] = [
  { name: "breadcrumb", selectors: ['[data-frame="crumb"]', "main nav"], sides: ["x", "y", "height"] },
  { name: "identity row", selectors: ['[data-frame="identity"]', "main header"], sides: ["x", "y", "width", "height"] },
  { name: "title icons", selectors: ['[data-frame="icons"]', "main header div.relative.shrink-0"], sides: ["x", "y", "width", "height"] },
  { name: "title", selectors: ['[data-frame="title"]', "main header div:has(> h1)"], sides: ["x", "y", "height"] },
  {
    name: "identity chips",
    selectors: ['[data-frame="title"] + *', "main header div:has(> h1) + *"],
    sides: ["x", "y", "height"],
  },
  {
    name: "round links",
    selectors: ['[data-frame="links"]', "main header > div > div:last-child"],
    sides: ["x", "y", "width", "height"],
    only: "desktop",
  },
  { name: "hero", selectors: ['[data-frame="hero"]', "main section:has([data-hero-chart-slot])"], sides: ["x", "y", "width", "height"] },
  { name: "chart", selectors: ["main [data-hero-chart-slot]"], sides: ["x", "y", "width", "height"] },
  { name: "chart controls", selectors: ["main [data-hero-chart-slot] + *"], sides: ["x", "y", "width", "height"] },
  { name: "About heading", selectors: ['[data-frame="content"] h2', "main h2"], sides: ["x", "y", "height"] },
  {
    name: "sidebar",
    selectors: ['[data-frame="sidebar"]', '[data-testid="detail-sidebar-skeleton"]', 'main aside[class*="lg:col-start-2"]'],
    sides: ["x", "y", "width"],
    only: "desktop",
  },
  {
    name: "action tabs",
    selectors: [
      '[data-frame="rail"] [role="tablist"]',
      '[data-testid="detail-sidebar-skeleton"] [role="tablist"]',
      'main aside[class*="lg:col-start-2"] [role="tablist"]',
    ],
    sides: ["x", "y", "width", "height"],
    only: "desktop",
  },
  {
    name: "action panel",
    selectors: ['[data-frame="rail"] [data-testid="detail-sidebar-action-card"]', '[data-testid="detail-sidebar-action-card"]'],
    sides: ["x", "y", "width"],
    only: "desktop",
  },
  {
    name: "phone action bar",
    selectors: ['[data-frame="mobile-bar"]', "div.fixed.inset-x-0.bottom-0"],
    sides: ["x", "y", "width", "height"],
    only: "phone",
  },
]

/** The main column's boxes top to bottom: in the shell and on the page, none may run into the next. */
const DETAIL_STACK = ["identity row", "hero", "About heading"] as const

type DetailFlow = {
  name: string
  list: string
  detailPrefix: string
  shellTestId: string
  /** A tab to open on the list before its rows show (Borrow's assets sit behind "Borrowable"). */
  reveal?: RegExp
}

const DETAIL_FLOWS: readonly DetailFlow[] = [
  { name: "Lend", list: "/earn", detailPrefix: "/earn/sandbox/", shellTestId: "lend-market-detail-skeleton" },
  { name: "Borrow pool", list: "/borrow", detailPrefix: "/borrow/sandbox/collateral/", shellTestId: "borrow-pool-detail-skeleton" },
  {
    name: "Borrow asset",
    list: "/borrow",
    detailPrefix: "/borrow/sandbox/borrowable/",
    shellTestId: "borrow-asset-detail-skeleton",
    reveal: /^Borrowable/,
  },
  { name: "Leverage", list: "/leverage", detailPrefix: "/leverage/sandbox/", shellTestId: "loop-market-detail-skeleton" },
]

const ASK_BOXES: readonly BoxSpec[] = [
  { name: "Ask body", selectors: ["main"], sides: ["x", "y", "width", "height"] },
  { name: "thread list", selectors: ["main > aside"], sides: ["x", "y", "width", "height"], only: "desktop" },
  {
    name: "greeting",
    selectors: ['[data-testid="ask-ai-empty-thread-skeleton"]', "main div:has(> h1)"],
    sides: ["x", "y", "width", "height"],
  },
  {
    name: "composer and suggestions",
    selectors: ['[data-testid="ask-ai-empty-thread-skeleton"] + *', "main div:has(> h1) + *"],
    sides: ["x", "y", "width", "height"],
  },
]

const SCREENS: Record<Screen, { viewport: { width: number; height: number }; isMobile: boolean; hasTouch: boolean }> = {
  desktop: { viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
}

const THEMES = ["light", "dark"] as const

/** The connection slowed to a trickle and back (Chromium's network emulation; cached files load at full speed). */
async function networkThrottle(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send("Network.enable")
  return {
    slow: () =>
      cdp.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: 0,
        downloadThroughput: 3 * 1024,
        uploadThroughput: 64 * 1024,
      }),
    restore: () =>
      cdp.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
      }),
  }
}

/** Fonts in, no view transition running, then two frames for layout to settle. */
async function settle(page: Page) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await page
    .waitForFunction(
      () =>
        !document
          .getAnimations()
          .some((animation) => (animation.effect as KeyframeEffect | null)?.pseudoElement?.startsWith("::view-transition")),
      undefined,
      { timeout: 5_000 },
    )
    .catch(() => undefined)
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
}

/** Each box's place on the page (document coordinates, so a scroll between the two reads moves nothing). */
async function measure(page: Page, specs: readonly BoxSpec[], screen: Screen) {
  const wanted = specs.filter((spec) => !spec.only || spec.only === screen)
  return page.evaluate(
    (list) => {
      const visible = (element: Element) => {
        const rect = element.getBoundingClientRect()
        if (rect.width === 0 || rect.height === 0) return false
        const style = getComputedStyle(element)
        return style.visibility !== "hidden" && style.display !== "none"
      }
      const boxes: Record<string, { x: number; y: number; width: number; height: number } | null> = {}
      for (const spec of list) {
        let found: Element | undefined
        for (const selector of spec.selectors) {
          found = Array.from(document.querySelectorAll(selector)).find(visible)
          if (found) break
        }
        if (!found) {
          boxes[spec.name] = null
          continue
        }
        const rect = found.getBoundingClientRect()
        boxes[spec.name] = {
          x: Math.round((rect.x + window.scrollX) * 10) / 10,
          y: Math.round((rect.y + window.scrollY) * 10) / 10,
          width: Math.round(rect.width * 10) / 10,
          height: Math.round(rect.height * 10) / 10,
        }
      }
      return boxes
    },
    wanted.map((spec) => ({ name: spec.name, selectors: [...spec.selectors] })),
  )
}

/** Every box that moved more than the tolerance, or that one side drew and the other did not. */
function compare(
  specs: readonly BoxSpec[],
  screen: Screen,
  shell: Record<string, Box | null>,
  page: Record<string, Box | null>,
) {
  const problems: string[] = []
  for (const spec of specs) {
    if (spec.only && spec.only !== screen) continue
    const before = shell[spec.name]
    const after = page[spec.name]
    if (!before || !after) {
      problems.push(`${spec.name}: ${before ? "missing on the page" : "missing in the shell"}`)
      continue
    }
    for (const side of spec.sides) {
      const delta = after[side] - before[side]
      if (Math.abs(delta) > TOLERANCE_PX) {
        problems.push(`${spec.name} ${side}: shell ${before[side]}, page ${after[side]} (${delta > 0 ? "+" : ""}${Math.round(delta * 10) / 10}px)`)
      }
    }
  }
  return problems
}

/** The main column's boxes in order: each ends before the next begins. */
function overlaps(boxes: Record<string, Box | null>, stack: readonly string[]) {
  const problems: string[] = []
  for (let index = 1; index < stack.length; index += 1) {
    const above = boxes[stack[index - 1]!]
    const below = boxes[stack[index]!]
    if (above && below && above.y + above.height > below.y + 1) {
      problems.push(`${stack[index - 1]} runs ${Math.round(above.y + above.height - below.y)}px into ${stack[index]}`)
    }
  }
  return problems
}

async function useTheme(page: Page, theme: (typeof THEMES)[number]) {
  await page.emulateMedia({ colorScheme: theme })
  await page.addInitScript((value) => {
    try {
      window.localStorage.setItem("avana-theme", value)
    } catch {
      // storage blocked: the page keeps its default theme
    }
  }, theme)
}

async function openList(page: Page, flow: DetailFlow) {
  await page.goto(flow.list, { waitUntil: "load", timeout: 60_000 })
  if (flow.reveal) {
    for (const role of ["tab", "button", "link"] as const) {
      const control = page.getByRole(role, { name: flow.reveal }).filter({ visible: true }).first()
      if (await control.count()) {
        await control.click()
        break
      }
    }
  }
  // A list row, not a Featured carousel card: the carousel scrolls on its own, so its cards never hold still.
  const row = page
    .locator(`main a[href^="${flow.detailPrefix}"]:not([data-carousel-card])`)
    .filter({ visible: true })
    .first()
  await expect(row, `${flow.name}: no visible detail link on ${flow.list}`).toBeVisible({ timeout: 30_000 })
  return row
}

for (const [screen, device] of Object.entries(SCREENS) as [Screen, (typeof SCREENS)[Screen]][]) {
  test.describe(`loading shells on ${screen}`, () => {
    test.use(device)

    for (const theme of THEMES) {
      for (const flow of DETAIL_FLOWS) {
        test(`${flow.name} (${theme}): the shell's boxes are the page's`, async ({ page }, testInfo) => {
          test.setTimeout(120_000)
          await useTheme(page, theme)
          const first = await openList(page, flow)
          const href = await first.getAttribute("href")
          expect(href, `${flow.name}: the row has no link`).toBeTruthy()
          // Open the market once so its code is cached; then only the navigation's response is slow.
          await page.goto(href!, { waitUntil: "load", timeout: 60_000 })
          await expect(page.locator("main [data-hero-chart-slot]").filter({ visible: true }).first()).toBeVisible({
            timeout: 30_000,
          })
          await openList(page, flow)
          const row = page.locator(`main a[href="${href}"]:not([data-carousel-card])`).filter({ visible: true }).first()
          await row.scrollIntoViewIfNeeded()

          const network = await networkThrottle(page)
          await network.slow()
          await row.click()

          const shell = page.getByTestId(flow.shellTestId)
          try {
            await expect(shell, `${flow.name}: the loading shell never showed`).toBeVisible({ timeout: 30_000 })
          } catch (error) {
            await network.restore()
            throw error
          }
          await settle(page)
          const shellBoxes = await measure(page, DETAIL_BOXES, screen)

          await network.restore()
          await expect(shell, `${flow.name}: the shell stayed after the page arrived`).toHaveCount(0, { timeout: 30_000 })
          await expect(page.locator("main [data-hero-chart-slot]").filter({ visible: true }).first()).toBeVisible({
            timeout: 30_000,
          })
          if (screen === "desktop") {
            // A guest's sidebar mounts its own session first; measure once its tabs are drawn.
            await expect(page.locator('main aside [role="tablist"]').filter({ visible: true }).first()).toBeVisible({
              timeout: 30_000,
            })
          }
          await settle(page)
          const pageBoxes = await measure(page, DETAIL_BOXES, screen)

          await testInfo.attach("boxes.json", {
            body: JSON.stringify({ url: page.url(), shell: shellBoxes, page: pageBoxes }, null, 2),
            contentType: "application/json",
          })
          const problems = [
            ...compare(DETAIL_BOXES, screen, shellBoxes, pageBoxes),
            ...overlaps(shellBoxes, DETAIL_STACK).map((problem) => `shell: ${problem}`),
            ...overlaps(pageBoxes, DETAIL_STACK).map((problem) => `page: ${problem}`),
          ]
          expect(problems, `${flow.name} ${screen} ${theme}: ${page.url()}`).toEqual([])
        })
      }

      test(`Ask AI (${theme}): the shell's boxes are the page's`, async ({ page }, testInfo) => {
        test.setTimeout(120_000)
        await useTheme(page, theme)
        // Open Ask AI once so its code is cached; then only the navigation's response is slow.
        await page.goto("/ask", { waitUntil: "load", timeout: 60_000 })
        const composer = page.getByRole("textbox", { name: "Ask Avana a question" })
        const notSetUp = page.getByText("Ask AI is not set up on this server yet", { exact: false })
        await expect(composer.or(notSetUp).first()).toBeVisible({ timeout: 30_000 })
        test.skip(await notSetUp.isVisible(), "Ask AI is not set up on this server: there is no page to compare with")
        await page.goto("/", { waitUntil: "load", timeout: 60_000 })
        const network = await networkThrottle(page)
        await network.slow()
        // The header's Ask AI: a nav link on desktop, the sparkle button on a phone.
        await page
          .getByRole("link", { name: "Ask AI" })
          .or(page.getByRole("button", { name: "Ask AI" }))
          .filter({ visible: true })
          .first()
          .click()

        const shell = page.getByTestId("ask-ai-loading-body")
        try {
          await expect(shell, "Ask AI: the loading shell never showed").toBeVisible({ timeout: 30_000 })
        } catch (error) {
          await network.restore()
          throw error
        }
        await settle(page)
        const shellBoxes = await measure(page, ASK_BOXES, screen)

        await network.restore()
        // The page draws the same body until its chat is ready, then the empty thread.
        await expect(page.getByRole("textbox", { name: "Ask Avana a question" })).toBeVisible({ timeout: 30_000 })
        await expect(shell).toHaveCount(0)
        await settle(page)
        const pageBoxes = await measure(page, ASK_BOXES, screen)

        await testInfo.attach("boxes.json", {
          body: JSON.stringify({ url: page.url(), shell: shellBoxes, page: pageBoxes }, null, 2),
          contentType: "application/json",
        })
        expect(compare(ASK_BOXES, screen, shellBoxes, pageBoxes), `Ask AI ${screen} ${theme}`).toEqual([])
      })
    }
  })
}
