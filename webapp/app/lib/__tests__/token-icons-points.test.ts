import { describe, expect, it } from "vitest"
import { allTokenIconMetas, getTokenIconMeta } from "@/app/lib/token-icons"

describe("reward points icon", () => {
  it("draws PTS as the Rewards cards' stacked coins, not a gray text circle", () => {
    expect(getTokenIconMeta("PTS").iconUrl).toBe("/asset-rewards/7.png")
    expect(getTokenIconMeta("pts").iconUrl).toBe("/asset-rewards/7.png")
  })

  it("lists points in no token list", () => {
    expect(allTokenIconMetas().some((token) => token.symbol === "PTS")).toBe(false)
  })
})
