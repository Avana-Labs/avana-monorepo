import { describe, expect, it, vi } from "vitest"

describe("why a chain has no routers here", () => {
  it("before Convex answers, Avana cannot be reached; after, the manifest has none", async () => {
    vi.resetModules()
    const { ROUTERS_UNAVAILABLE, ROUTERS_UNREACHABLE, routerAddresses, routersMissing, setRouterAddresses } = await import("../router-addresses")
    expect(routerAddresses(11155111)).toBeNull()
    expect(routersMissing()).toBe(ROUTERS_UNREACHABLE)
    setRouterAddresses([])
    expect(routersMissing()).toBe(ROUTERS_UNAVAILABLE)
  })
})
