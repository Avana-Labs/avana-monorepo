import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { ActionIcon } from "../action-icon"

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
})
