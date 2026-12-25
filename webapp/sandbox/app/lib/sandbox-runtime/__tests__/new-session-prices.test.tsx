import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/** A new Sandbox session opens on the prices its page already shows instead of fetching them a second time. */

const asked: string[] = []

beforeEach(() => {
  asked.length = 0
  vi.resetModules()
  window.sessionStorage.clear()
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(String(url).split("?")[0])
    return new Response("{}", { status: 503 })
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function bootWith(pagePrices: Record<string, number>) {
  const { setCanonicalPrices } = await import("@/app/lib/prices/canonical")
  setCanonicalPrices(pagePrices)
  const { getSandboxEngine, runSandboxQuery } = await import("../client")
  await getSandboxEngine()
  const rows = (await runSandboxQuery("prices:getPrices", {})) as { symbol: string; priceUsd: number }[]
  return Object.fromEntries(rows.map((row) => [row.symbol.toLowerCase(), row.priceUsd]))
}

describe("a new Sandbox session's prices", () => {
  it("are the page's, with no second token price request, and live ones follow a minute later", async () => {
    const timers = vi.spyOn(window, "setTimeout")
    // WETH is priced as ETH (price-aliases.ts), so the page's ETH price is the one that counts.
    const prices = await bootWith({ eth: 4321, weth: 4300, usdc: 1 })
    expect(prices.eth).toBe(4321)
    expect(prices.weth).toBe(4321)
    expect(asked.filter((url) => url === "/api/token-prices")).toEqual([])
    expect(asked.filter((url) => url === "/api/stock-prices")).toHaveLength(1)

    const later = timers.mock.calls.find(([, ms]) => ms === 60_000)
    ;(later?.[0] as () => void)()
    await vi.waitFor(() => expect(asked).toContain("/api/token-prices"))
  }, 60_000)

  it("are fetched when the page was served with none", async () => {
    await bootWith({})
    expect(asked).toContain("/api/token-prices")
  }, 60_000)

  it("never take an implausible page price", async () => {
    const prices = await bootWith({ eth: 4321, usdc: 900 })
    expect(prices.usdc).toBeLessThan(2)
  }, 60_000)
})
