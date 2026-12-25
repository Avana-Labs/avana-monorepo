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

  // Every distinct argument costs a Convex call, so what no page sends is refused before it does.
  it.each([
    ['{"slug":{"$ne":1}}', "a nested value"],
    [`{"slug":"${"x".repeat(200)}"}`, "a long value"],
    [`{"slugs":["${"x".repeat(5_000)}"]}`, "a long query"],
    ['{"a":1,"b":1,"c":1,"d":1,"e":1,"f":1,"g":1}', "too many arguments"],
  ])("refuses %s without asking Convex", async (args) => {
    const r = await get(`f=markets:getMarketSnapshot&a=${encodeURIComponent(args)}`)
    expect(r.status).toBe(400)
    expect(query).not.toHaveBeenCalled()
  })

  it("serves a list of market slugs", async () => {
    query.mockResolvedValue([])
    expect((await get(`f=markets:getLendSparklines&a=${encodeURIComponent('{"slugs":["sepolia-main-usdc","sepolia-main-gho"]}')}`)).status).toBe(200)
  })

  it("never makes a copy per wallet of a board", async () => {
    const r = await get(`f=${encodeURIComponent("wallet/rewards:leaderboard")}&a=${encodeURIComponent('{"wallet":"0x00000000000000000000000000000000000000a1"}')}`)
    expect(r.status).toBe(400)
    expect(query).not.toHaveBeenCalled()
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
