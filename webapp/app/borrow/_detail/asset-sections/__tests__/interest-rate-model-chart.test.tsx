import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { CHART_DOT_GRID_CLASS } from "@/app/components/charts/dot-grid"
import { buildBorrowInterestRateCurve } from "@/app/lib/borrow-detail/interest-rate-curve"
import { InterestRateModelChart } from "../InterestRateModelChart"

afterEach(cleanup)

const irm = { optimalUtilizationPct: 90, slopeBelowOptimalPct: 4, slopeAboveOptimalPct: 60, baseBorrowRatePct: 0 }

function chipRect(testId: string) {
  const rect = screen.getByTestId(testId).querySelector("rect")!
  return { left: Number(rect.getAttribute("x")), right: Number(rect.getAttribute("x")) + Number(rect.getAttribute("width")), y: Number(rect.getAttribute("y")) }
}

describe("InterestRateModelChart labels", () => {
  it("draws its labels at a fixed readable size, with round axis ticks", () => {
    const curve = buildBorrowInterestRateCurve(0, 0, irm)
    render(<InterestRateModelChart curve={curve} currentUtilization={0} probe={null} onProbeUtilization={() => {}} />)
    for (const label of ["Optimal 90%", "Current 0.00%", "50%"]) {
      expect(screen.getAllByText(label)[0]).toHaveAttribute("font-size", "12")
    }
    // No "166.67%"-style ticks: every APR tick is a round figure.
    const texts = Array.from(document.querySelectorAll("text")).map((node) => node.textContent ?? "")
    expect(texts.some((text) => /\.\d\d%$/.test(text) && !text.startsWith("Current"))).toBe(false)
  })

  it("keeps the Current chip inside the chart and off the Optimal chip", () => {
    const curve = buildBorrowInterestRateCurve(0, 0, irm)
    render(<InterestRateModelChart curve={curve} currentUtilization={0} probe={null} onProbeUtilization={() => {}} />)
    const current = chipRect("irm-chip-current")
    const optimal = chipRect("irm-chip-optimal")
    expect(current.left).toBeGreaterThanOrEqual(0)
    const overlap = current.y === optimal.y && current.left < optimal.right && optimal.left < current.right
    expect(overlap).toBe(false)
  })

  it("puts Current on a second row when it sits next to Optimal", () => {
    const curve = buildBorrowInterestRateCurve(89, 4, irm)
    render(<InterestRateModelChart curve={curve} currentUtilization={89} probe={null} onProbeUtilization={() => {}} />)
    expect(chipRect("irm-chip-current").y).toBeGreaterThan(chipRect("irm-chip-optimal").y)
  })
})

// Josue, 23 Dec 2026: the rate model's plot sits on the hero charts' dotted backdrop (CHART_DOT_GRID_CLASS), on its
// own positioned box, so the dots fill the plot and never take a pointer from the crosshair.
describe("InterestRateModelChart backdrop", () => {
  it("draws the plot on the hero charts' dotted grid, dark dots in light mode and light ones in dark", () => {
    const curve = buildBorrowInterestRateCurve(40, 2, irm)
    render(<InterestRateModelChart curve={curve} currentUtilization={40} probe={null} onProbeUtilization={() => {}} />)
    const plot = screen.getByTestId("interest-rate-model-chart").firstElementChild!
    const classes = plot.className.split(/\s+/)
    // The box the pointer moves over: the crosshair and the dots are on the same element.
    expect(classes).toEqual(expect.arrayContaining(["relative", "cursor-crosshair"]))
    expect(classes).toEqual(
      expect.arrayContaining([
        "before:pointer-events-none",
        "before:absolute",
        "before:inset-0",
        "before:content-['']",
        "before:[background-size:18px_18px]",
        "before:bg-[radial-gradient(circle_at_1px_1px,rgba(0,0,0,0.12)_1px,transparent_0)]",
        "dark:before:bg-[radial-gradient(circle_at_1px_1px,rgba(255,255,255,0.12)_1px,transparent_0)]",
      ]),
    )
    // The same grid as the hero charts' (one constant), so the two never drift apart.
    expect(classes).toEqual(expect.arrayContaining(CHART_DOT_GRID_CLASS.split(" ")))
  })
})
