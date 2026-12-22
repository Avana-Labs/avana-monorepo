import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

/*
 * Where each page's function runs (vercel.json). Every page is rendered per request: the root layout reads the
 * visitor's cookies and the CSP nonce, so the edge holds only the response headers and the whole HTML comes from the
 * function. Measured with Globalping on 22 Dec 2026 (median of four full downloads): Trade, in five regions, took
 * 330 ms from Singapore and 618 ms from Sydney; Portfolio, in iad1 alone, 517 ms and 912 ms.
 *
 * A page runs in the five regions only if its own server render reads nothing over the network. Services/convex is in
 * US East: a function in Singapore that asks it for market data crosses the ocean once per wave of reads (Lend and
 * Borrow make two, a Borrow or Loop market page three) where a function in iad1 lets the browser cross it once. A
 * signed-in visitor's session check in the root layout is one such crossing on every page, which is why a page with
 * no reads of its own is never slower in a far region, and a page with reads can be.
 */
const root = resolve(__dirname, "../../../..")
const config = JSON.parse(readFileSync(resolve(root, "vercel.json"), "utf8")) as {
  functions: Record<string, { regions?: string[] }>
}
const TRADE = "app/page.tsx"
const pages = Object.keys(config.functions)

describe("the regions each page's function runs in", () => {
  it("names pages that exist, so a renamed page never falls back to one region unnoticed", () => {
    for (const page of pages) expect(existsSync(resolve(root, page)), page).toBe(true)
  })

  it("runs Portfolio, Rewards and Umbrella where Trade runs", () => {
    const regions = config.functions[TRADE]!.regions
    expect(regions).toEqual(["iad1", "sfo1", "fra1", "sin1", "syd1"])
    for (const page of ["app/portfolio/page.tsx", "app/rewards/page.tsx", "app/umbrella/page.tsx"]) {
      expect(config.functions[page]?.regions, page).toEqual(regions)
    }
  })

  it("lists only pages whose own render reads no market data on the server", () => {
    for (const page of pages) {
      const source = readFileSync(resolve(root, page), "utf8")
      expect(source, page).not.toMatch(/data\/providers|data-server|publicConvexClient|preloadQuery|detail-page\//)
    }
  })
})
