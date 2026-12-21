import { describe, expect, it } from "vitest"
import { formatTokenQuantity } from "@/app/lib/lend-system/read-model"
import { registryBaselinePrices } from "@sandbox/app/lib/tokens/registry"

describe("stock token amounts on the Lend list", () => {
  it("never renders NaN for an unpriced market", () => {
    expect(formatTokenQuantity(Number.NaN, "GOOGL")).toBe("— GOOGL")
  })

  it("has a baseline price for every listed stock, so Sandbox can price them", () => {
    const prices = registryBaselinePrices()
    for (const symbol of ["GOOGL", "AAPL", "META", "NVDA", "TSLA", "SPCX"]) expect(prices[symbol]).toBeGreaterThan(0)
    expect(formatTokenQuantity(5_234_993 / prices.GOOGL!, "GOOGL")).toMatch(/^\d+\.\d{2}K GOOGL$/)
  })
})
