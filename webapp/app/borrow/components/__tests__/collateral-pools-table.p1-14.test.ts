import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

describe("collateral pool label disambiguation", () => {
  // Every pool name cell reads the same way: the pledged collateral, flipping to the risk premium on desktop hover.
  // The pair spot rate ("84,457.84 USDC") read like the LP price and fell back for unpriced legs,
  // so one table mixed two formats. The DEX/LP-type (venue) string stays dropped; section
  // headings carry it.
  // DS1 supersedes p1-14's pledged sub-label: every table's asset cell captions a pool with its protocol and fee tier
  // (the pledged total has its own column), flipping to the risk premium on desktop hover.
  it("p1-14 / DS1: pool name cells render one protocol and fee tier / premium sub-label", () => {
    const source = readFileSync(resolve(__dirname, "../collateral-pools-table.tsx"), "utf8")
    expect(source).toMatch(/const venue = \[pool\.venue, pool\.feeTier\]\.filter\(Boolean\)\.join\(" · "\)/)
    expect(source).toMatch(/<HoverFlip front=\{venue\} back=\{premium\}/)
    expect(source).not.toMatch(/formatPairRate\(/)
    expect(source).not.toMatch(/allocationVenueLabel\(/)
  })
})
