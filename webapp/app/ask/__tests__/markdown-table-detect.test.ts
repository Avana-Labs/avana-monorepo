import { describe, expect, it } from "vitest"
import { formatUsdPair } from "../ask-ai-page-client"

describe("formatUsdPair", () => {
  it("writes both sides alike", () => {
    expect(formatUsdPair(10_550, 6_327.34)).toEqual(["$10.55K", "$6.33K"])
    expect(formatUsdPair(9_021.18, 6_987.78)).toEqual(["$9,021.18", "$6,987.78"])
  })
})
