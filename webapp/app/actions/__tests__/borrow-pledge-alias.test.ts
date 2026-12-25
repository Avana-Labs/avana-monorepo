import { describe, expect, it } from "vitest"
import { actionPagePath, isValidAction, normalizeActionKind } from "@/app/lib/action-system/contracts"

describe("borrow pledge vocabulary", () => {
  it("a pledge is Borrow's supply, at the one address /actions/pledge", () => {
    expect(normalizeActionKind("borrow", "pledge")).toBe("supply")
    expect(isValidAction("borrow", "pledge")).toBe(true)
    expect(actionPagePath("borrow", "pledge")).toBe("/actions/pledge")
    expect(actionPagePath("borrow", "supply")).toBe("/actions/pledge")

  })
})
