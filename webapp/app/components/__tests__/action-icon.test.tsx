import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { ActionIcon, hasActionIcon } from "../action-icon"

afterEach(cleanup)

// A pool's fee claim reads "Collect fees" everywhere (the pool page's mobile bar included); Umbrella keeps "Claim".
describe("ActionIcon", () => {
  it("draws the same icon for Collect fees as for Claim", () => {
    const fees = render(<ActionIcon label="Collect fees" />).container.innerHTML
    cleanup()
    const claim = render(<ActionIcon label="Claim" />).container.innerHTML
    expect(fees).toContain("<svg")
    expect(fees).toBe(claim)
  })

  it("draws nothing for a label it does not know", () => {
    expect(render(<ActionIcon label="Unknown action" />).container.innerHTML).toBe("")
  })

  // The list tables' split row buttons draw their divider only before an icon, so they ask first.
  it("says which actions have an icon, Request support among them", () => {
    for (const action of ["deposit", "withdraw", "borrow", "repay", "pledge", "loop", "swap", "unstake", " Deleverage "]) {
      expect(hasActionIcon(action), action).toBe(true)
    }
    expect(hasActionIcon("request support")).toBe(true)
    expect(render(<ActionIcon label="Request support" />).container.innerHTML).toContain("<svg")
    for (const action of ["", "Unknown action", "constructor", "toString"]) expect(hasActionIcon(action), action).toBe(false)
    // A name on every object is not an action either.
    expect(render(<ActionIcon label="constructor" />).container.innerHTML).toBe("")
  })
})
