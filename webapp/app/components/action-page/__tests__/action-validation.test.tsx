
import { describe, expect, it } from "vitest"
import { isValidAction, isValidActionProduct } from "@/app/lib/action-system/contracts"

describe("action validation", () => {
  it("rejects unknown products and kinds", () => {
    expect(isValidActionProduct("nonsense")).toBe(false)
    expect(isValidAction("borrow", "frobnicate")).toBe(false)
    expect(isValidAction("nonsense", "borrow")).toBe(false)
  })
})
