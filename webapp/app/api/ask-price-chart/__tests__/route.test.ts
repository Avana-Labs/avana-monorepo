import { beforeEach, describe, expect, it, vi } from "vitest"

const read = vi.hoisted(() => ({ lines: {} as Record<string, Array<{ t: number; v: number }>>, calls: [] as string[] }))
vi.mock("../fetch-ask-price-chart", () => ({
  fetchAskPriceChart: async (id: string, range: string) => {
    read.calls.push(`${id}:${range}`)
    const points = read.lines[id]
    if (!points) throw new Error("no history")
    return points
  },
}))

import { GET } from "../route"

const request = (query: string, site = "same-origin") =>
  new Request(`http://localhost/api/ask-price-chart?${query}`, { headers: { host: "localhost", "sec-fetch-site": site } })

beforeEach(() => {
  read.lines = {}
  read.calls = []
})

describe("/api/ask-price-chart", () => {
  it("answers a chart's tokens at a range, and lets the CDN keep the answer", async () => {
    read.lines = { ethereum: [{ t: 1, v: 3000 }, { t: 2, v: 3100 }], bitcoin: [{ t: 1, v: 90_000 }, { t: 2, v: 91_000 }] }
    const response = await GET(request("symbols=ETH,btc&range=7D"))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      range: "7D",
      series: [
        { symbol: "ETH", coingeckoId: "ethereum", points: read.lines.ethereum, source: "DefiLlama" },
        { symbol: "BTC", coingeckoId: "bitcoin", points: read.lines.bitcoin, source: "DefiLlama" },
      ],
    })
    expect(read.calls).toEqual(["ethereum:7D", "bitcoin:7D"])
    expect(response.headers.get("CDN-Cache-Control")).toContain("s-maxage=300")
  })

  it("refuses another site, a token it does not chart, a fourth token or an unknown range", async () => {
    expect((await GET(request("symbols=ETH&range=7D", "cross-site"))).status).toBe(403)
    expect((await GET(request("symbols=NOTACOIN&range=7D"))).status).toBe(400)
    expect((await GET(request("symbols=ETH,BTC,SOL,LINK&range=7D"))).status).toBe(400)
    expect((await GET(request("symbols=ETH&range=5Y"))).status).toBe(400)
    expect(read.calls).toEqual([])
  })

  it("answers 404, never cached, when any line is not there", async () => {
    read.lines = { ethereum: [{ t: 1, v: 3000 }, { t: 2, v: 3100 }] }
    const response = await GET(request("symbols=ETH,BTC&range=1Y"))
    expect(response.status).toBe(404)
    expect(response.headers.get("Cache-Control")).toBe("no-store")
    expect(response.headers.get("CDN-Cache-Control")).toBeNull()
  })
})
