import { beforeEach, describe, expect, it, vi } from "vitest"

const query = vi.fn()
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    query = query
  },
}))

import { GET } from "../route"

const get = (q: string) => GET(new Request(`https://app.test/api/q?${q}`))

describe("/api/q", () => {
  beforeEach(() => {
    query.mockReset()
    process.env.NEXT_PUBLIC_CONVEX_URL = "https://example.convex.cloud"
  })

  it("serves a listed public read with a CDN cache header", async () => {
    query.mockResolvedValue({ rows: [1] })
    const r = await get(`f=hubAssets:list&a=${encodeURIComponent('{"chainId":11155111}')}`)
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ value: { rows: [1] } })
    expect(query).toHaveBeenCalledWith("hubAssets:list", { chainId: 11155111 })
    expect(r.headers.get("CDN-Cache-Control")).toMatch(/s-maxage=10/)
  })

  it("refuses a read that is not listed", async () => {
    const r = await get("f=collateralMarkets:list&a=%7B%7D")
    expect(r.status).toBe(404)
    expect(query).not.toHaveBeenCalled()
  })

  it("refuses arguments that are not an object", async () => {
    expect((await get("f=hubAssets:list&a=%5B1%5D")).status).toBe(400)
    expect((await get("f=hubAssets:list&a=nope")).status).toBe(400)
  })

  it("is never cached when Convex fails", async () => {
    query.mockRejectedValue(new Error("down"))
    const r = await get("f=hubAssets:list&a=%7B%7D")
    expect(r.status).toBe(502)
    expect(r.headers.get("Cache-Control")).toBe("no-store")
  })
})
