import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test"

// On a first visit the morph from a list into a detail page glitched: the sidebar and the title
// dropped or bounced in, and only looked right after many repeats (worse on Anvil, whose data is slow). The first
// paint of a detail page must hold its final layout. Each test runs in a fresh browser context (an empty cache, like a
// new tab after clearing it), opens a detail page the way a person does (its list, then a click on a row) or directly
// by its URL, and from the page's first paint until the network is quiet:
//   - records the layout-shift entries (PerformanceObserver, buffered, without those right after an input) and fails
//     on any (CLS 0);
//   - reads the boxes of the title, the identity row, the chart frame and the sidebar's tabs and action card (the
//     phone action bar below 1024px) on every frame, and fails when one moves or resizes by more than 0.5px, shows
//     later than the identity row, or vanishes after it showed. A box replaced by another element in the same place
//     (the loading shell by the page) is the same box: it is found by the frame's names, which both draw.
// Sandbox runs on its cookie, as a new tab does. Anvil runs when the build lists it and its chain answers; otherwise
// its tests skip and say why.
//
// Run against a production build, one worker:
//   PLAYWRIGHT_BASE_URL=http://localhost:3001 npx playwright test detail-first-load-cls --project=chromium --workers=1
// Anvil's RPC is read from ANVIL_RPC_URL (default http://127.0.0.1:8545).

/** The most a box may move between two frames. */
const TOLERANCE_PX = 0.5
/** The network counts as quiet after this long without a request in flight. */
const QUIET_MS = 1_500
/** The longest the test waits for the network to go quiet (a live price feed may never stop). */
const QUIET_CAP_MS = 25_000

const NETWORK_MODE_COOKIE = "avana_network_mode"
const NETWORK_MODE_STORAGE_KEY = "avana.network-mode"
const ANVIL_RPC_URL = process.env.ANVIL_RPC_URL ?? "http://127.0.0.1:8545"

type Mode = "sandbox" | "anvil"
type Side = "x" | "y" | "width" | "height"

type BoxSpec = {
  name: string
  selector: string
  /** A title holds data (a bar, then its text), so its width may change; the frame's boxes compare every side. */
  sides: readonly Side[]
  /** Desktop (from 1024px, where the sidebar shows) or below it (the phone action bar). */
  only?: "desktop" | "narrow"
  /** A fixed box (the phone action bar) is read where it sits on the screen, not on the page. */
  fixed?: boolean
}

/** Scoped to the detail page's main: the list page may be kept hidden in the document behind it. */
const SCOPE = 'main:has([data-frame="identity"])'

const BOXES: readonly BoxSpec[] = [
  { name: "identity row", selector: `${SCOPE} [data-frame="identity"]`, sides: ["x", "y", "width", "height"] },
  { name: "title", selector: `${SCOPE} [data-frame="title"]`, sides: ["x", "y", "height"] },
  { name: "title icons", selector: `${SCOPE} [data-frame="icons"]`, sides: ["x", "y", "width", "height"] },
  { name: "chart frame", selector: `${SCOPE} [data-hero-chart-slot]`, sides: ["x", "y", "width", "height"] },
  {
    name: "sidebar tabs",
    selector: `${SCOPE} [data-frame="sidebar"] [role="tablist"]`,
    sides: ["x", "y", "width", "height"],
    only: "desktop",
  },
  {
    name: "sidebar action card",
    selector: `${SCOPE} [data-frame="sidebar"] [data-testid="detail-sidebar-action-card"]`,
    sides: ["x", "y", "width"],
    only: "desktop",
  },
  {
    name: "phone action bar",
    selector: '[data-frame="mobile-bar"]',
    sides: ["x", "y", "width", "height"],
    only: "narrow",
    fixed: true,
  },
]

type DetailType = {
  name: string
  list: string
  detailPrefix: string
  /** A tab to open on the list before its rows show (Borrow's assets sit behind "Borrowable"). */
  reveal?: RegExp
}

const DETAIL_TYPES: readonly DetailType[] = [
  { name: "Lend", list: "/earn", detailPrefix: "/earn/sandbox/" },
  { name: "Borrow pool", list: "/borrow", detailPrefix: "/borrow/sandbox/collateral/" },
  { name: "Borrow asset", list: "/borrow", detailPrefix: "/borrow/sandbox/borrowable/", reveal: /^Borrowable/ },
  { name: "Leverage", list: "/leverage", detailPrefix: "/leverage/sandbox/" },
]

