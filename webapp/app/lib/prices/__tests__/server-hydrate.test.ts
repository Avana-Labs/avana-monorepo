import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const fetchTokenPrices = vi.hoisted(() => vi.fn<() => Promise<Record<string, number> | null>>())
vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ unstable_cache: (read: typeof fetchTokenPrices) => read, io: async () => {} }))
vi.mock("../server-snapshot", () => ({ fetchTokenPrices }))
vi.mock("../canonical", () => ({ setCanonicalPrices: vi.fn() }))

describe("server price seed", () => {
  beforeEach(() => {
    fetchTokenPrices.mockReset()
    vi.resetModules()
    vi.useFakeTimers({ toFake: ["Date"] })
  })
  afterEach(() => vi.useRealTimers())

  it("shares public cache reads within a render burst and refreshes after expiry", async () => {
    const { loadServerTokenPrices } = await import("../server-hydrate")
    fetchTokenPrices.mockResolvedValueOnce({ eth: 3000 }).mockResolvedValueOnce({ eth: 3100 })

    const prices = await Promise.all(Array.from({ length: 100 }, () => loadServerTokenPrices()))

    expect(prices).toEqual(Array.from({ length: 100 }, () => ({ eth: 3000 })))
    await expect(loadServerTokenPrices()).resolves.toEqual({ eth: 3000 })
    expect(fetchTokenPrices).toHaveBeenCalledTimes(1)
    vi.setSystemTime(Date.now() + 2_001)
    await expect(loadServerTokenPrices()).resolves.toEqual({ eth: 3100 })
    expect(fetchTokenPrices).toHaveBeenCalledTimes(2)
  })

  it("allows a later request to recover after an unavailable seed", async () => {
    const { loadServerTokenPrices } = await import("../server-hydrate")
    fetchTokenPrices.mockResolvedValueOnce(null).mockResolvedValueOnce({ eth: 3000 })

    await expect(loadServerTokenPrices()).resolves.toEqual({})
    await expect(loadServerTokenPrices()).resolves.toEqual({ eth: 3000 })
  })
})
