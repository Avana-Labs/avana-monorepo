import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { SECTION_STICKY_BAR_CLASS } from "@/app/lib/ui/table-row-hover"

describe("collateral pool label disambiguation", () => {
  // Every pool name cell reads the same way: the pledged collateral, flipping to the risk premium on desktop hover.
  // The pair spot rate ("84,457.84 USDC") read like the LP price and fell back for unpriced legs,
  // so one table mixed two formats. The DEX/LP-type (venue) string stays dropped; section
  // headings carry it.
  // DS1 supersedes p1-14's pledged sub-label: every table's asset cell captions a pool with its fee tier (the pledged
  // total has its own column), flipping to the risk premium on desktop hover. The venue is not repeated: the Spoke's
  // section header names it, and repeating it wrapped rows onto a third line.
  it("p1-14 / DS1: pool name cells render the fee tier / premium sub-label, without the venue", () => {
    const source = readFileSync(resolve(__dirname, "../collateral-pools-table.tsx"), "utf8")
    // The fee tier in the viewer's digits ("0,30%" in Portuguese, 23 Dec), and a band's name ("Full range") in their words.
    expect(source).toMatch(/const venue = \(pool\.feeTier && localizeFigureLabel\(t\(pool\.feeTier\)\)\) \|\| \(pool\.loopPool/)
    expect(source).not.toMatch(/\[pool\.venue, pool\.feeTier\]/)
    expect(source).toMatch(/<HoverFlip front=\{venue\} back=\{premium\}/)
    expect(source).not.toMatch(/formatPairRate\(/)
    expect(source).not.toMatch(/allocationVenueLabel\(/)
  })

  // V30 (Sepolia, 3 Dec 2026): the Spoke bars stuck 64px down under a 48px site header, so rows scrolling under them
  // showed in the 16px between, and through the bar's rounded corners, reading as doubled text over the title.
  it("V30: hangs each Spoke's bar flush under the site header, opaque and square, as Earn's groups", () => {
    expect(SECTION_STICKY_BAR_CLASS.split(" ")).toEqual(
      expect.arrayContaining(["sticky", "top-14", "lg:top-12", "bg-background"]),
    )
    expect(SECTION_STICKY_BAR_CLASS).not.toMatch(/rounded/)
    for (const file of ["../collateral-pools-table.tsx", "../../../earn/components/lend-asset-spokes.tsx"]) {
      const source = readFileSync(resolve(__dirname, file), "utf8")
      expect(source, file).toContain("cn(SECTION_STICKY_BAR_CLASS,")
      expect(source, file).not.toMatch(/sticky top-16/)
    }
  })
})