const SCREENS = [
  { name: "1440", viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false },
  { name: "1280", viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false },
  { name: "768", viewport: { width: 768, height: 1024 }, isMobile: false, hasTouch: false },
  { name: "390", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
] as const

type Screen = (typeof SCREENS)[number]

/** What a person reads in the hero and the sidebar card: frame 0 must already say what the loaded page says. */
type HeroSnapshot = {
  title: string
  /** The symbol's text bottom minus the title's text bottom: equal when both sit on one baseline. */
  baselineOffset: number | null
  chips: { label: string; icon: string | null }[]
  priceText: string | null
  priceX: number | null
  ctaText: string | null
  ctaWidth: number | null
  ctaHeight: number | null
}

type Recorded = {
  shifts: { value: number; startTime: number; sources: string[] }[]
  problems: string[]
  frames: number
  firstPaintAt: number | null
  first: HeroSnapshot | null
  last: HeroSnapshot | null
}

/**
 * Installed before any of the page's code: watches layout shifts and, on every frame, the boxes of the detail page
 * once its identity row is on screen. Runs in the page, so it carries its own helpers.
 */
function installRecorder(config: {
  detailPrefix: string
  tolerance: number
  boxes: { name: string; selector: string; sides: string[]; fixed: boolean }[]
}) {
  type Box = { x: number; y: number; width: number; height: number }
  const state = {
    startedAt: 0,
    shifts: [] as { value: number; startTime: number; sources: string[] }[],
    problems: [] as string[],
    frames: 0,
    firstPaintAt: null as number | null,
    first: null as HeroSnapshot | null,
    stopped: false,
  }
  ;(window as unknown as { __t3: typeof state }).__t3 = state

  const nodeName = (node: Node | null | undefined) => {
    if (!node || !(node instanceof Element)) return "(text)"
    const testId = node.getAttribute("data-testid") ?? node.getAttribute("data-frame")
    return `${node.tagName.toLowerCase()}${testId ? `[${testId}]` : ""}.${(node.getAttribute("class") ?? "").split(" ").slice(0, 3).join(".")}`
  }
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & {
        value: number
        hadRecentInput: boolean
        sources?: { node?: Node | null }[]
      })[]) {
        if (entry.hadRecentInput || entry.startTime < state.startedAt) continue
        state.shifts.push({
          value: entry.value,
          startTime: Math.round(entry.startTime),
          sources: (entry.sources ?? []).map((source) => nodeName(source.node)),
        })
      }
    }).observe({ type: "layout-shift", buffered: true })
  } catch {
    state.problems.push("this browser reports no layout shifts")
  }

  const visible = (element: Element) => {
    const rect = element.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return false
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (style.display === "none" || style.visibility === "hidden") return false
    }
    return true
  }
  const read = (selector: string, fixed = false): Box | null => {
    const found = Array.from(document.querySelectorAll(selector)).find(visible)
    if (!found) return null
    const rect = found.getBoundingClientRect()
    // Page coordinates, so a scroll moves nothing; a fixed box stays where it sits on the screen.
    const scrollX = fixed ? 0 : window.scrollX
    const scrollY = fixed ? 0 : window.scrollY
    return { x: rect.x + scrollX, y: rect.y + scrollY, width: rect.width, height: rect.height }
  }

  /** The hero's and the sidebar card's readable parts, read the same way in the shell and on the page. */
  const snapshot = () => {
    const scope = 'main:has([data-frame="identity"])'
    const visibleIn = (selector: string) => Array.from(document.querySelectorAll(selector)).find(visible) ?? null
    const titleRow = visibleIn(`${scope} [data-frame="title"]`)
    const h1 = titleRow?.querySelector("h1") ?? null
    const symbol = h1?.nextElementSibling ?? null
    const textBottom = (element: Element | null) => {
      if (!element) return null
      const range = document.createRange()
      range.selectNodeContents(element)
      const rects = Array.from(range.getClientRects())
      const lastRect = rects.at(-1)
      return lastRect ? lastRect.bottom : null
    }
    const titleBottom = textBottom(h1)
    const symbolBottom = textBottom(symbol)
    const chipRow = titleRow?.nextElementSibling ?? null
    const chips = chipRow
      ? Array.from(chipRow.children).map((chip) => ({
          label: (chip.textContent ?? "").trim(),
          icon: chip.querySelector("img")?.getAttribute("src") ?? null,
        }))
      : []
    const chart = visibleIn(`${scope} [data-frame="chart-card"]`)
    const price = chart?.querySelector(".absolute span") ?? null
    const priceRect = price?.getBoundingClientRect()
    const cta = visibleIn(`${scope} [data-frame="sidebar"] [data-testid="action-footer-primary"]`)
    const ctaRect = cta?.getBoundingClientRect()
    return {
      title: (h1?.textContent ?? "").trim(),
      baselineOffset: titleBottom !== null && symbolBottom !== null ? Math.round((symbolBottom - titleBottom) * 10) / 10 : null,
      chips,
      priceText: price ? (price.textContent ?? "").trim() : null,
      priceX: priceRect ? Math.round(priceRect.x * 10) / 10 : null,
      ctaText: cta ? (cta instanceof HTMLElement ? cta.innerText : cta.textContent ?? "").trim() : null,
      ctaWidth: ctaRect ? Math.round(ctaRect.width) : null,
      ctaHeight: ctaRect ? Math.round(ctaRect.height) : null,
    }
  }
  ;(window as unknown as { __t3snapshot: typeof snapshot }).__t3snapshot = snapshot

  const last = new Map<string, Box>()
  const firstFrame = new Map<string, number>()
  const gone = new Set<string>()
  let identityFrame: number | null = null

  const tick = () => {
    if (state.stopped) return
    if (location.pathname.startsWith(config.detailPrefix)) {
      const identity = read(config.boxes[0]?.selector ?? "")
      if (identity) {
        state.frames += 1
        if (identityFrame === null) {
          identityFrame = state.frames
          state.firstPaintAt = Math.round(performance.now())
          state.first = snapshot()
        }
        for (const spec of config.boxes) {
          const box = read(spec.selector, spec.fixed)
          const before = last.get(spec.name)
          if (!box) {
            if (before && !gone.has(spec.name)) {
              gone.add(spec.name)
              state.problems.push(`${spec.name} vanished at frame ${state.frames} after showing`)
            }
            continue
          }
          if (!firstFrame.has(spec.name)) {
            firstFrame.set(spec.name, state.frames)
            if (state.frames > identityFrame) {
              state.problems.push(`${spec.name} showed ${state.frames - identityFrame} frame(s) after the identity row`)
            }
          }
          if (before) {
            for (const side of spec.sides as (keyof Box)[]) {
              const delta = box[side] - before[side]
              if (Math.abs(delta) > config.tolerance) {
                state.problems.push(
                  `${spec.name} ${side} moved ${Math.round(delta * 10) / 10}px at frame ${state.frames} (${Math.round(before[side] * 10) / 10} → ${Math.round(box[side] * 10) / 10})`,
                )
              }
            }
          }
          last.set(spec.name, box)
        }
      }
    }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

/** Resolves once no request has been in flight for `QUIET_MS`, or after `QUIET_CAP_MS`. */
async function waitForQuietNetwork(page: Page) {
  let inFlight = 0
  let lastChange = Date.now()
  const started = (): void => {
    inFlight += 1
    lastChange = Date.now()
  }
  const ended = (): void => {
    inFlight = Math.max(0, inFlight - 1)
    lastChange = Date.now()
  }
  page.on("request", started)
  page.on("requestfinished", ended)
  page.on("requestfailed", ended)
  const deadline = Date.now() + QUIET_CAP_MS
  try {
    while (Date.now() < deadline) {
      if (inFlight === 0 && Date.now() - lastChange >= QUIET_MS) return
      await page.waitForTimeout(250)
    }
  } finally {
    page.off("request", started)
    page.off("requestfinished", ended)
    page.off("requestfailed", ended)
  }
}

async function startRecording(context: BrowserContext, type: DetailType, screen: Screen) {
  const narrow = screen.viewport.width < 1024
  const boxes = BOXES.filter((box) => !box.only || box.only === (narrow ? "narrow" : "desktop")).map((box) => ({
    name: box.name,
    selector: box.selector,
    sides: [...box.sides],
    fixed: box.fixed ?? false,
  }))
  await context.addInitScript(installRecorder, { detailPrefix: type.detailPrefix, tolerance: TOLERANCE_PX, boxes })
}

async function useMode(context: BrowserContext, baseURL: string, mode: Mode) {
  await context.addCookies([{ name: NETWORK_MODE_COOKIE, value: mode, url: baseURL }])
  await context.addInitScript(
    ({ key, value }) => {
      try {
        window.sessionStorage.setItem(key, value)
      } catch {
        // storage blocked: the cookie still sets the mode for the server's render
      }
    },
    { key: NETWORK_MODE_STORAGE_KEY, value: mode },
  )
}

/** The first visible list row that opens a detail page of this type. */
async function findRow(page: Page, type: DetailType) {
  if (type.reveal) {
    for (const role of ["tab", "button", "link"] as const) {
      const control = page.getByRole(role, { name: type.reveal }).filter({ visible: true }).first()
      if (await control.count()) {
        await control.click()
        break
      }
    }
  }
  // A list row, not a Featured carousel card: the carousel scrolls on its own, so its cards never hold still.
  const row = page.locator(`main a[href^="${type.detailPrefix}"]:not([data-carousel-card])`).filter({ visible: true }).first()
  await expect(row, `${type.name}: no visible detail link on ${type.list}`).toBeVisible({ timeout: 45_000 })
  return row
}

async function skipUnlessModeIsServed(page: Page, mode: Mode) {
  const served = await page.evaluate(() => document.documentElement.getAttribute("data-network-mode"))
  test.skip(served !== mode, `${mode}: this build does not serve it (the page opened on ${served ?? "no mode"})`)
}

async function results(page: Page): Promise<Recorded> {
  return page.evaluate(() => {
    const host = window as unknown as {
      __t3?: Recorded & { stopped: boolean }
      __t3snapshot?: () => HeroSnapshot
    }
    const state = host.__t3
    if (!state)
      return { shifts: [], problems: ["the recorder did not run"], frames: 0, firstPaintAt: null, first: null, last: null }
    state.stopped = true
    return {
      shifts: state.shifts,
      problems: state.problems,
      frames: state.frames,
      firstPaintAt: state.firstPaintAt,
      first: state.first,
      last: host.__t3snapshot ? host.__t3snapshot() : null,
    }
  })
}

/**
 * What frame 0 of a row-click arrival says is what the loaded page says: the title and the symbol on one baseline,
 * the same chips with the same icons, the price at the same place in the same format, and a button of the same size
 * whose label is the page's or not shown at all (the shell cannot know what the wallet allows).
 */
function compareFrameZero(label: string, recorded: Recorded) {
  const { first, last } = recorded
  expect(first, `${label}: no frame 0 was read`).not.toBeNull()
  expect(last, `${label}: the loaded page was not read`).not.toBeNull()
  if (!first || !last) return
  expect(first.title, `${label}: title`).toBe(last.title)
  if (first.baselineOffset !== null && last.baselineOffset !== null) {
    expect(Math.abs(first.baselineOffset - last.baselineOffset), `${label}: symbol baseline`).toBeLessThanOrEqual(0.5)
  }
  expect(first.chips, `${label}: identity chips`).toEqual(last.chips)
  expect(first.priceText, `${label}: price text`).toBe(last.priceText)
  if (first.priceX !== null && last.priceX !== null) {
    expect(Math.abs(first.priceX - last.priceX), `${label}: price x`).toBeLessThanOrEqual(0.5)
  }
  if (first.ctaText !== null && last.ctaText !== null) {
    expect([last.ctaText, ""], `${label}: button label`).toContain(first.ctaText)
    expect(first.ctaWidth, `${label}: button width`).toBe(last.ctaWidth)
    expect(first.ctaHeight, `${label}: button height`).toBe(last.ctaHeight)
  }
}

function check(label: string, recorded: Recorded) {
  const cls = recorded.shifts.reduce((sum, shift) => sum + shift.value, 0)
  expect(recorded.frames, `${label}: the detail page never painted its identity row`).toBeGreaterThan(0)
  expect(recorded.problems, `${label}: boxes moved, showed late or vanished`).toEqual([])
  expect(cls, `${label}: layout shifts ${JSON.stringify(recorded.shifts)}`).toBe(0)
}

/** A detail URL of each type, found once per mode in a context of its own, so every test still starts cold. */
async function discoverDetailUrl(browser: Browser, baseURL: string, mode: Mode, type: DetailType) {
  const context = await browser.newContext({ baseURL })
  try {
    await useMode(context, baseURL, mode)
    const page = await context.newPage()
    await page.goto(type.list, { waitUntil: "load", timeout: 60_000 })
    const served = await page.evaluate(() => document.documentElement.getAttribute("data-network-mode"))
    if (served !== mode) return null
    const row = await findRow(page, type).catch(() => null)
    return row ? await row.getAttribute("href") : null
  } finally {
    await context.close()
  }
}

async function anvilAnswers(): Promise<boolean> {
  try {
    const response = await fetch(ANVIL_RPC_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
      signal: AbortSignal.timeout(3_000),
    })
    const body = (await response.json()) as { result?: unknown }
    return typeof body.result === "string"
  } catch {
    return false
  }
}

