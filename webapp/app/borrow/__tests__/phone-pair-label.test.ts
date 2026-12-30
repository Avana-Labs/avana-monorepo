import { describe, expect, it } from "vitest"
import { phonePairLabel } from "@/app/borrow/components/collateral-pools-table"

describe("phonePairLabel", () => {
  it("drops the spaces round each slash", () => {
    expect(phonePairLabel("USDC / DAI / USDT")).toEqual({ name: "USDC/DAI/USDT", weights: null })
  })

  it("moves a weighted pool's split to the caption", () => {
    expect(phonePairLabel("80/20 AURA / WETH")).toEqual({ name: "AURA/WETH", weights: "80/20" })
    expect(phonePairLabel("80/20 AURA/WETH")).toEqual({ name: "AURA/WETH", weights: "80/20" })
  })
})
