import { describe, expect, it } from "vitest"
import { phonePairLabel } from "@/app/lib/pool-names"

describe("phonePairLabel", () => {
  it("spaces each slash as every other pair name", () => {
    expect(phonePairLabel("USDC / DAI / USDT")).toEqual({ name: "USDC / DAI / USDT", weights: null })
    expect(phonePairLabel("DAI/USDT")).toEqual({ name: "DAI / USDT", weights: null })
  })

  it("moves a weighted pool's split to the caption", () => {
    expect(phonePairLabel("80/20 AURA / WETH")).toEqual({ name: "AURA / WETH", weights: "80/20" })
    expect(phonePairLabel("80/20 AURA/WETH")).toEqual({ name: "AURA / WETH", weights: "80/20" })
  })
})
