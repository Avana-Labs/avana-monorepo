import { afterEach, describe, expect, it, vi } from "vitest"
import { GET } from "../route"

describe("FX rate upstream", () => {
  const request = new Request("http://localhost/api/fx-rates")
  afterEach(() => vi.unstubAllGlobals())

  it("reports unavailable rates when the connection fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("connection failed")))
    const response = await GET(request)
    expect(response.status).toBe(502)
    expect(await response.json()).toEqual({ result: "error", rates: null })
  })

  it("reports unavailable rates when the provider sends invalid JSON", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("unavailable")))
    expect((await GET(request)).status).toBe(502)
  })
})
