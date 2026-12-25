import { beforeEach, describe, expect, it, vi } from "vitest"

const read = vi.hoisted(() => ({ index: {} as Record<string, unknown[]>, modes: [] as string[] }))
vi.mock("@/app/lib/search/search-index-server", () => ({ buildSearchIndex: async () => read.index }))
vi.mock("@/app/lib/network-mode/server", () => ({
  readNetworkMode: async () => "sandbox",
  withNetworkMode: async (mode: string, run: () => Promise<unknown>) => {
    read.modes.push(mode)
    return run()
  },
}))
vi.mock("@/app/lib/network-mode/modes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/modes")>()),
  isNetworkModeDeployed: () => true,
}))

import { GET } from "../route"

const request = (query: string, site = "same-origin") =>
  new Request(`http://localhost/api/search-index${query}`, { headers: { host: "localhost", "sec-fetch-site": site } })

beforeEach(() => {
  read.index = { pools: [1], assets: [1], lendMarkets: [1], loopMarkets: [1] }
  read.modes = []
})

describe("/api/search-index", () => {
  it("lets the CDN share an index whose address names its network, read for that network", async () => {
    const response = await GET(request("?network=ethereum-sepolia"))
    expect(read.modes).toEqual(["ethereum-sepolia"])
    expect(response.headers.get("CDN-Cache-Control")).toContain("s-maxage=60")
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=30")
  })

  // The address must decide a shared copy: one that followed the cookie would hand Sandbox's markets to Sepolia.
  it("never shares an index that follows the cookie", async () => {
    for (const query of ["", "?network=nowhere"]) {
      const response = await GET(request(query))
      expect(response.headers.get("CDN-Cache-Control")).toBeNull()
      expect(response.headers.get("Cache-Control")).toBe("no-store")
    }
  })

  it("never shares an index with a list missing, nor the refusal of another site", async () => {
    read.index = { ...read.index, pools: [] }
    expect((await GET(request("?network=sandbox"))).headers.get("Cache-Control")).toBe("no-store")
    const refused = await GET(request("?network=sandbox", "cross-site"))
    expect(refused.status).toBe(403)
    expect(refused.headers.get("CDN-Cache-Control")).toBeNull()
  })
})
