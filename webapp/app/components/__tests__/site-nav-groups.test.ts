import { describe, expect, it } from "vitest"
import { personalDesktopHeaderLinks, PRIMARY_HEADER_LINK_COUNT } from "@/app/components/site-nav"

describe("desktop header links", () => {
  it("separates the four primary links from the two icon utility links", () => {
    const primary = personalDesktopHeaderLinks.slice(0, PRIMARY_HEADER_LINK_COUNT)
    expect(primary.map((link) => link.label)).toEqual(["Home", "Earn", "Borrow", "Swap"])
    expect(primary.map((link) => link.href)).toEqual(["/dashboard", "/lend", "/borrow", "/swap"])
    expect(primary.every((link) => !link.icon)).toBe(true)
    const utility = personalDesktopHeaderLinks.slice(PRIMARY_HEADER_LINK_COUNT)
    expect(utility.map((link) => link.href)).toEqual(["/liquidity-pools", "/umbrella"])
    expect(utility.every((link) => link.icon)).toBe(true)
  })
})
