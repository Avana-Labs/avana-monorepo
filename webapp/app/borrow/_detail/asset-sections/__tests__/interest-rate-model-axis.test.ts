import { describe, expect, it } from "vitest"
import { yAxisGutter, yLabelWidth } from "../InterestRateModelChart"

describe("interest rate model value axis width", () => {
  it("leaves room for a four-digit rate label with its gap to the plot", () => {
    const labels = ["0%", "1000%", "2000%", "3000%"]
    // A 12 px "3000%" draws about 39 px wide in the app's font; the label sits 8 px left of the plot.
    expect(yAxisGutter(labels)).toBeGreaterThanOrEqual(39 + 8 + 2)
  })

  it("grows with the longest label", () => {
    expect(yAxisGutter(["0%", "12500%"])).toBeGreaterThan(yAxisGutter(["0%", "3000%"]))
    expect(yAxisGutter(["0%", "3000%"])).toBeGreaterThan(yAxisGutter(["0%", "30%"]))
  })

  it("uses the drawn width when it is wider than the estimate", () => {
    const labels = ["0%", "3000%"]
    expect(yAxisGutter(labels, 60)).toBe(60 + 8 + 2)
    expect(yAxisGutter(labels, 1)).toBe(yAxisGutter(labels))
  })

  it("counts a dot narrower than a digit", () => {
    expect(yLabelWidth("2.5%")).toBeLessThan(yLabelWidth("25%") + yLabelWidth("0"))
  })
})
