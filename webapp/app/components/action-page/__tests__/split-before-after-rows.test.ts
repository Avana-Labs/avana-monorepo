import { describe, expect, it } from "vitest"
import { splitBeforeAfterRows } from "@/app/components/action-page/action-metrics"

describe("splitBeforeAfterRows", () => {
  it("leads with every changed fact, drops unchanged ones and keeps plain rows in the summary", () => {
    const { lead, rest } = splitBeforeAfterRows([
      { id: "total-debt", label: "Total debt", value: "", before: "$0", after: "$500" },
      { id: "health-factor", label: "Health factor", value: "", before: "∞", after: "1.80" },
      { id: "ltv", label: "LTV", value: "", before: "0%", after: "40%", priority: "detail" },
      { id: "net-collateral", label: "Net collateral", value: "", before: "$1,000", after: "$1,000", priority: "detail" },
      { id: "liquidation-threshold", label: "Liquidation threshold", value: "80%", priority: "detail" },
    ])
    expect(lead.map((row) => row.id)).toEqual(["total-debt", "health-factor", "ltv"])
    expect(lead.every((row) => row.priority === undefined)).toBe(true)
    expect(rest.map((row) => row.id)).toEqual(["liquidation-threshold"])
  })

  // R2#20: a pledge with no debt leaves the health factor as it was ("∞ → ∞"); Review still shows it, as configure did.
  it("keeps the health factor even when the action leaves it unchanged", () => {
    const { lead } = splitBeforeAfterRows([
      { id: "collateral", label: "Collateral", value: "", before: "$0", after: "$1,000" },
      { id: "hf", label: "Health factor", value: "", before: "∞", after: "∞" },
      { id: "net-collateral", label: "Net collateral", value: "", before: "$1,000", after: "$1,000" },
    ])
    expect(lead.map((row) => row.id)).toEqual(["collateral", "hf"])
  })
})
