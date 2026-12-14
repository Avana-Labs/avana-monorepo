import { describe, expect, it } from "vitest"
import { withMarketVisuals } from "../with-visuals"

const icon = { symbol: "USDC", shortLabel: "USDC", bgClassName: "bg-a", textClassName: "text-a" }

describe("withMarketVisuals", () => {
  it("adds each row's icons by scope and slug", () => {
    const rows = [{ slug: "a", scope: "pool" }, { slug: "a", scope: "lend" }]
    expect(withMarketVisuals(rows, [{ slug: "a", scope: "pool", visuals: [icon] }])).toEqual([
      { slug: "a", scope: "pool", visuals: [icon] },
      { slug: "a", scope: "lend" },
    ])
  })

  it("keeps icons a row already carries and passes rows through with none read", () => {
    const rows = [{ slug: "a", scope: "pool", visuals: [icon] }]
    expect(withMarketVisuals(rows, [{ slug: "a", scope: "pool", visuals: [] }])).toEqual(rows)
    expect(withMarketVisuals(rows, undefined)).toBe(rows)
  })
})
