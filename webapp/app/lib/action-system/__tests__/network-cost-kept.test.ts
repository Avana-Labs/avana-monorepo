// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { keptGasPrice } from "../network-cost"

afterEach(() => window.localStorage.clear())

describe("kept gas price", () => {
  it("gives the price this device last read, for a refreshed page's cost line", () => {
    const now = 1_000_000_000
    window.localStorage.setItem("avana:gas-price:v1:11155111", JSON.stringify({ price: "1500000000", at: now - 60_000 }))
    expect(keptGasPrice(11155111, now)).toBe(1_500_000_000n)
  })

  it("gives nothing for an old, missing or broken copy", () => {
    const now = 1_000_000_000
    expect(keptGasPrice(11155111, now)).toBeNull()
    window.localStorage.setItem("avana:gas-price:v1:11155111", JSON.stringify({ price: "1500000000", at: now - 2 * 60 * 60_000 }))
    expect(keptGasPrice(11155111, now)).toBeNull()
    window.localStorage.setItem("avana:gas-price:v1:11155111", "{oops")
    expect(keptGasPrice(11155111, now)).toBeNull()
  })
})