for (const mode of ["sandbox", "anvil"] as const) {
  test.describe(`detail pages' first load on ${mode}`, () => {
    const urls = new Map<string, string | null>()
    let modeSkip: string | null = null

    test.beforeAll(async ({ browser }, testInfo) => {
      test.setTimeout(240_000)
      const baseURL = testInfo.project.use.baseURL
      if (!baseURL) throw new Error("No baseURL: set PLAYWRIGHT_BASE_URL")
      if (mode === "anvil" && !(await anvilAnswers())) {
        modeSkip = `Anvil: the build's chain at ${ANVIL_RPC_URL} does not answer (set ANVIL_RPC_URL, or start it)`
        return
      }
      for (const type of DETAIL_TYPES) urls.set(type.name, await discoverDetailUrl(browser, baseURL, mode, type))
      if ([...urls.values()].every((url) => url === null)) {
        modeSkip = `${mode}: no detail rows on the lists (the build does not serve this mode, or its data is not there)`
      }
    })

    for (const screen of SCREENS) {
      test.describe(`at ${screen.name}px`, () => {
        test.use({ viewport: screen.viewport, isMobile: screen.isMobile, hasTouch: screen.hasTouch })

        for (const type of DETAIL_TYPES) {
          test(`${type.name}: list → row click, cold cache`, async ({ context, page, baseURL }) => {
            test.setTimeout(120_000)
            test.skip(modeSkip !== null, modeSkip ?? "")
            await useMode(context, baseURL ?? "", mode)
            await startRecording(context, type, screen)
            await page.goto(type.list, { waitUntil: "load", timeout: 60_000 })
            await skipUnlessModeIsServed(page, mode)
            const row = await findRow(page, type)
            await row.scrollIntoViewIfNeeded()
            const href = await row.getAttribute("href")
            // Only what follows the click counts.
            await page.evaluate(() => {
              const state = (window as unknown as { __t3?: { startedAt: number; shifts: unknown[] } }).__t3
              if (!state) return
              state.startedAt = performance.now()
              state.shifts.length = 0
            })
            await row.click()
            await page.waitForURL((url) => url.pathname.startsWith(type.detailPrefix), { timeout: 30_000 })
            await expect(page.locator(`${SCOPE} [data-hero-chart-slot]`).filter({ visible: true }).first()).toBeVisible({
              timeout: 45_000,
            })
            await waitForQuietNetwork(page)
            const recorded = await results(page)
            check(`${type.name} ${mode} ${screen.name}px click → ${href ?? page.url()}`, recorded)
            compareFrameZero(`${type.name} ${mode} ${screen.name}px click → ${href ?? page.url()}`, recorded)
          })

          test(`${type.name}: direct visit, cold cache`, async ({ context, page, baseURL }) => {
            test.setTimeout(120_000)
            test.skip(modeSkip !== null, modeSkip ?? "")
            const url = urls.get(type.name) ?? null
            test.skip(url === null, `${type.name} ${mode}: no detail row on ${type.list} to open`)
            await useMode(context, baseURL ?? "", mode)
            await startRecording(context, type, screen)
            await page.goto(url ?? type.detailPrefix, { waitUntil: "domcontentloaded", timeout: 60_000 })
            await skipUnlessModeIsServed(page, mode)
            await expect(page.locator(`${SCOPE} [data-hero-chart-slot]`).filter({ visible: true }).first()).toBeVisible({
              timeout: 45_000,
            })
            await waitForQuietNetwork(page)
            check(`${type.name} ${mode} ${screen.name}px direct → ${url ?? ""}`, await results(page))
          })
        }
      })
    }
  })
}
