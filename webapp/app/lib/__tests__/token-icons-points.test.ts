import { describe, expect, it } from "vitest"
import { allTokenIconMetas, getTokenIconMeta } from "@/app/lib/token-icons"

describe("reward points icon", () => {
  it("draws a row saved as PTS with the AVA logo, not a gray text circle", () => {
    expect(getTokenIconMeta("PTS")).toEqual(getTokenIconMeta("AVA"))
    expect(getTokenIconMeta("pts").iconUrl).toBe(getTokenIconMeta("AVA").iconUrl)
  })

  it("lists PTS in no token list", () => {
    expect(allTokenIconMetas().some((token) => token.symbol === "PTS")).toBe(false)
  })
})
