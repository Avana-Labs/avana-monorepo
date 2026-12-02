import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { buildBorrowInterestRateCurve } from "@/app/lib/borrow-detail/interest-rate-curve"
import { InterestRateModelChart } from "../InterestRateModelChart"

afterEach(cleanup)

const irm = { optimalUtilizationPct: 90, slopeBelowOptimalPct: 4, slopeAboveOptimalPct: 60, baseBorrowRatePct: 0 }

describe("InterestRateModelChart labels", () => {
  it("draws its labels at a fixed readable size", () => {
    const curve = buildBorrowInterestRateCurve(0, 0, irm)
    render(<InterestRateModelChart curve={curve} currentUtilization={0} probe={null} onProbeUtilization={() => {}} />)
    for (const label of ["Optimal", "Current 0.00%", "50%"]) {
      expect(screen.getAllByText(label)[0]).toHaveAttribute("font-size", "12")
    }
  })

  it("keeps the Current label off the APR axis when utilization is 0%", () => {
    const curve = buildBorrowInterestRateCurve(0, 0, irm)
    render(<InterestRateModelChart curve={curve} currentUtilization={0} probe={null} onProbeUtilization={() => {}} />)
    // Pinned to start at the 0% line, so it never runs left over the "100%" tick; it sits on its own row.
    const current = screen.getByText("Current 0.00%")
    expect(current).toHaveAttribute("text-anchor", "start")
    expect(Number(current.getAttribute("y"))).toBeGreaterThan(Number(screen.getByText("Optimal").getAttribute("y")))
  })
})
