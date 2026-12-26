import { describe, expect, it } from "vitest"
import { orderPreviewRows } from "@/app/lib/action-system/preview-rows"

describe("orderPreviewRows", () => {
  it("puts the position rows first in their order and the costs last", () => {
    const rows = orderPreviewRows([
      { id: "summary-fee", label: "Avana fee" },
      { id: "hf", label: "Health factor" },
      { id: "other", label: "Market" },
      { id: "position-apy", label: "Position APY" },
    ])
    expect(rows.map((row) => row.label)).toEqual(["Position APY", "Health factor", "Market", "Avana fee"])
  })

  it("has no slot for a yearly earnings row that repeats the APY", () => {
    const rows = orderPreviewRows([
      { id: "other", label: "Market" },
      { id: "annual-earnings", label: "Annual projected earnings" },
      { id: "hf", label: "Health factor" },
    ])
    // An unknown row keeps its place among the action's own rows, after the position rows.
    expect(rows.map((row) => row.label)).toEqual(["Health factor", "Market", "Annual projected earnings"])
  })
})
