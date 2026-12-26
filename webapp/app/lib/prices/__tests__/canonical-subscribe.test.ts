import { afterEach, describe, expect, it, vi } from "vitest"
import { resetCanonicalPrices, setCanonicalPrices, subscribeCanonicalPrices } from "../canonical"

afterEach(() => resetCanonicalPrices())

describe("subscribeCanonicalPrices", () => {
  it("tells a reader each time a price changes, and not for the same prices again", () => {
    const listener = vi.fn()
    const stop = subscribeCanonicalPrices(listener)
    setCanonicalPrices({ eth: 1578.52 })
    setCanonicalPrices({ ETH: 1578.52 })
    expect(listener).toHaveBeenCalledTimes(1)
    setCanonicalPrices({ eth: 1577 })
    expect(listener).toHaveBeenCalledTimes(2)
    stop()
    setCanonicalPrices({ eth: 1580 })
    expect(listener).toHaveBeenCalledTimes(2)
  })
})
