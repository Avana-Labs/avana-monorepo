import { describe, expect, it } from "vitest"
import { getActionDescriptor } from "@/app/lib/action-system/contracts"

describe("action-system contracts", () => {
  // C24 (3 Dec 2026): an action screen shows its title alone, with no description line under it.
  it("names each action by its title and verb only", () => {
    expect(getActionDescriptor("borrow", "borrow")).toEqual({
      product: "borrow",
      kind: "borrow",
      title: "Borrow",
      primaryVerb: "Borrow",
    })
    expect(Object.keys(getActionDescriptor("lend", "withdraw"))).not.toContain("subtitle")
  })
})
