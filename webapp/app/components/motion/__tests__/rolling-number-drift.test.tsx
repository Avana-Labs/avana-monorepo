import { render } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { isSmallChange, RollingNumber } from "../rolling-number"

describe("RollingNumber on a drift", () => {
  it("treats a change under 1% as a drift, and a bigger one as news", () => {
    expect(isSmallChange("$137.3M", "$137.4M")).toBe(true)
    expect(isSmallChange("25.35%", "25.36%")).toBe(true)
    expect(isSmallChange("$137.3M", "$139.0M")).toBe(false)
    expect(isSmallChange("$999.9K", "$1.00M")).toBe(true)
    expect(isSmallChange("$1,000", "$5,000")).toBe(false)
    expect(isSmallChange("—", "$5.00")).toBe(false)
  })

  it("swaps a drift in place and rolls a real change", () => {
    const view = render(<RollingNumber value="$137.3M" />)
    const number = () => view.container.querySelector(".rolling-number")!
    view.rerender(<RollingNumber value="$137.4M" />)
    expect(number().hasAttribute("data-steady")).toBe(true)
    view.rerender(<RollingNumber value="$150.0M" />)
    expect(number().hasAttribute("data-steady")).toBe(false)
    expect(number().textContent).toBe("$150.0M")
  })
})
