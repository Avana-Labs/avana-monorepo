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

  it("are fetched when the page was served with none", async () => {
    await bootWith({})
    expect(asked).toContain("/api/token-prices")
  }, 60_000)

  it("never take an implausible page price", async () => {
    const prices = await bootWith({ eth: 4321, usdc: 900 })
    expect(prices.usdc).toBeLessThan(2)
  }, 60_000)

  it("follow the app's live prices after the session opens", async () => {
    await bootWith({ eth: 2000, weth: 2000, usdc: 1 })
    const { setCanonicalPrices } = await import("@/app/lib/prices/canonical")
    setCanonicalPrices({ eth: 2100.5, weth: 2100.5, usdc: 1.0002 })
    const { runSandboxQuery } = await import("../client")
    await vi.waitFor(
      async () => {
        const rows = (await runSandboxQuery("prices:getPrices", {})) as { symbol: string; priceUsd: number }[]
        const prices = Object.fromEntries(rows.map((row) => [row.symbol.toLowerCase(), row.priceUsd]))
        expect(prices.weth).toBe(2100.5)
        expect(prices.eth).toBe(2100.5)
        expect(prices.usdc).toBe(1.0002)
      },
      { timeout: 20_000, interval: 100 },
    )
  }, 60_000)
})
