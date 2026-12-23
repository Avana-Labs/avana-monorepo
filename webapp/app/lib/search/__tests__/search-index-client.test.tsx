import { afterEach, describe, expect, it, vi } from "vitest"

const EMPTY = { pools: [], assets: [], lendMarkets: [], loopMarkets: [] }

function setNetworkCookie(mode: string) {
  document.cookie = `avana_network_mode=${mode}; path=/`
}

// Fable, 22 Dec: on Sepolia the search listed the Sandbox markets. The index is read for the tab's own network, named
// in the address, and read again when the network changes.
describe("search index client", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it("names the tab's network in the read and reads again for another network", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(EMPTY), { status: 200 }))
    vi.stubGlobal("fetch", fetchMock)
    const { fetchSearchIndex, readyClientSearchIndex } = await import("../search-index-client")

    setNetworkCookie("sandbox")
    await fetchSearchIndex()
    await fetchSearchIndex()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/search-index?network=sandbox")
    expect(readyClientSearchIndex()).toEqual(EMPTY)

    setNetworkCookie("ethereum-sepolia")
    expect(readyClientSearchIndex()).toBeNull()
    await fetchSearchIndex()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/search-index?network=ethereum-sepolia")
  })
})
