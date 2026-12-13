import { describe, expect, it } from "vitest"
import { parseUmbrellaAsset, umbrellaTabPath } from "../tab-param"

describe("umbrella asset link", () => {
  it("adds the asset to the tab path", () => {
    expect(umbrellaTabPath("unstake", "USDC")).toBe("/umbrella?tab=unstake&asset=USDC")
    expect(umbrellaTabPath("unstake")).toBe("/umbrella?tab=unstake")
  })
  it("reads a symbol or stake token, upper-cased", () => {
    expect(parseUmbrellaAsset("stkusdc")).toBe("USDC")
    expect(parseUmbrellaAsset("gho")).toBe("GHO")
    expect(parseUmbrellaAsset(undefined)).toBeUndefined()
    expect(parseUmbrellaAsset(" ")).toBeUndefined()
  })
})
