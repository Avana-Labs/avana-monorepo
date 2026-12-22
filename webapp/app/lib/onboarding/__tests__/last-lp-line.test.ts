import { describe, expect, it } from "vitest"
import { DEX_SOURCES } from "@/app/lib/onboarding/dex-sources"
import { lastLpLine } from "@/app/lib/onboarding/last-lp-line"

const t = (key: string) => key

describe("the line for a wallet whose last LP is on its way", () => {
  it("greets by name and DEX a wallet that gave both", () => {
    expect(lastLpLine(t, { name: " Ada ", dexSources: ["sushiswap", "uniswap"] })).toBe(
      "Spoken like an LP, Ada. Your last Uniswap position is on its way.",
    )
  })

  it("fills the name and the DEX into the translated sentence", () => {
    const fr = (key: string) => (key.startsWith("Spoken") ? "{name}, votre dernière position {dex} arrive." : key)
    expect(lastLpLine(fr, { name: "Ada", dexSources: ["uniswap"] })).toBe("Ada, votre dernière position Uniswap arrive.")
  })

  it("names only the DEX whose positions the faucet sends, so the line stays true", () => {
    for (const dex of DEX_SOURCES.filter((entry) => entry.id !== "uniswap")) {
      expect(lastLpLine(t, { name: "Ada", dexSources: [dex.id] }), dex.id).toBe("One more second, your last LP is on its way.")
    }
  })

  it("is plain without a name, without a DEX, and without any answer", () => {
    for (const greeting of [{ dexSources: ["uniswap"] }, { name: "Ada" }, { name: "Ada", dexSources: [] }, {}, null, undefined]) {
      expect(lastLpLine(t, greeting)).toBe("One more second, your last LP is on its way.")
    }
  })
})
