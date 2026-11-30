import { beforeEach, describe, expect, it, vi } from "vitest"
import { loadServerTokenPrices } from "../server-hydrate"

const fetchTokenPrices = vi.hoisted(() => vi.fn<() => Promise<Record<string, number> | null>>())
vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ unstable_cache: (read: typeof fetchTokenPrices) => read }))
vi.mock("../server-snapshot", () => ({ fetchTokenPrices }))
vi.mock("../canonical", () => ({ setCanonicalPrices: vi.fn() }))

describe("server price seed", () => {
  beforeEach(() => fetchTokenPrices.mockReset())

  it("shares a public cache read across concurrent page renders and refreshes on the next read", async () => {
    fetchTokenPrices.mockResolvedValueOnce({ eth: 3000 }).mockResolvedValueOnce({ eth: 3100 })

    const prices = await Promise.all(Array.from({ length: 100 }, () => loadServerTokenPrices()))

    expect(prices).toEqual(Array.from({ length: 100 }, () => ({ eth: 3000 })))
    expect(fetchTokenPrices).toHaveBeenCalledTimes(1)
    await expect(loadServerTokenPrices()).resolves.toEqual({ eth: 3100 })
    expect(fetchTokenPrices).toHaveBeenCalledTimes(2)
  })

  it("allows a later request to recover after an unavailable seed", async () => {
    fetchTokenPrices.mockResolvedValueOnce(null).mockResolvedValueOnce({ eth: 3000 })

    await expect(loadServerTokenPrices()).resolves.toEqual({})
    await expect(loadServerTokenPrices()).resolves.toEqual({ eth: 3000 })
  })
})
