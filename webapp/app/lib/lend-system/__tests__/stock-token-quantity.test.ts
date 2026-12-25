import { describe, expect, it } from "vitest"
import { formatTokenQuantity } from "@/app/lib/lend-system/read-model"

describe("stock token amounts on the Lend list", () => {
  it("never renders NaN for an unpriced market", () => {
    expect(formatTokenQuantity(Number.NaN, "GOOGL")).toBe("— GOOGL")
  })
})
