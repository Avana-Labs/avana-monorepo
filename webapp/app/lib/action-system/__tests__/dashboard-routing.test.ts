import { describe, expect, it } from "vitest"
import { dashboardHrefForProduct, successDashboardCtaLabel } from "@/app/lib/action-system/dashboard-routing"

describe("dashboard-routing", () => {
  it("labels success CTAs to return to the Portfolio", () => {
    expect(successDashboardCtaLabel("lend")).toBe("View portfolio")
    expect(successDashboardCtaLabel("borrow")).toBe("View portfolio")
    expect(successDashboardCtaLabel("rewards")).toBe("View rewards")
  })

  it("sends a product's success CTA to its Portfolio tab, and Rewards to its page", () => {
    expect(dashboardHrefForProduct("lend")).toBe("/portfolio?tab=lend")
    expect(dashboardHrefForProduct("borrow")).toBe("/portfolio?tab=borrow")
    expect(dashboardHrefForProduct("loop")).toBe("/portfolio?tab=loop")
    expect(dashboardHrefForProduct("rewards")).toBe("/rewards")
  })
})
