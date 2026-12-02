import { describe, expect, it } from "vitest"
import { walletMetricSizeClass } from "@/app/dashboard/dashboard-wallet-tab"

describe("walletMetricSizeClass", () => {
  it("keeps the full size for everyday balances", () => {
    expect(walletMetricSizeClass("$301,260")).toBe("text-[20px]")
    expect(walletMetricSizeClass("$123,456,789")).toBe("text-[20px]")
  })

  it("steps down from a billion and again past a hundred billion", () => {
    expect(walletMetricSizeClass("$1,234,567,890")).toBe("text-[17px]")
    expect(walletMetricSizeClass("$123,456,789,012.5")).toBe("text-[15px]")
  })
})
