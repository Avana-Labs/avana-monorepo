import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("next/cache", () => ({ cacheLife: () => undefined }))
vi.mock("@sandbox/app/lib/sandbox-engine/prices", () => ({
  TOKEN_LLAMA_IDS: { usdc: "coingecko:usd-coin" },
  isPlausibleTokenPrice: () => true,
}))
vi.mock("@sandbox/app/lib/tokens/registry", () => ({ registryStockPriceIds: () => ({}) }))

afterEach(() => vi.unstubAllGlobals())

describe("the day's price lines", () => {
  it("draws tBTC and USDS, which the swap picker lists, beside the feed's own tokens", async () => {
    const start = Math.floor(Date.now() / 1000) - 86_400
    const requested: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (!url.startsWith("https://coins.llama.fi/")) return new Response("", { status: 404 })
        const ids = decodeURIComponent(url.split("/chart/")[1]!.split("?")[0]!).split(",")
        requested.push(...ids)
        const coins = Object.fromEntries(
          ids.map((id) => [id, { prices: [{ timestamp: start, price: 1 }, { timestamp: start + 3_600, price: 1.01 }] }]),
        )
        return Response.json({ coins })
      }),
    )
    const { fetchPriceTrends } = await import("../fetch-price-trends")
    const trends = await fetchPriceTrends()
    expect(requested).toEqual(expect.arrayContaining(["coingecko:tbtc", "coingecko:usds", "coingecko:usd-coin"]))
    expect(trends.tbtc).toEqual([1, 1.01])
    expect(trends.usds).toEqual([1, 1.01])
    expect(trends.usdc).toEqual([1, 1.01])
  })
})
