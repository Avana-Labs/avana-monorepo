import { describe, expect, it } from "vitest"
import { walletMetricSizeClass } from "@/app/dashboard/dashboard-wallet-tab"

describe("walletMetricSizeClass", () => {
  it("keeps the full size for everyday balances", () => {
    expect(walletMetricSizeClass("$301,260.19")).toBe("text-[clamp(1.15rem,1.25vw,1.5rem)]")
  })

  it("steps down from a hundred million and again from a billion", () => {
    expect(walletMetricSizeClass("$123,456,789.00")).toBe("text-[clamp(1.05rem,1.15vw,1.35rem)]")
    expect(walletMetricSizeClass("$1,234,567,890.00")).toBe("text-[clamp(0.95rem,1vw,1.15rem)]")
  })
})
