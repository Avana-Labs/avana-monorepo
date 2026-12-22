import { expect, test, type Page } from "@playwright/test"

/**
 * S7-108: a guest's visit prints nothing red or yellow. Unlike app-audit.spec.ts it lets no message through as benign:
 * errors, warnings, uncaught exceptions, failed requests and the DevTools "Issues" (CSP, cookies, deprecations) all
 * fail it, on a phone and a desktop, in the Sandbox and on Ethereum Sepolia. Only what another site's script or
 * extension prints is left out. It runs only when asked, until a deployment passes it once:
 * `STRICT_CONSOLE=1 PLAYWRIGHT_BASE_URL=https://... npx playwright test clean-console`.
 */

const ROUTES = ["/", "/borrow", "/lend", "/loop", "/portfolio", "/umbrella", "/swap", "/rewards", "/transactions", "/ask"]
const NETWORKS = ["sandbox", "ethereum-sepolia"] as const
const VIEWPORTS = { desktop: { width: 1440, height: 900 }, phone: { width: 375, height: 812 } }
/** Long enough for what waits for an idle page (prices, preloaded tabs) and for the browser's unused-preload warning. */
const SETTLE_MS = 6_000

/**
 * Let through on localhost only, since a deployment has none of them: Next's dev overlay, Ask AI's "not set up" answer
 * (it needs a server key), and the dev server asking for the body font a second time (the live build asks once).
 */
const LOCAL_ONLY = /next-devtools|\/api\/ask-ai\/session|fonts\/diatype\/.* was preloaded using link preload but not used/

type Issue = { code: string; details: Record<string, unknown> }

async function collect(page: Page, origin: string) {
  const found: string[] = []
  const local = new URL(origin).hostname === "localhost"
  const add = (line: string) => {
    if (!(local && LOCAL_ONLY.test(line))) found.push(line)
  }
  const ours = (url: string) => !url || url.startsWith(origin) || url.startsWith("webpack") || !/^https?:/.test(url)
  page.on("console", (message) => {
    if (message.type() !== "error" && message.type() !== "warning") return
    const { url } = message.location()
    if (ours(url)) add(`${message.type()}: ${message.text().slice(0, 400)} (${url.split("?")[0]})`)
  })
  page.on("pageerror", (error) => add(`uncaught: ${error.message.slice(0, 400)}`))
  page.on("response", (response) => {
    if (response.status() >= 400 && ours(response.url())) add(`http ${response.status()}: ${response.url().split("?")[0]}`)
  })
  const devtools = await page.context().newCDPSession(page)
  devtools.on("Audits.issueAdded", ({ issue }) => {
    const { code, details } = issue as unknown as Issue
    add(`issue: ${code} ${JSON.stringify(details).slice(0, 400)}`)
  })
  await devtools.send("Audits.enable")
  return found
}

test.skip(!process.env.STRICT_CONSOLE, "runs with STRICT_CONSOLE=1")

for (const network of NETWORKS) {
  for (const [device, viewport] of Object.entries(VIEWPORTS)) {
    test(`a guest's ${device} visit on ${network} prints no error, warning or issue`, async ({ browser, baseURL }) => {
      test.setTimeout(ROUTES.length * 45_000)
      const origin = new URL(baseURL ?? "http://localhost:3000").origin
      const context = await browser.newContext({ viewport })
      await context.addCookies([{ name: "avana_network_mode", value: network, url: origin }])
      await context.addInitScript((mode) => sessionStorage.setItem("avana.network-mode", mode), network)
      const report: Record<string, string[]> = {}
      for (const route of ROUTES) {
        const page = await context.newPage()
        const found = await collect(page, origin)
        await page.goto(`${origin}${route}`, { waitUntil: "load", timeout: 60_000 })
        await page.waitForTimeout(SETTLE_MS)
        if (found.length > 0) report[route] = [...new Set(found)]
        await page.close()
      }
      await context.close()
      expect(report).toEqual({})
    })
  }
}
