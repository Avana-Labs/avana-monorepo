import { describe, expect, it } from "vitest"
import { DashboardSquareAdd, Umbrella } from "@/app/components/icons"
import { mobileHeaderLinks, personalDesktopHeaderLinks, PRIMARY_HEADER_LINK_COUNT } from "@/app/components/site-nav"

describe("desktop header links", () => {
  it("orders the product links and the Dashboard and Umbrella utilities", () => {
    const primary = personalDesktopHeaderLinks.slice(0, PRIMARY_HEADER_LINK_COUNT)
    expect(primary.map((link) => link.label)).toEqual(["Swap", "Earn", "Borrow", "Loop"])
    expect(primary.map((link) => link.href)).toEqual(["/", "/lend", "/borrow", "/loop"])
    expect(primary.every((link) => !link.icon)).toBe(true)
    const utility = personalDesktopHeaderLinks.slice(PRIMARY_HEADER_LINK_COUNT)
    expect(utility).toEqual([
      { href: "/dashboard", label: "Dashboard", icon: DashboardSquareAdd },
      { href: "/umbrella", label: "Umbrella", icon: Umbrella },
    ])
  })

  it("keeps the mobile menu order", () => {
    expect(mobileHeaderLinks.map((link) => link.label)).toEqual(["Dashboard", "Earn", "Borrow", "Swap", "Umbrella"])
  })
})
