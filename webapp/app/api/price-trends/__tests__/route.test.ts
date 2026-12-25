import { beforeEach, describe, expect, it, vi } from "vitest"

const read = vi.hoisted(() => ({ trends: {} as Record<string, number[]> }))
vi.mock("../fetch-price-trends", () => ({ fetchPriceTrends: async () => read.trends }))

import { GET } from "../route"

const request = (site: string) => new Request("http://localhost/api/price-trends", { headers: { host: "localhost", "sec-fetch-site": site } })

beforeEach(() => {
  read.trends = {}
})

describe("/api/price-trends", () => {
  it("answers the app's own pages, and lets the CDN keep the answer", async () => {
    read.trends = { eth: [1, 2] }
    const response = await GET(request("same-origin"))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ eth: [1, 2] })
    expect(response.headers.get("CDN-Cache-Control")).toContain("s-maxage=600")
  })

  it("refuses another site, and never caches an empty answer", async () => {
    expect((await GET(request("cross-site"))).status).toBe(403)
    const empty = await GET(request("same-origin"))
    expect(empty.status).toBe(502)
    expect(empty.headers.get("CDN-Cache-Control")).toBeNull()
  })
})
