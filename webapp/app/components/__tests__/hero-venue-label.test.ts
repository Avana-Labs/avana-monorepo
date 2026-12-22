import { describe, expect, it } from "vitest"
import { heroVenueLabel } from "../hero-contract-line"

describe("heroVenueLabel", () => {
  it("drops a section's LPs suffix", () => {
    expect(heroVenueLabel("Uniswap v3 Stable LPs")).toBe("Uniswap v3 Stable")
  })

  // Sepolia's GHO page read "ethereum": a debt reserve's label there is its Hub's manifest label.
  it("skips a lowercase slug or address for the next label", () => {
    expect(heroVenueLabel("ethereum", "0xabc123", "Uniswap v4 Stable")).toBe("Uniswap v4 Stable")
    expect(heroVenueLabel("ethereum", null)).toBeNull()
  })
})
