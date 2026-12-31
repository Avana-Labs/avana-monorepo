#!/usr/bin/env node
import { spawn } from "node:child_process"
import process from "node:process"
import { chromium } from "playwright"

const PORT = 3217
const LATENCY_MS = 100
/** Click to content on CI's slow two-core machine; a person's computer is several times faster. */
const BUDGET_MS = 600
const base = process.argv[2] ?? `http://localhost:${PORT}`
const PAGES = ["/earn", "/borrow", "/leverage", "/portfolio", "/rewards", "/umbrella", "/ask", "/"]

const server = process.argv[2]
  ? null
  : spawn(process.execPath, ["scripts/run-next.mjs", "start", "-p", String(PORT)], { stdio: "inherit" })
process.on("exit", () => server?.kill())

async function ready() {
  for (let i = 0; i < 60; i++) {
    if (await fetch(base).then((r) => r.ok, () => false)) return
    await new Promise((resolve) => setTimeout(resolve, 1_000))
  }
  throw new Error(`${base} did not answer`)
}

const open = (page, selector) =>
  page.evaluate(async (query) => {
    const onScreen = (e) => {
      const r = e.getBoundingClientRect()
      return r.width > 2 && r.height > 2 && r.top < innerHeight && r.bottom > 0
    }
    const link = [...document.querySelectorAll(query)].find(onScreen)
    if (!link) return null
    const to = new URL(link.href).pathname
    link.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }))
    link.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))
    const from = performance.now()
    link.click()
    const times = {}
    while (performance.now() - from < 10_000 && times.whole === undefined) {
      await new Promise((resolve) => requestAnimationFrame(resolve))
      if (location.pathname !== to) continue
      const main = document.querySelector("main")
      const now = Math.round(performance.now() - from)
      if ((main?.innerText ?? "").trim().length > 40) times.content ??= now
      const waiting = [...(main?.querySelectorAll("[class*=animate-pulse],[class*=skeleton]") ?? [])].some(onScreen)
      if (times.content !== undefined && !waiting) times.whole = now
    }
    return { to, ...times }
  }, selector)

await ready()
const browser = await chromium.launch()
const failures = []
for (const [name, viewport] of [["desktop", { width: 1440, height: 900 }]]) {
  const context = await browser.newContext({ viewport })
  await context.addCookies([{ name: "avana_network_mode", value: "sandbox", url: base }])
  await context.addInitScript(() => sessionStorage.setItem("avana.network-mode", "sandbox"))
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  await cdp.send("Network.enable")
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: LATENCY_MS, downloadThroughput: -1, uploadThroughput: -1 })
  let asked = []
  page.on("request", (request) => {
    if (request.url().includes("_rsc=") && !request.headers()["next-router-prefetch"]) asked.push(new URL(request.url()).pathname)
  })
  const paint = () => page.evaluate(() => Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0))
  await page.goto(`${base}/`, { waitUntil: "load" })
  console.log(`${name}: first visit painted at ${await paint()} ms`)
  // A person moves the pointer while reading, before a click: pages warm up from the visitor's first move, never on the page's
  // own load. One move at load can land before the page listens, so it moves once a second, as a person does.
  for (let second = 0; second < 8; second++) {
    await page.mouse.move(700 + second * 5, 450)
    await page.waitForTimeout(1_000)
  }
  for (const round of ["first", "again"]) {
    for (const href of PAGES) {
      asked = []
      const times = await open(page, `header a[href="${href}"]`)
      const waited = asked.includes(href)
      console.log(`${name} ${round} ${href}: ${JSON.stringify(times)}${waited ? " asked the server on click" : ""}`)
      if (!times?.content || times.content > BUDGET_MS || waited) failures.push(`${name} ${round} ${href}`)
      await page.waitForTimeout(1_200)
    }
  }
  for (const [list, prefix] of [["/borrow", "/borrow/sandbox/collateral/"], ["/earn", "/earn/sandbox/"], ["/leverage", "/leverage/sandbox/"]]) {
    await open(page, `header a[href="${list}"]`)
    await page.waitForTimeout(1_500)
    const link = `main a[href^="${prefix}"]`
    await page.evaluate((query) => {
      const row = [...document.querySelectorAll(query)].find((e) => e.getBoundingClientRect().width > 2)
      row?.scrollIntoView({ block: "center" })
    }, link)
    await page.waitForTimeout(300)
    const box = await page.locator(link).evaluateAll((all) => all.map((e) => e.getBoundingClientRect()).find((r) => r.width > 2 && r.top > 0 && r.bottom < innerHeight))
    if (box) await page.mouse.move(box.x + 5, box.y + 5)
    await page.waitForTimeout(300)
    const rows = await page.locator(link).count()
    const detail = await open(page, link)
    console.log(`${name} detail of ${list}: ${JSON.stringify(detail)}${detail ? "" : `, ${rows} row links on the page`}`)
    if (detail && (!detail.content || detail.content > BUDGET_MS)) failures.push(`${name} detail of ${list}`)
    await page.waitForTimeout(1_200)
  }
  for (const href of PAGES) {
    await page.goto(base + href, { waitUntil: "load" })
    console.log(`${name} coming back to ${href}: painted at ${await paint()} ms`)
  }
  await context.close()
}
await browser.close()
if (failures.length > 0) console.error(`Slow or fetched on click: ${failures.join(", ")}`)
process.exit(failures.length > 0 ? 1 : 0)
