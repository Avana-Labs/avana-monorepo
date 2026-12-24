import { describe, expect, it } from "vitest"
import { formatUsdPair, hasMarkdownTable } from "../ask-ai-page-client"

describe("hasMarkdownTable", () => {
  it("finds a table the answer wrote", () => {
    expect(hasMarkdownTable("Here are five.\n\n| Market | APY |\n|---|---|\n| GHO | 4.06% |\n")).toBe(true)
    expect(hasMarkdownTable("Market | APY\n:--- | ---:\nGHO | 4.06%")).toBe(true)
  })
  it("ignores words with a pipe or a rule but no table", () => {
    expect(hasMarkdownTable("ETH is at $1,526 | down 10%.")).toBe(false)
    expect(hasMarkdownTable("Notes\n---\nNo table here.")).toBe(false)
  })
})

describe("formatUsdPair", () => {
  it("writes both sides alike", () => {
    expect(formatUsdPair(10_550, 6_327.34)).toEqual(["$10.55K", "$6.33K"])
    expect(formatUsdPair(9_021.18, 6_987.78)).toEqual(["$9,021.18", "$6,987.78"])
  })
})
